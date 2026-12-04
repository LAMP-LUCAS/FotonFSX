# scripts/validate_contracts.py
"""Valida os pares schema-exemplo de contracts/ (JSON Schema Draft 2020-12).

Convenção: cada schema em contracts/<nome>.v1.json é pareado com o exemplo
em contracts/examples/<nome>.v1.example.json. Retorna 0 se todos validam,
1 caso contrário.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

try:
    import jsonschema
except ImportError as exc:  # pragma: no cover - depende do ambiente
    print(f"ERRO: jsonschema não instalado ({exc}). Rode: pip install jsonschema")
    sys.exit(1)

REPO_ROOT = Path(__file__).resolve().parent.parent
CONTRACTS_DIR = REPO_ROOT / "contracts"
EXAMPLES_DIR = CONTRACTS_DIR / "examples"


def carregar_json(caminho: Path):
    with caminho.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def main() -> int:
    if not CONTRACTS_DIR.is_dir():
        print(f"ERRO: diretório de contratos não encontrado: {CONTRACTS_DIR}")
        return 1

    schemas = sorted(CONTRACTS_DIR.glob("*.v1.json"))
    if not schemas:
        print("ERRO: nenhum schema *.v1.json encontrado em contracts/")
        return 1

    total = 0
    falhas = 0

    for schema_path in schemas:
        total += 1
        stem = schema_path.stem  # ex.: "vas.metrics.v1"
        example_path = EXAMPLES_DIR / f"{stem}.example.json"

        if not example_path.is_file():
            print(f"FALHA [{schema_path.name}]: exemplo não encontrado -> {example_path}")
            falhas += 1
            continue

        try:
            schema = carregar_json(schema_path)
            exemplo = carregar_json(example_path)
        except (json.JSONDecodeError, OSError) as exc:
            print(f"FALHA [{schema_path.name}]: erro ao ler JSON -> {exc}")
            falhas += 1
            continue

        try:
            jsonschema.Draft202012Validator(schema).validate(exemplo)
            print(f"OK   [{schema_path.name}] <- {example_path.name}")
        except jsonschema.ValidationError as exc:
            falhas += 1
            caminho = " -> ".join(str(p) for p in exc.path) if exc.path else "(raiz)"
            print(f"FALHA [{schema_path.name}]: {exc.message} [{caminho}]")
        except Exception as exc:  # schema inválido, etc.
            falhas += 1
            print(f"FALHA [{schema_path.name}]: {exc}")

    print()
    if falhas == 0:
        print(f"OK — {total} pares validados")
        return 0
    print(f"FALHA — {falhas} de {total} pares com erro")
    return 1


if __name__ == "__main__":
    sys.exit(main())
