#!/usr/bin/env python3
"""scripts/stream.py

Coleta mensagens do WebSocket do sim-bridge (ws://localhost:9001/sim)
por N segundos e as imprime no stdout. Útil para verificar que a
porta 9001 está publicando envelopes.
"""
from __future__ import annotations

import asyncio
import json
import sys
import time

try:
    import websockets
except ImportError as exc:
    print(f"ERRO: websockets não instalado ({exc}). Rode: pip install websockets")
    sys.exit(1)

WS_URL = "ws://localhost:9001/sim"
COLLECT_SECONDS = 10


async def coletar(segundos: int = COLLECT_SECONDS) -> int:
    contador = 0
    deadline = time.monotonic() + segundos
    print(f"[stream] Conectando a {WS_URL} por {segundos}s...")
    try:
        async with websockets.connect(WS_URL) as ws:
            while time.monotonic() < deadline:
                restante = deadline - time.monotonic()
                if restante <= 0:
                    break
                try:
                    mensagem = await asyncio.wait_for(ws.recv(), timeout=min(restante, 2.0))
                except asyncio.TimeoutError:
                    continue
                try:
                    envelope = json.loads(mensagem)
                except json.JSONDecodeError:
                    print(f"[stream] mensagem não é JSON válido: {mensagem[:120]}")
                    continue
                contador += 1
                topico = envelope.get("topic", "?")
                seq = envelope.get("seq", "?")
                print(f"  [{topico}] seq={seq}")
    except Exception as exc:
        print(f"ERRO ao conectar ao WebSocket: {exc}")
        print("Certifique-se de que o sim-bridge está rodando na porta 9001.")
        return 1
    print(f"\n[stream] Coletadas {contador} mensagens.")
    return 0


def main() -> int:
    return asyncio.run(coletar())


if __name__ == "__main__":
    sys.exit(main())
