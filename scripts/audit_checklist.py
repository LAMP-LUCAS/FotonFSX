#!/usr/bin/env python3
"""scripts/audit_checklist.py

Checklist executavel de auditoria de contratos (Onda 0).
Verifica, para cada schema em contracts/ (<nome>.v1.json):
  - meta-sintaxe Draft 2020-12 (Draft202012Validator.check_schema)
  - C06: additionalProperties:false no nível raiz (radio.adapter.v1)
  - C07: sim.state.v1 hdg_deg em [0,360) (exclusiveMaximum numerico)
  - C09: radio.adapter.v1 campo adapter_type + enum contem 'mumble'

Retorna 0 se todos os itens PASS, 1 se houver qualquer VERMELHO.
Uso: python scripts/audit_checklist.py [diretorio_contratos]
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

try:
    import jsonschema
except ImportError as exc:  # pragma: no cover - depende do ambiente
    print(f"ERRO: jsonschema nao instalado ({exc}).")
    sys.exit(1)

CONTRACTS_DEFAULT = Path("contracts")


def carregar_json(caminho: Path):
    with caminho.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def check_meta_schema(schema: dict) -> tuple[bool, str]:
    try:
        jsonschema.Draft202012Validator.check_schema(schema)
        return True, "ok"
    except Exception as exc:  # noqa: BLE001
        return False, str(exc)


def avaliar(contratos_dir: Path) -> list[dict]:
    resultados = []
    schemas = sorted(contratos_dir.glob("*.v1.json"))
    if not schemas:
        resultados.append({
            "id": "C00",
            "item": "schemas *.v1.json",
            "status": "FALHA",
            "evidencia": f"nenhum schema encontrado em {contratos_dir}",
        })
        return resultados

    for schema_path in schemas:
        schema = carregar_json(schema_path)
        ok, evid = check_meta_schema(schema)
        resultados.append({
            "id": f"MS-{schema_path.stem}",
            "item": f"meta-schema Draft 2020-12 ({schema_path.name})",
            "status": "PASS" if ok else "FALHA",
            "evidencia": evid,
        })

    # C06: radio.adapter additionalProperties:false na raiz
    radio_path = contratos_dir / "radio.adapter.v1.json"
    if radio_path.is_file():
        radio = carregar_json(radio_path)
        c06 = radio.get("additionalProperties") is False
        resultados.append({
            "id": "C06",
            "item": "additionalProperties:false no nivel raiz (radio.adapter.v1)",
            "status": "PASS" if c06 else "FALHA",
            "evidencia": f"additionalProperties={radio.get('additionalProperties')!r}",
        })
    else:
        resultados.append({
            "id": "C06",
            "item": "additionalProperties:false no nivel raiz (radio.adapter.v1)",
            "status": "FALHA",
            "evidencia": "arquivo nao encontrado",
        })

    # C07: sim.state hdg_deg em [0,360) -> exclusiveMaximum numerico == 360.0
    sim_path = contratos_dir / "sim.state.v1.json"
    if sim_path.is_file():
        simstate = carregar_json(sim_path)
        hdg = simstate.get("properties", {}).get("hdg_deg", {})
        c07 = hdg.get("exclusiveMaximum") == 360.0 and hdg.get("minimum") == 0.0
        resultados.append({
            "id": "C07",
            "item": "sim.state.hdg_deg no intervalo [0,360)",
            "status": "PASS" if c07 else "FALHA",
            "evidencia": f"hdg_deg={hdg}",
        })
    else:
        resultados.append({
            "id": "C07",
            "item": "sim.state.hdg_deg no intervalo [0,360)",
            "status": "FALHA",
            "evidencia": "arquivo nao encontrado",
        })

    # C09: radio.adapter adapter_type + enum contem 'mumble'
    if radio_path.is_file():
        radio = carregar_json(radio_path)
        props = radio.get("properties", {})
        adapter = props.get("adapter_type", {})
        c09_field = "adapter_type" in props
        c09_enum = "mumble" in adapter.get("enum", [])
        c09 = c09_field and c09_enum
        resultados.append({
            "id": "C09",
            "item": "radio.adapter campo adapter_type + enum contem 'mumble'",
            "status": "PASS" if c09 else "FALHA",
            "evidencia": f"field={c09_field}, enum={adapter.get('enum')}",
        })
    else:
        resultados.append({
            "id": "C09",
            "item": "radio.adapter campo adapter_type + enum contem 'mumble'",
            "status": "FALHA",
            "evidencia": "arquivo nao encontrado",
        })

    return resultados


def main() -> int:
    contratos_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else CONTRACTS_DEFAULT
    resultados = avaliar(contratos_dir)

    print("=== scripts/audit_checklist.py (contratos Onda 0) ===")
    print(f"Diretorio: {contratos_dir}\n")
    print(f"{'ID':<8} {'Item':<55} {'Status':<8} Evidencia")
    print("-" * 100)
    falhas = 0
    for r in resultados:
        print(f"{r['id']:<8} {r['item']:<55} {r['status']:<8} {r['evidencia']}")
        if r["status"] != "PASS":
            falhas += 1
    print()
    if falhas == 0:
        print(f"OK — {len(resultados)} item(es) validados, 0 falha(s).")
        return 0
    print(f"FALHA — {falhas} item(s) com problema(s).")
    return 1


if __name__ == "__main__":
    sys.exit(main())
