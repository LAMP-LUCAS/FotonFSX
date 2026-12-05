#!/usr/bin/env python3
"""scripts/bridge_replay.py

Reproduz um arquivo de gravação blackbox (.jsonl) no WebSocket do
sim-bridge respeitando a cadência original (timestamps ts_utc).
Uso:
    python scripts/bridge_replay.py <caminho-do-jsonl>
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

try:
    import websockets
except ImportError as exc:
    print(f"ERRO: websockets não instalado ({exc}). Rode: pip install websockets")
    sys.exit(1)

WS_URL = "ws://localhost:9001/sim"


def ler_linhas(path: Path) -> list[str]:
    if not path.exists():
        print(f"ERRO: arquivo não encontrado: {path}")
        sys.exit(1)
    linhas = []
    with path.open("r", encoding="utf-8") as fh:
        for linha in fh:
            linha = linha.strip()
            if linha:
                linhas.append(linha)
    return linhas


def extrair_ts(linha: str):
    try:
        doc = json.loads(linha)
        ts = doc.get("ts_utc") or doc.get("payload", {}).get("ts_utc")
        if ts:
            return time.mktime(time.strptime(ts, "%Y-%m-%dT%H:%M:%S.%fZ"))
    except Exception:
        pass
    return None


def main() -> int:
    if len(sys.argv) < 2:
        print("Uso: python scripts/bridge_replay.py <caminho-do-jsonl>")
        return 1
    caminho = Path(sys.argv[1])
    linhas = ler_linhas(caminho)
    print(f"[bridge_replay] Reproduzindo {len(linhas)} linha(s) de {caminho} para {WS_URL}")
    anterior = None
    enviados = 0
    try:
        async def rodar():
            nonlocal anterior, enviados
            async with websockets.connect(WS_URL) as ws:
                for linha in linhas:
                    ts = extrair_ts(linha)
                    if anterior is not None and ts is not None:
                        atraso = ts - anterior
                        if atraso > 0:
                            await asyncio.sleep(atraso)
                    await ws.send(linha)
                    enviados += 1
                    anterior = ts
        import asyncio
        asyncio.run(rodar())
    except Exception as exc:
        print(f"ERRO durante o replay: {exc}")
        return 1
    print(f"[bridge_replay] Enviadas {enviados} mensagens.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
