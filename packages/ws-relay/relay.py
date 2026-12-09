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
import sqlite3
import websockets
from aiohttp import web
from websockets.asyncio.server import ServerConnection, serve

from source_contracts import config_hash_for_params, sanitize_config_params, utc_now_iso

REPO_ROOT = Path(__file__).resolve().parents[2]
CONTRACTS_DIR = REPO_ROOT / "contracts"
CONFIG_DB_PATH = REPO_ROOT / "source-kernel" / ".cache" / "kernel.sqlite"

SOURCE_INSTANCES_DDL = """
CREATE TABLE IF NOT EXISTS source_instances (
  instance_id TEXT PRIMARY KEY,
  type_id TEXT NOT NULL,
  label TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  params TEXT NOT NULL,
  secretRef TEXT,
  priority INTEGER NOT NULL DEFAULT 100,
  config_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
"""


class ConfigWriteError(Exception):
    """Erro de gravacao de config (vira HTTP 400/404/409)."""

    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.status = status


class KernelConfigStore:
    """Acesso direto ao SQLite do source-kernel (tabela source_instances).

    Mesmo esquema usado por catalog.mjs (InstanceStore). Quando o banco ainda
    nao foi criado pelo kernel, a existencia de uma instancia e confirmada
    contra os instances-padrão do registry (type_id@default).
    """

    def __init__(self, db_path: Path = CONFIG_DB_PATH) -> None:
        self.db_path = db_path
        self._type_ids: set[str] | None = None

    def _connect(self) -> sqlite3.Connection:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path))
        conn.row_factory = sqlite3.Row
        return conn

    def ensure_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(SOURCE_INSTANCES_DDL)
            conn.commit()

    def _registry_path(self) -> Path:
        return REPO_ROOT / "source-kernel" / "registry" / "sources.yaml"

    def known_type_ids(self) -> set[str]:
        if self._type_ids is None:
            self._type_ids = self._load_type_ids()
        return self._type_ids

    def _load_type_ids(self) -> set[str]:
        try:
            import yaml  # type: ignore

            registry = yaml.safe_load(self._registry_path().read_text(encoding="utf-8")) or {}
            ids: set[str] = set()
            for item in list(registry.get("sources") or []) + list(registry.get("deferred") or []):
                if isinstance(item, dict) and item.get("id"):
                    ids.add(str(item["id"]))
            return ids
        except Exception:
            return set()

    def known_instance_ids(self) -> set[str]:
        ids: set[str] = set()
        try:
            self.ensure_schema()
            with self._connect() as conn:
                ids = {str(row[0]) for row in conn.execute("SELECT instance_id FROM source_instances")}
        except sqlite3.Error:
            pass
        ids |= {f"{type_id}@default" for type_id in self.known_type_ids()}
        return ids

    def instance_exists(self, instance_id: str) -> bool:
        return instance_id in self.known_instance_ids()

    def get(self, instance_id: str) -> dict | None:
        try:
            self.ensure_schema()
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT * FROM source_instances WHERE instance_id=?", (instance_id,)
                ).fetchone()
        except sqlite3.Error:
            return None
        if row is None:
            return None
        return {
            "instance_id": row["instance_id"],
            "type_id": row["type_id"],
            "label": row["label"],
            "enabled": bool(row["enabled"]),
            "params": json.loads(row["params"] or "{}"),
            "secretRef": row["secretRef"],
            "priority": row["priority"],
            "config_hash": row["config_hash"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def apply(self, instance_id: str, patch: dict, method: str) -> dict:
        """Aplica patch na tabela source_instances do kernel.

        PUT substitui params; POST mescla params sobre os existentes.
        Reescreve config_hash com o mesmo esquema do kernel (fnv1a/stableJson
        sobre type_id + params + secretRef).
        """
        self.ensure_schema()
        current = self.get(instance_id)
        if current is None:
            if instance_id not in self.known_instance_ids():
                raise ConfigWriteError(
                    f"instancia nao existe no catalogo do kernel: {instance_id}", status=404
                )
            type_id = str(
                patch.get("type_id") or (instance_id.rsplit("@", 1)[0] if "@" in instance_id else None)
            )
            if not type_id:
                raise ConfigWriteError("type_id e obrigatorio para criar instancia", status=400)
            if self.known_type_ids() and type_id not in self.known_type_ids():
                raise ConfigWriteError(f"type_id desconhecido no registro: {type_id}", status=400)
            now = utc_now_iso()
            current = {
                "instance_id": instance_id,
                "type_id": type_id,
                "label": instance_id,
                "enabled": True,
                "params": {},
                "secretRef": None,
                "priority": 100,
                "config_hash": "",
                "created_at": now,
                "updated_at": now,
            }
        else:
            type_id = str(patch.get("type_id") or current["type_id"])
            if type_id != current["type_id"]:
                raise ConfigWriteError(
                    "type_id de uma instancia existente nao pode ser alterado", status=409
                )
            if self.known_type_ids() and type_id not in self.known_type_ids():
                raise ConfigWriteError(f"type_id desconhecido no registro: {type_id}", status=400)
        if method == "PUT":
            params = dict(patch.get("params") or {})
        else:  # POST: mescla params sobre os existentes
            params = {**(current.get("params") or {}), **(patch.get("params") or {})}
        sanitized, redacted = sanitize_config_params(params)
        secret_ref = patch.get("secretRef", current.get("secretRef"))
        label = patch.get("label", current["label"])
        enabled = patch.get("enabled", current["enabled"])
        config_hash = config_hash_for_params(type_id, sanitized, secret_ref)
        now = utc_now_iso()
        with self._connect() as conn:
            conn.execute(
                """INSERT INTO source_instances(instance_id,type_id,label,enabled,params,secretRef,priority,config_hash,created_at,updated_at)
                   VALUES(?,?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(instance_id) DO UPDATE SET
                     type_id=excluded.type_id, label=excluded.label, enabled=excluded.enabled,
                     params=excluded.params, secretRef=excluded.secretRef,
                     config_hash=excluded.config_hash, updated_at=excluded.updated_at""",
                (
                    instance_id,
                    type_id,
                    label,
                    1 if enabled else 0,
                    json.dumps(sanitized, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                    secret_ref,
                    current["priority"],
                    config_hash,
                    current["created_at"],
                    now,
                ),
            )
            conn.commit()
        return {
            "instance_id": instance_id,
            "type_id": type_id,
            "label": label,
            "enabled": bool(enabled),
            "params": sanitized,
            "secretRef": secret_ref,
            "config_hash": config_hash,
            "redacted_fields": redacted,
            "updated_at": now,
        }


def build_config_payload(store: KernelConfigStore, instance_id: str, patch: dict, method: str) -> dict:
    """Constrói o payload de source.config.v1 a ser publicado pelo relay."""
    applied = store.apply(instance_id, patch, method)
    return {
        "version": "v1",
        "type": "source.config.v1",
        "ts_utc": utc_now_iso(),
        "instance_id": applied["instance_id"],
        "type_id": applied["type_id"],
        "config_hash": applied["config_hash"],
        "params": applied["params"],
        "secretRef": applied["secretRef"],
        "applied_to": [instance_id],
        "source": "kernel-sqlite",
        "provenance": {"source": "ws-relay", "contract": "source.config.v1", "method": method},
        "redacted_fields": applied["redacted_fields"],
    }

class KernelSeriesStore:
    """Le o historico de series do kernel (tabela source_series) sem escrever.

    A tabela e criada pelo kernel (catalog.mjs / InstanceStore.appendSeries).
    Aqui apenas consultamos: se nao existir, devolvemos lista vazia (estado
    honesto, sem dado fabricado).
    """

    def __init__(self, db_path: Path = CONFIG_DB_PATH) -> None:
        self.db_path = db_path

    def series(self, instance_id: str, limit: int = 100) -> list[dict]:
        if not instance_id or "/" in instance_id:
            return []
        try:
            with sqlite3.connect(str(self.db_path)) as conn:
                conn.row_factory = sqlite3.Row
                rows = conn.execute(
                    "SELECT id, instance_id, type_id, ts_utc, payload_sanitizado, provenance, latency_ms "
                    "FROM source_series WHERE instance_id=? ORDER BY ts_utc DESC LIMIT ?",
                    (instance_id, max(1, min(limit, 1000))),
                ).fetchall()
        except sqlite3.Error:
            return []
        out: list[dict] = []
        for row in rows:
            payload = row["payload_sanitizado"]
            try:
                payload = json.loads(payload) if isinstance(payload, str) else payload
            except (ValueError, TypeError):
                payload = None
            prov = row["provenance"]
            try:
                prov = json.loads(prov) if isinstance(prov, str) else prov
            except (ValueError, TypeError):
                prov = None
            out.append(
                {
                    "id": row["id"],
                    "instance_id": row["instance_id"],
                    "type_id": row["type_id"],
                    "ts_utc": row["ts_utc"],
                    "payload": payload,
                    "provenance": prov,
                    "latency_ms": row["latency_ms"],
                }
            )
        return out


CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
}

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
# Topico de gravacao de configuracao (Q2): POST/PUT/GET /config/{id} gravam
# no SQLite do kernel e publicam source.config.v1 pela ingestao normal.
TOPIC_CONTRACTS["source.config"] = "source.config.v1.json"
# Contratos comuns de governanca de fontes (Fase B/C+): o kernel publica,
# o relay valida e republica. Sem estes, o kernel publica e o relay descarta
# (desconexao backend/frontend / VaporWare).
TOPIC_CONTRACTS["source.type"] = "source.type.v1.json"
TOPIC_CONTRACTS["source.instance"] = "source.instance.v1.json"
TOPIC_CONTRACTS["source.payload"] = "source.payload.v1.json"
# Topico de probe de fontes (Q4): o source-kernel publica source.probe.v1 pela
# ingestao; o relay armazena o ultimo probe por instance_id e expõe via GET /sources.
TOPIC_CONTRACTS["source.probe"] = "source.probe.v1.json"
# Contratos de sobreposicao de dados visuais (M1, laneA): fires.state,
# imagery.layer, wx.aloft e thermal.index. Propostos a validar (L11); o kernel
# publica e o relay valida/republica. Sem estes, o kernel publica e o relay
# descarta (desconexao backend/frontend).
TOPIC_CONTRACTS["fires.state"] = "fires.state.v1.json"
TOPIC_CONTRACTS["imagery.layer"] = "imagery.layer.v1.json"
TOPIC_CONTRACTS["wx.aloft"] = "wx.aloft.v1.json"
TOPIC_CONTRACTS["thermal.index"] = "thermal.index.v1.json"
TOPIC_CONTRACTS["source.series"] = "source.series.v1.json"

# Roteamento por path do WebSocket. Path desconhecido recebe todos os topicos.
PATH_TOPICS: dict[str, set[str]] = {
    "/sim": set(SIM_TOPICS),
    "/weather": {"weather.state"},
    "/traffic": {"traffic.state"},
    "/sdr": {"sdr.monitor"},
    "/basemap": {"ortho.basemap"},
    "/sources": {"sources.health", "source.probe"},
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
        self.config_store = KernelConfigStore()
        self.series_store = KernelSeriesStore()
        self.published: dict[str, int] = {topic: 0 for topic in contratos}
        self.last_raw: dict[str, str] = {}
        self.probes: dict[str, dict] = {}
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
        topic, payload = validate_envelope(envelope, self.contratos)
        self.published[topic] = self.published.get(topic, 0) + 1
        if topic == "source.probe":
            iid = payload.get("instance_id")
            if isinstance(iid, str) and iid:
                self.probes[iid] = payload
        return topic, envelope["seq"]

    @staticmethod
    def _parecer_observado(probe: dict) -> str:
        """Parecer honesto derivado da observacao REAL do probe (nunca inventa dados).

        Preenche apenas quando o kernel nao enviou um parecer, usando os campos
        realmente observados (state/status/latencia/rate_limit_remaining).
        """
        ok = probe.get("ok")
        status = probe.get("status")
        state = probe.get("state")
        latency = probe.get("latency_ms")
        rl = probe.get("rate_limit_remaining")
        if ok is True:
            base = f"fonte respondeu HTTP {status} em {latency}ms"
        else:
            base = f"fonte sem resposta OK (state={state}, status={status})"
        if isinstance(rl, (int, float)):
            base += f"; rate_limit_remaining={rl}"
        return base + "."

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

    # ---- Gravacao de configuracao no kernel (Q2) -------------------------
    async def handle_config_put(self, request: web.Request) -> web.Response:
        return await self._handle_config(request, "PUT")

    async def handle_config_post(self, request: web.Request) -> web.Response:
        return await self._handle_config(request, "POST")

    async def handle_config_get(self, request: web.Request) -> web.Response:
        instance_id = (request.match_info.get("instance_id") or "").strip()
        if not instance_id:
            return web.json_response({"ok": False, "error": "instance_id ausente"}, status=400)
        row = self.config_store.get(instance_id)
        if row is None:
            return web.json_response(
                {"ok": False, "error": f"instancia nao encontrada: {instance_id}"}, status=404
            )
        return web.json_response(
            {
                "ok": True,
                "source": "kernel-sqlite",
                "instance_id": row["instance_id"],
                "type_id": row["type_id"],
                "params": row["params"],
                "secretRef": row["secretRef"],
                "config_hash": row["config_hash"],
                "updated_at": row["updated_at"],
            }
        )

    # ---- Consulta de status/parecer das fontes (Q4) -----------------------
    # Os dados vem do source.probe.v1 publicado pelo kernel via ingestao e
    # armazenados em self.probes (ultimo probe por instance_id).

    async def handle_sources_list_status(self, request: web.Request) -> web.Response:
        """GET /sources/status — status de todas as fontes com probe armazenado."""
        items = [
            {
                "instance_id": iid,
                "type_id": probe.get("type_id"),
                "state": probe.get("state"),
                "probe_ok": probe.get("ok"),
                "status": probe.get("status"),
                "rate_limit_remaining": probe.get("rate_limit_remaining"),
                "parecer": probe.get("parecer") or self._parecer_observado(probe),
                "timestamp": probe.get("ts_utc") or probe.get("timestamp"),
            }
            for iid, probe in self.probes.items()
        ]
        items.sort(key=lambda item: str(item["instance_id"] or ""))
        return web.json_response(
            {
                "ok": True,
                "source": "ws-relay",
                "count": len(items),
                "sources": items,
            },
            status=200,
        )

    async def handle_sources_status(self, request: web.Request) -> web.Response:
        """GET /sources/{instance_id}/status — status detalhado de uma fonte."""
        instance_id = (request.match_info.get("instance_id") or "").strip()
        if not instance_id:
            return web.json_response({"ok": False, "error": "instance_id ausente"}, status=400)
        probe = self.probes.get(instance_id)
        if probe is None:
            return web.json_response(
                {"ok": False, "error": f"fonte sem probe armazenado: {instance_id}"}, status=404
            )
        return web.json_response(
            {
                "ok": True,
                "source": "ws-relay",
                "instance_id": instance_id,
                "type_id": probe.get("type_id"),
                "state": probe.get("state"),
                "probe_ok": probe.get("ok"),
                "status": probe.get("status"),
                "latency_ms": probe.get("latency_ms"),
                "rate_limit_remaining": probe.get("rate_limit_remaining"),
                "resposta": probe.get("resposta"),
                "parecer": probe.get("parecer") or self._parecer_observado(probe),
                "timestamp": probe.get("ts_utc") or probe.get("timestamp"),
                "reason": probe.get("reason"),
                "provenance": probe.get("provenance"),
            },
            status=200,
        )

    async def handle_sources_parecer(self, request: web.Request) -> web.Response:
        """GET /sources/{instance_id}/parecer — parecer de uma fonte."""
        instance_id = (request.match_info.get("instance_id") or "").strip()
        if not instance_id:
            return web.json_response({"ok": False, "error": "instance_id ausente"}, status=400)
        probe = self.probes.get(instance_id)
        if probe is None:
            return web.json_response(
                {"ok": False, "error": f"fonte sem probe armazenado: {instance_id}"}, status=404
            )
        return web.json_response(
            {
                "ok": True,
                "source": "ws-relay",
                "instance_id": instance_id,
                "type_id": probe.get("type_id"),
                "parecer": probe.get("parecer") or self._parecer_observado(probe),
                "timestamp": probe.get("ts_utc") or probe.get("timestamp"),
            },
            status=200,
        )

    async def handle_series(self, request: web.Request) -> web.Response:
        """GET /series/{instance_id} — historico real da tabela source_series do kernel."""
        instance_id = (request.match_info.get("instance_id") or "").strip()
        if not instance_id or "/" in instance_id:
            return web.json_response({"ok": False, "error": "instance_id invalido"}, status=400)
        series = self.series_store.series(instance_id)
        return web.json_response(
            {
                "ok": True,
                "source": "kernel-sqlite",
                "instance_id": instance_id,
                "series": series,
                "count": len(series),
            },
            status=200,
        )

    async def handle_options(self, _request: web.Request) -> web.Response:
        """Preflight CORS para os endpoints HTTP do relay."""
        return web.Response(status=204, headers=CORS_HEADERS)

    async def _handle_config(self, request: web.Request, method: str) -> web.Response:
        instance_id = (request.match_info.get("instance_id") or "").strip()
        if not instance_id or "/" in instance_id:
            return web.json_response({"ok": False, "error": "instance_id invalido"}, status=400)
        try:
            body = await request.json()
        except json.JSONDecodeError:
            return web.json_response({"ok": False, "error": "JSON invalido"}, status=400)
        if not isinstance(body, dict):
            return web.json_response({"ok": False, "error": "body precisa ser um objeto JSON"}, status=400)
        try:
            payload = build_config_payload(self.config_store, instance_id, body, method)
        except ConfigWriteError as exc:
            return web.json_response({"ok": False, "error": str(exc)}, status=exc.status)
        except (ValueError, KeyError, TypeError) as exc:
            return web.json_response({"ok": False, "error": f"config invalida: {exc}"}, status=400)

        seq = self.seq_counter.get("source.config", 0)
        self.seq_counter["source.config"] = seq + 1
        envelope = {
            "version": "1.0",
            "topic": "source.config",
            "source": "ws-relay",
            "seq": seq,
            "ts_utc": utc_now_iso(),
            "payload": payload,
        }
        try:
            self.publish(envelope)
        except PublishError as exc:
            return web.json_response({"ok": False, "error": str(exc)}, status=exc.status)
        raw = json.dumps(envelope, ensure_ascii=False, separators=(",", ":"))
        await self.broadcast(raw, "source.config")
        return web.json_response(
            {
                "ok": True,
                "topic": "source.config",
                "seq": seq,
                "instance_id": instance_id,
                "type_id": payload["type_id"],
                "config_hash": payload["config_hash"],
                "applied_to": payload["applied_to"],
                "params": payload["params"],
                "redacted_fields": payload["redacted_fields"],
            },
            status=200,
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

    @web.middleware
    async def cors_middleware(request: web.Request, handler):
        if request.method == "OPTIONS":
            return web.Response(status=204, headers=CORS_HEADERS)
        response = await handler(request)
        for key, value in CORS_HEADERS.items():
            response.headers[key] = value
        return response

    app = web.Application(middlewares=[cors_middleware])
    app.router.add_post("/publish", relay.handle_publish)
    app.router.add_get("/health", relay.handle_health)
    app.router.add_get("/topics", relay.handle_topics)
    app.router.add_get("/", relay.handle_topics)
    app.router.add_put("/config/{instance_id}", relay.handle_config_put)
    app.router.add_post("/config/{instance_id}", relay.handle_config_post)
    app.router.add_get("/config/{instance_id}", relay.handle_config_get)
    app.router.add_get("/sources/status", relay.handle_sources_list_status)
    app.router.add_get("/sources/{instance_id}/status", relay.handle_sources_status)
    app.router.add_get("/sources/{instance_id}/parecer", relay.handle_sources_parecer)
    app.router.add_get("/series/{instance_id}", relay.handle_series)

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
