#!/usr/bin/env python3
"""Gate reproduzivel da Lane A (FATIA 1) - contratos.

Cobre o que `just validate` nao cobre:

1. Meta-validacao Draft 2020-12 de TODOS os JSON em contracts/ (inclui
   `ortho.basemap.json`, que nao casa com o glob `*.v1.json` - L-W6).
2. Pares schema<->exemplo dos 4 contratos externos, inclusive o par
   `ortho.basemap` que `scripts/validate_contracts.py` nao varre.
3. Proveniencia obrigatoria: `source`, `observed_at`, `degraded` e `reason`
   devem estar em `required` e em `properties` com `additionalProperties: false`.
4. M1.2: cada exemplo dos contratos externos valida como `payload` dentro de um
   envelope `event.envelope.v1` valido (topico permitido pelo envelope v1),
   sem alterar o envelope existente.

Read-only: apenas le arquivos. Nao usa rede. Nao escreve nada.

Uso: python packages/ws-relay/tools/lane_a_gate.py
Saida: 0 = VERDE; 1 = FALHA.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

try:
    import jsonschema
except ImportError as exc:  # pragma: no cover - depende do ambiente
    print(f"FALHA: jsonschema nao instalado ({exc})")
    sys.exit(1)

REPO_ROOT = Path(__file__).resolve().parents[3]
CONTRACTS_DIR = REPO_ROOT / "contracts"
EXAMPLES_DIR = CONTRACTS_DIR / "examples"

EXTERNAL_CONTRACTS = {
    "weather.state.v1": "weather.state.v1.example.json",
    "traffic.state.v1": "traffic.state.v1.example.json",
    "ortho.basemap": "ortho.basemap.example.json",
    "sdr.monitor.v1": "sdr.monitor.v1.example.json",
}

PROVENANCE_FIELDS = ("source", "observed_at", "degraded", "reason")


def load(path: Path) -> dict:
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def main() -> int:
    falhas: list[str] = []
    checados = 0

    # 1. Meta-validacao de todos os JSON de contrato.
    for schema_path in sorted(CONTRACTS_DIR.glob("*.json")):
        checados += 1
        try:
            jsonschema.Draft202012Validator.check_schema(load(schema_path))
            print(f"OK   meta-2020-12 [{schema_path.name}]")
        except jsonschema.SchemaError as exc:
            falhas.append(f"meta-2020-12 [{schema_path.name}]: {exc.message}")

    # 2. Pares schema<->exemplo dos contratos externos.
    envelope_schema = load(CONTRACTS_DIR / "event.envelope.v1.json")
    envelope_validator = jsonschema.Draft202012Validator(envelope_schema)

    for stem, example_name in EXTERNAL_CONTRACTS.items():
        schema_path = CONTRACTS_DIR / f"{stem}.json"
        example_path = EXAMPLES_DIR / example_name

        if not schema_path.is_file():
            falhas.append(f"contrato ausente: {schema_path.name}")
            continue
        if not example_path.is_file():
            falhas.append(f"exemplo ausente: {example_path.name}")
            continue

        schema = load(schema_path)
        exemplo = load(example_path)

        try:
            jsonschema.Draft202012Validator(schema).validate(exemplo)
            print(f"OK   par [{schema_path.name}] <- {example_path.name}")
        except jsonschema.ValidationError as exc:
            caminho = "/".join(str(p) for p in exc.path) or "(raiz)"
            falhas.append(f"par [{schema_path.name}] {exc.message} [{caminho}]")

        # 3. Proveniencia declarada como obrigatoria no contrato.
        for campo in PROVENANCE_FIELDS:
            if campo not in schema.get("required", []):
                falhas.append(f"[{schema_path.name}] campo de proveniencia '{campo}' nao e required")
            if campo not in schema.get("properties", {}):
                falhas.append(f"[{schema_path.name}] campo de proveniencia '{campo}' ausente em properties")
        if schema.get("additionalProperties") is not False:
            falhas.append(f"[{schema_path.name}] additionalProperties deve ser false")

        # 4. M1.2: payload cabe em envelope v1 valido, sem tocar no envelope.
        envelope = {
            "version": "1.0",
            "topic": "system.health",
            "source": "orchestrator",
            "seq": 0,
            "ts_utc": "2026-12-05T16:00:00Z",
            "payload": exemplo,
        }
        erros = list(envelope_validator.iter_errors(envelope))
        if erros:
            for erro in erros:
                caminho = "/".join(str(p) for p in erro.path) or "(raiz)"
                falhas.append(f"M1.2 [{schema_path.name}] payload nao cabe em envelope: {erro.message} [{caminho}]")
        else:
            print(f"OK   M1.2 [{schema_path.name}] exemplo valida como payload de event.envelope.v1")

    print()
    if falhas:
        print(f"FALHA - {len(falhas)} problema(s):")
        for falha in falhas:
            print(f"  - {falha}")
        return 1

    print(f"OK - {checados} contratos meta-validados; 4 pares externos validados; M1.2 provado.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
