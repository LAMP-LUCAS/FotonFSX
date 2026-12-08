#!/usr/bin/env python3
"""ws-relay - relay read-only de topicos da FATIA 1 (L-W7).

Topologia ratificada em 05/12/2026:

    sim-bridge (--ws-port 9002, intacto)
        ws://localhost:9002/sim  --(cliente)->  relay
    relay
        ws://localhost:9001/sim        -> espelho EXATO dos envelopes do sim-bridge
        ws://localhost:9001/weather    -> weather.state
        ws://localhost:9001/traffic    -> traffic.state
        ws://localhost:9001/sdr        -> sdr.monitor
        ws://localhost:9001/basemap    -> ortho.basemap
        ws://localhost:9001/<outro>    -> todos os topicos (descoberta/compatibilidade)
    ingest HTTP
        POST http://localhost:9003/publish   <- services publicam aqui
        GET  http://localhost:9003/health
        GET  http://localhost:9003/topics

Garantias:
- `/sim` continua contendo somente os topicos do sim-bridge (sim.state, vas.metrics,
  radio.state, radio.degraded), de modo que `scripts/validate_stream.py` continua
  validando o stream original sem alteracao.
- O relay e read-only: a ingestao REJEITA topicos de simulacao; nao existe caminho
  de escrita para o FSX nem para o sim-bridge.
- Todo payload recebido pela ingestao e validado contra o contrato publicado em
  `contracts/` antes de ser retransmitido. Payload invalido vira HTTP 400.

Uso:
    python packages/ws-relay/relay.py
    python packages/ws-relay/relay.py --ws-port 9101 --ingest-port 9103 --no-upstream
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import aiohttp
import jsonschema
import websockets
from aiohttp import web
from websockets.asyncio.server import ServerConnection, serve

REPO_ROOT = Path(__file__).resolve().parents[2]
CONTRACTS_DIR = REPO_ROOT / "contracts"

LOG = logging.getLogger("ws-relay")

# Topicos do sim-bridge: o relay NUNCA aceita escrita neles pela ingestao.
SIM_TOPICS = ("sim.state", "vas.metrics", "radio.state", "radio.degraded")

# Contratos externos da fatia: topico -> schema publicado.
TOPIC_CONTRACTS = {
    "weather.state": "weather.state.v1.json",
    "traffic.state": "traffic.state.v1.json",
    "sdr.monitor": "sdr.monitor.v1.json",
    "ortho.basemap": "ortho.basemap.json",
    "sources.health": "sources.health.v1.json",
    "quota.event": "quota.event.v1.json",
}

# Roteamento por path do WebSocket. Path desconhecido recebe todos os topicos.
PATH_TOPICS: dict[str, set[str]] = {
    "/sim": set(SIM_TOPICS),
    "/weather": {"weather.state"},
    "/traffic": {"traffic.state"},
    "/sdr": {"sdr.monitor"},
    "/basemap": {"ortho.basemap"},
    "/sources": {"sources.health"},
    "/quota": {"quota.event"},
}


def load_contracts() -> dict[str, dict]:
    contratos: dict[str, dict] = {}
    for topic, arquivo in TOPIC_CONTRACTS.items():
        caminho = CONTRACTS_DIR / arquivo
        with caminho.open("r", encoding="utf-8") as fh:
            contratos[topic] = json.load(fh)
    return contratos


class PublishError(Exception):
    """Erro de validacao da ingestao (vira HTTP 400/403)."""

    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.status = status


def parse_ts(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
        return True
    except ValueError:
        return False


def validate_envelope(envelope: dict, contratos: dict[str, dict]) -> tuple[str, dict]:
    """Valida um envelope de ingestao contra o contrato do topico.

    Retorna (topico, payload). Levanta PublishError com status 400/403.
    """
    if not isinstance(envelope, dict):
        raise PublishError("envelope precisa ser um objeto JSON")

    topic = envelope.get("topic")
    if not isinstance(topic, str) or not topic:
        raise PublishError("envelope.topic ausente")

    if topic in SIM_TOPICS:
        raise PublishError(
            f"topico '{topic}' pertence ao sim-bridge; ingestao e read-only para o sim",
            status=403,
        )

    if topic not in contratos:
        raise PublishError(f"topico desconhecido: '{topic}'")

    if envelope.get("version") != "1.0":
        raise PublishError("envelope.version deve ser '1.0'")
    source = envelope.get("source")
    if not isinstance(source, str) or not source:
        raise PublishError("envelope.source deve ser string nao vazia")
    seq = envelope.get("seq")
    if not isinstance(seq, int) or isinstance(seq, bool) or seq < 0:
        raise PublishError("envelope.seq deve ser inteiro >= 0")
    if not parse_ts(envelope.get("ts_utc")):
        raise PublishError("envelope.ts_utc deve ser ISO-8601 valido")
    payload = envelope.get("payload")
    if not isinstance(payload, dict):
        raise PublishError("envelope.payload deve ser objeto")

    validador = jsonschema.Draft202012Validator(contratos[topic])
    erros = sorted(validador.iter_errors(payload), key=lambda e: list(e.path))
    if erros:
        detalhes = "; ".join(
            f"{'/'.join(str(p) for p in e.path) or '(raiz)'}: {e.message}" for e in erros[:5]
        )
        raise PublishError(f"payload invalido para '{topic}': {detalhes}")

    return topic, payload


def build_envelope(body: dict, query: dict[str, str], seq_counter: dict[str, int]) -> dict:
    """Aceita payload cru (com ?topic=&source=) ou envelope completo."""
    if isinstance(body, dict) and "payload" in body and "topic" in body:
        return body

    topic = query.get("topic")
    if not topic:
        raise PublishError("payload cru exige ?topic=... ou um envelope completo")
    source = query.get("source", "external-svc")
    seq = seq_counter.get(topic, 0)
    seq_counter[topic] = seq + 1
    return {
        "version": "1.0",
        "topic": topic,
        "source": source,
        "seq": seq,
        "ts_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "payload": body,
    }


class Relay:
    def __init__(self, contratos: dict[str, dict]) -> None:
        self.contratos = contratos
        self.clients: dict[ServerConnection, str] = {}
        self.published: dict[str, int] = {topic: 0 for topic in contratos}
        self.last_raw: dict[str, str] = {}
        self.upstream_connected = False
        self.upstream_last_error: str | None = None
        self.seq_counter: dict[str, int] = {}

    # ---- WebSocket -----------------------------------------------------
    async def handle_ws(self, connection: ServerConnection) -> None:
        path = (connection.request.path or "/").split("?", 1)[0]
        self.clients[connection] = path
        LOG.info("cliente WS conectado path=%s total=%d", path, len(self.clients))
        # Display-first: entrega o ultimo estado conhecido (com degraded/stale)
        # imediatamente, para o cliente nao iniciar em silencio ambiguo.
        for topic, raw in list(self.last_raw.items()):
            if PATH_TOPICS.get(path) is None or topic in PATH_TOPICS[path]:
                await self._safe_send(connection, raw)
        try:
            async for _ in connection:
                # Relay read-only: mensagens de clientes sao ignoradas.
                pass
        except websockets.ConnectionClosed:
            pass
        finally:
            self.clients.pop(connection, None)
            LOG.info("cliente WS desconectado path=%s total=%d", path, len(self.clients))

    async def broadcast(self, raw: str, topic: str) -> None:
        self.last_raw[topic] = raw
        alvos = [
            ws
            for ws, path in list(self.clients.items())
            if (PATH_TOPICS.get(path) is None or topic in PATH_TOPICS[path])
        ]
        # Envia o mesmo JSON para todos os alvos do topico.
        await asyncio.gather(
            *(self._safe_send(ws, raw) for ws in alvos),
            return_exceptions=True,
        )

    async def _safe_send(self, ws: ServerConnection, raw: str) -> None:
        try:
            await ws.send(raw)
        except Exception:
            self.clients.pop(ws, None)

    # ---- Upstream sim-bridge ------------------------------------------
    async def upstream_loop(self, url: str, delay: float = 2.0) -> None:
        while True:
            try:
                async with websockets.connect(url, open_timeout=3, ping_interval=20) as ws:
                    self.upstream_connected = True
                    self.upstream_last_error = None
                    LOG.info("upstream conectado em %s", url)
                    async for raw in ws:
                        await self.forward_upstream(raw)
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # connect/timeout/queda
                self.upstream_connected = False
                self.upstream_last_error = f"{type(exc).__name__}: {exc}"
                LOG.warning("upstream indisponivel em %s (%s); retry em %.1fs", url, exc, delay)
            finally:
                self.upstream_connected = False
            await asyncio.sleep(delay)

    async def forward_upstream(self, raw: str | bytes) -> None:
        if isinstance(raw, bytes):
            raw = raw.decode("utf-8", "replace")
        try:
            envelope = json.loads(raw)
        except json.JSONDecodeError:
            LOG.warning("upstream enviou mensagem nao-JSON; descartada")
            return
        topic = envelope.get("topic") if isinstance(envelope, dict) else None
        if topic not in SIM_TOPICS:
            LOG.warning("upstream publicou topico fora de /sim (%r); descartado", topic)
            return
        await self.broadcast(raw, topic)

    # ---- Ingestao ------------------------------------------------------
    def publish(self, envelope: dict) -> tuple[str, int]:
        topic, _payload = validate_envelope(envelope, self.contratos)
        self.published[topic] = self.published.get(topic, 0) + 1
        return topic, envelope["seq"]

    async def handle_publish(self, request: web.Request) -> web.Response:
        try:
            body = await request.json()
        except json.JSONDecodeError:
            return web.json_response({"ok": False, "error": "JSON invalido"}, status=400)
        try:
            envelope = build_envelope(body, dict(request.query), self.seq_counter)
            topic, seq = self.publish(envelope)
        except PublishError as exc:
            LOG.warning("ingestao rejeitada: %s", exc)
            return web.json_response({"ok": False, "error": str(exc)}, status=exc.status)
        raw = json.dumps(envelope, ensure_ascii=False, separators=(",", ":"))
        await self.broadcast(raw, topic)
        LOG.info("publicado topic=%s source=%s seq=%s", topic, envelope["source"], seq)
        return web.json_response({"ok": True, "topic": topic, "seq": seq}, status=202)

    async def handle_health(self, _request: web.Request) -> web.Response:
        return web.json_response(
            {
                "ok": True,
                "mode": "read-only",
                "ws_port": self.ws_port,
                "ingest_port": self.ingest_port,
                "upstream_url": self.upstream_url,
                "upstream_connected": self.upstream_connected,
                "upstream_last_error": self.upstream_last_error,
                "clients": len(self.clients),
                "published": self.published,
            }
        )

    async def handle_topics(self, _request: web.Request) -> web.Response:
        base = f"ws://localhost:{self.ws_port}"
        paths = {path: sorted(topics) for path, topics in PATH_TOPICS.items()}
        paths["/<outro>"] = sorted(set(SIM_TOPICS) | set(TOPIC_CONTRACTS))
        return web.json_response(
            {
                "ws_base": base,
                "paths": paths,
                "contracts": {
                    topic: f"https://fotonfsx.local/contracts/{arquivo}"
                    for topic, arquivo in TOPIC_CONTRACTS.items()
                },
                "ingest": f"http://localhost:{self.ingest_port}/publish",
                "read_only": True,
            }
        )


async def basemap_loop(relay: Relay, path: Path, interval: float) -> None:
    if not path.is_file():
        LOG.warning("basemap ausente (%s); topico ortho.basemap nao sera publicado", path)
        return
    seq = 0
    while True:
        try:
            with path.open("r", encoding="utf-8") as fh:
                payload = json.load(fh)
            envelope = {
                "version": "1.0",
                "topic": "ortho.basemap",
                "source": "ws-relay",
                "seq": seq,
                "ts_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                "payload": payload,
            }
            topic, _ = relay.publish(envelope)
            raw = json.dumps(envelope, ensure_ascii=False, separators=(",", ":"))
            await relay.broadcast(raw, topic)
            seq += 1
        except Exception as exc:
            LOG.warning("falha ao publicar basemap: %s", exc)
        await asyncio.sleep(interval)


async def run(args: argparse.Namespace) -> None:
    contratos = load_contracts()
    relay = Relay(contratos)
    relay.ws_port = args.ws_port
    relay.ingest_port = args.ingest_port
    relay.upstream_url = args.upstream

    app = web.Application()
    app.router.add_post("/publish", relay.handle_publish)
    app.router.add_get("/health", relay.handle_health)
    app.router.add_get("/topics", relay.handle_topics)
    app.router.add_get("/", relay.handle_topics)

    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, args.host, args.ingest_port)
    await site.start()
    LOG.info("ingest ouvindo em http://%s:%d/publish", args.host, args.ingest_port)

    tasks: list[asyncio.Task] = []
    async with serve(
        relay.handle_ws,
        args.host,
        args.ws_port,
        ping_interval=20,
        ping_timeout=20,
    ):
        LOG.info("WS ouvindo em ws://%s:%d (/sim preservado)", args.host, args.ws_port)
        if not args.no_upstream:
            tasks.append(asyncio.create_task(relay.upstream_loop(args.upstream)))
        if not args.no_basemap:
            tasks.append(asyncio.create_task(basemap_loop(relay, Path(args.basemap), args.basemap_interval)))
        try:
            await asyncio.Event().wait()
        finally:
            for task in tasks:
                task.cancel()
            await runner.cleanup()


def main() -> int:
    parser = argparse.ArgumentParser(description="Relay read-only de topicos da FATIA 1")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--ws-port", type=int, default=9001)
    parser.add_argument("--ingest-port", type=int, default=9003)
    parser.add_argument("--upstream", default="ws://localhost:9002/sim")
    parser.add_argument("--no-upstream", action="store_true")
    parser.add_argument(
        "--basemap",
        default=str(Path(__file__).resolve().parent / "basemap.json"),
    )
    parser.add_argument("--no-basemap", action="store_true")
    parser.add_argument("--basemap-interval", type=float, default=30.0)
    parser.add_argument("--log-level", default="INFO")
    args = parser.parse_args()

    logging.basicConfig(
        level=getattr(logging, args.log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    try:
        asyncio.run(run(args))
    except KeyboardInterrupt:
        LOG.info("relay encerrado por Ctrl+C")
    return 0


if __name__ == "__main__":
    sys.exit(main())
