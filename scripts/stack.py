#!/usr/bin/env python3
"""Compat wrapper (LEGADO).

`scripts/stack.py` mantido apenas por compatibilidade. O entrypoint canônico é
`scripts/stack_up.py` (`just up`), que faz preflight, lock, health gates,
negociação de endpoint e shutdown ordenado.

Este wrapper delega para stack_up.py para evitar o bug histórico: o stack.py
antigo podia escolher porta fallback do relay sem atualizar endpoint.js, fazendo
o HUD conectar na porta errada.
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STACK_UP = ROOT / "scripts" / "stack_up.py"


def main() -> int:
    print("[compat] scripts/stack.py está descontinuado; delegando para scripts/stack_up.py (just up).", flush=True)
    print("[compat] Use: just up  |  just up-replay  |  just up-status", flush=True)
    cmd = [sys.executable, str(STACK_UP), *sys.argv[1:]]
    return subprocess.call(cmd, cwd=str(ROOT))


if __name__ == "__main__":
    raise SystemExit(main())
