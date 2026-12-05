#!/usr/bin/env python3
"""scripts/validate_stream.py

Conecta ao WebSocket do sim-bridge (ws://localhost:9001/sim) por 10 segundos,
coleta mensagens e valida cada uma contra os schemas JSON de contracts/.

Falha se qualquer mensagem tiver alert_level invalido (ex: 'ok'/'warn' em vez de
'normal'/'warning'/'critical') ou nao validar contra o schema correspondente.

Retorna 0 se todas as mensagens validam, 1 caso contrário.
"""

from __future__ import annotations

import asyncio
import json
import sys
import time
from pathlib import Path

try:
    import websockets
except ImportError as exc:
    print(f"ERRO: websockets nao instalado ({exc}). Rode: pip install websockets")
    sys.exit(1)

try:
    import jsonschema
except ImportError as exc:
    print(f"ERRO: jsonschema nao instalado ({exc}). Rode: pip install jsonschema")
    sys.exit(1)

REPO_ROOT = Path(__file__).resolve().parent.parent
CONTRACTS_DIR = REPO_ROOT / "contracts"

WS_URL = "ws://localhost:9001/sim"
COLLECT_SECONDS = 10
MIN_MESSAGES = 20

VALID_ALERT_LEVELS = {"normal", "warning", "critical"}


def carregar_schema(nome: str) -> dict:
    with (CONTRACTS_DIR / f"{nome}.v1.json").open("r", encoding="utf-8") as fh:
        return json.load(fh)


SCHEMA_SIM_STATE = carregar_schema("sim.state")
SCHEMA_VAS_METRICS = carregar_schema("vas.metrics")

VALIDATOR_SIM_STATE = jsonschema.Draft202012Validator(SCHEMA_SIM_STATE)
VALIDATOR_VAS_METRICS = jsonschema.Draft202012Validator(SCHEMA_VAS_METRICS)


def validar_mensagem(envelope: dict) -> list[str]:
    """Valida um envelope contra o schema do topico. Retorna lista de erros."""
    erros: list[str] = []
    topico = envelope.get("topic", "")
    payload = envelope.get("payload", {})

    if topico == "sim.state":
        erros.extend(
            f"sim.state: {e.message}"
            for e in VALIDATOR_SIM_STATE.iter_errors(payload)
        )
    elif topico == "vas.metrics":
        alert_level = payload.get("alert_level", "")
        if alert_level not in VALID_ALERT_LEVELS:
            erros.append(
                f"vas.metrics: alert_level invalido '{alert_level}' "
                f"(esperado um de {sorted(VALID_ALERT_LEVELS)})"
            )
        erros.extend(
            f"vas.metrics: {e.message}"
            for e in VALIDATOR_VAS_METRICS.iter_errors(payload)
        )
    else:
        erros.append(f"topico desconhecido: {topico}")

    return erros


async def coletar_mensagens() -> list[dict]:
    mensagens: list[dict] = []
    deadline = time.monotonic() + COLLECT_SECONDS

    async with websockets.connect(WS_URL) as ws:
        while time.monotonic() < deadline:
            try:
                restante = deadline - time.monotonic()
                if restante <= 0:
                    break
                mensagem = await asyncio.wait_for(ws.recv(), timeout=min(restante, 2.0))
                try:
                    envelope = json.loads(mensagem)
                except json.JSONDecodeError:
                    print(f"  [ERRO] mensagem nao e JSON valido: {mensagem[:120]}")
                    continue
                mensagens.append(envelope)
                topico = envelope.get("topic", "?")
                seq = envelope.get("seq", "?")
                print(f"  [{topico}] seq={seq}")
            except asyncio.TimeoutError:
                continue

    return mensagens


async def main() -> int:
    print(f"Conectando a {WS_URL} por {COLLECT_SECONDS}s...")
    try:
        mensagens = await coletar_mensagens()
    except Exception as exc:
        print(f"ERRO ao conectar ao WebSocket: {exc}")
        print("Certifique-se de que o sim-bridge esta rodando em modo live na porta 9001.")
        return 1

    print(f"\nColetadas {len(mensagens)} mensagens (minimo esperado: {MIN_MESSAGES}).")

    if len(mensagens) < MIN_MESSAGES:
        print(f"FALHA: poucas mensagens ({len(mensagens)} < {MIN_MESSAGES}).")
        return 1

    total_erros = 0
    for i, envelope in enumerate(mensagens):
        erros = validar_mensagem(envelope)
        if erros:
            total_erros += len(erros)
            topico = envelope.get("topic", "?")
            seq = envelope.get("seq", "?")
            print(f"FALHA mensagem {i} [{topico} seq={seq}]:")
            for e in erros:
                print(f"  - {e}")

    if total_erros > 0:
        print(f"\nFALHA — {total_erros} erro(s) de validacao em {len(mensagens)} mensagens.")
        return 1

    print(f"\nOK — todas as {len(mensagens)} mensagens validaram contra os schemas.")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
