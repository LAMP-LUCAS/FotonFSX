#!/usr/bin/env python3
"""scripts/wave_check.py

Verifica a integridade dos arquivos de seed (blackbox .jsonl) e dos
contratos JSON Schema em contracts/. Retorna 0 se tudo estiver íntegro.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
CONTRACTS_DIR = REPO_ROOT / "contracts"
RECORDINGS_DIR = REPO_ROOT / "recordings"


def list_seed_files() -> list[Path]:
    if not RECORDINGS_DIR.exists():
        return []
    return sorted(RECORDINGS_DIR.glob("seed-*.jsonl"))


def list_contract_files() -> list[Path]:
    if not CONTRACTS_DIR.exists():
        return []
    return sorted(CONTRACTS_DIR.glob("*.v1.json"))


def validate_jsonl(path: Path) -> list[str]:
    erros: list[str] = []
    with path.open("r", encoding="utf-8") as fh:
        for i, linha in enumerate(fh, start=1):
            linha = linha.strip()
            if not linha:
                continue
            try:
                json.loads(linha)
            except json.JSONDecodeError as exc:
                erros.append(f"{path.name}:{i}: JSON inválido: {exc}")
    return erros


def main() -> int:
    erros: list[str] = []

    seeds = list_seed_files()
    if not seeds:
        print("[wave_check] AVISO: nenhum arquivo seed-*.jsonl encontrado em recordings/")
    for seed in seeds:
        e = validate_jsonl(seed)
        erros.extend(e)
        if e:
            print(f"[wave_check] FALHA seed {seed.name}: {len(e)} erro(es)")
        else:
            print(f"[wave_check] OK seed {seed.name}")

    contracts = list_contract_files()
    if not contracts:
        print("[wave_check] AVISO: nenhum contrato *.v1.json encontrado em contracts/")
    for contract in contracts:
        try:
            with contract.open("r", encoding="utf-8") as fh:
                json.load(fh)
            print(f"[wave_check] OK contrato {contract.name}")
        except (json.JSONDecodeError, OSError) as exc:
            erros.append(f"{contract.name}: {exc}")
            print(f"[wave_check] FALHA contrato {contract.name}: {exc}")

    if erros:
        print(f"\n[wave_check] FALHA — {len(erros)} erro(es) encontrado(s).")
        return 1
    print(f"\n[wave_check] OK — {len(seeds)} seed(s) + {len(contracts)} contrato(s) íntegro(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
