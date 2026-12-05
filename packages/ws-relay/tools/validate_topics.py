#!/usr/bin/env python3
"""Gate de stream da Lane A: valida topicos externos publicados no relay (WS 9001).

Conecta em cada path, coleta por N segundos e valida cada envelope:
- campos do envelope (version, topic, source, seq, ts_utc, payload);
- payload contra o contrato publicado em contracts/;
- exige ao menos uma mensagem por topico quando `--require-all` (padrao).

Uso:
    python packages/ws-relay/tools/validate_topics.py --seconds 12
    python packages/ws-relay/tools/validate_topics.py --seconds 5 --path weather --path sdr
    python packages/ws-relay/tools/validate_topics.py --seconds 12 --ws-port 9001

Saida: 0 = VERDE; 1 = FALHA.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path

import jsonschema
import websockets

REPO_ROOT = Path(__file__).resolve().parents[3]

PATH_TOPIC = {
    "/weather": ("weather.state", "weather.state.v1.json"),
    "/traffic": ("traffic.state", "traffic.state.v1.json"),
    "/sdr": ("sdr.monitor", "sdr.monitor.v1.json"),
    "/basemap": ("ortho.basemap", "ortho.basemap.json"),
}


def load_validators() -> dict[str, jsonschema.Draft202012Validator]:
    validadores = {}
    for _path, (topic, arquivo) in PATH_TOPIC.items():
        with (REPO_ROOT / "contracts" / arquivo).open("r", encoding="utf-8") as fh:
            validadores[topic] = jsonschema.Draft202012Validator(json.load(fh))
    return validadores


async def collect(url: str, seconds: float, topic: str, validator, require: bool) -> tuple[int, list[str], dict | None]:
    erros: list[str] = []
    recebidas = 0
    ultimo: dict | None = None
    try:
        async with websockets.connect(url, open_timeout=3) as ws:
            loop = asyncio.get_event_loop()
            deadline = loop.time() + seconds
            while loop.time() < deadline:
                restante = deadline - loop.time()
                try:
                    raw = await asyncio.wait_for(ws.recv(), timeout=min(restante, 1.0))
                except asyncio.TimeoutError:
                    continue
                recebidas += 1
                try:
                    envelope = json.loads(raw)
                except json.JSONDecodeError:
                    erros.append(f"mensagem nao-JSON em {url}")
                    continue
                if envelope.get("topic") != topic:
                    erros.append(f"topico inesperado em {url}: {envelope.get('topic')!r}")
                    continue
                if envelope.get("version") != "1.0":
                    erros.append(f"{topic}: version invalida")
                if not isinstance(envelope.get("seq"), int):
                    erros.append(f"{topic}: seq invalido")
                if not isinstance(envelope.get("source"), str) or not envelope.get("source"):
                    erros.append(f"{topic}: source ausente")
                payload = envelope.get("payload")
                if not isinstance(payload, dict):
                    erros.append(f"{topic}: payload ausente")
                    continue
                for erro in validator.iter_errors(payload):
                    caminho = "/".join(str(p) for p in erro.path) or "(raiz)"
                    erros.append(f"{topic}: {erro.message} [{caminho}]")
                ultimo = payload
    except Exception as exc:
        erros.append(f"falha ao conectar em {url}: {type(exc).__name__}: {exc}")
    if require and recebidas == 0:
        erros.append(f"nenhuma mensagem em {url}")
    return recebidas, erros, ultimo


async def main() -> int:
    parser = argparse.ArgumentParser(description="Valida topicos externos no relay WS 9001")
    parser.add_argument("--seconds", type=float, default=12.0)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--ws-port", type=int, default=9001)
    parser.add_argument("--path", action="append", choices=sorted(PATH_TOPIC), help="paths a validar (padrao: todos)")
    parser.add_argument("--no-require-all", action="store_true")
    args = parser.parse_args()

    paths = args.path or sorted(PATH_TOPIC)
    validadores = load_validators()
    require = not args.no_require_all

    resultados = await asyncio.gather(
        *(
            collect(
                f"ws://{args.host}:{args.ws_port}{path}",
                args.seconds,
                PATH_TOPIC[path][0],
                validadores[PATH_TOPIC[path][0]],
                require,
            )
            for path in paths
        )
    )

    erros_total = 0
    for path, (recebidas, erros, ultimo) in zip(paths, resultados):
        topic, _ = PATH_TOPIC[path]
        if erros:
            erros_total += len(erros)
            print(f"FALHA {path} [{topic}] ({recebidas} msgs):")
            for erro in erros[:10]:
                print(f"  - {erro}")
        else:
            estado = "?"
            if ultimo:
                if ultimo.get("stale"):
                    estado = "ausente/stale"
                elif ultimo.get("degraded"):
                    estado = "degradada"
                else:
                    estado = "ok"
            print(f"OK    {path} [{topic}] {recebidas} msgs; estado={estado}; source={ultimo and ultimo.get('source')}")

    print()
    if erros_total:
        print(f"FALHA - {erros_total} erro(s)")
        return 1
    print("OK - topicos externos publicados e validos contra os contratos")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
