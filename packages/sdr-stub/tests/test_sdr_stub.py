"""Testes do sdr-stub: catalogo ok, ausente com/sem ultimo catalogo, contrato."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import jsonschema

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sdr_stub.core import build_state, validate_payload  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[3]
PACKAGE = Path(__file__).resolve().parents[1]
SCHEMA = json.loads((REPO_ROOT / "contracts" / "sdr.monitor.v1.json").read_text(encoding="utf-8"))


def validate(payload: dict) -> None:
    jsonschema.Draft202012Validator(SCHEMA).validate(payload)


def test_catalogo_padrao_publica_url_e_metadados():
    payload = build_state(PACKAGE / "catalog.json")

    assert payload["degraded"] is False
    assert payload["stale"] is False
    assert payload["count"] == 4
    assert payload["source"] == "catalog"
    providers = {stream["provider"] for stream in payload["streams"]}
    assert providers == {"liveatc", "websdr", "kiwisdr"}
    assert all(stream["url"].startswith("http") for stream in payload["streams"])
    validate(payload)


def test_catalogo_ausente_marca_degradado_e_stale(tmp_path):
    valido = build_state(PACKAGE / "catalog.json")
    payload = build_state(tmp_path / "nao-existe.json", last=valido)

    assert payload["degraded"] is True
    assert payload["stale"] is True
    assert payload["count"] == valido["count"]
    assert "catalogo nao-existe.json" in payload["reason"]
    validate(payload)


def test_catalogo_ausente_sem_ultimo_e_ausente(tmp_path):
    payload = build_state(tmp_path / "nao-existe.json")

    assert payload["source"] == "none"
    assert payload["degraded"] is True
    assert payload["stale"] is True
    assert payload["count"] == 0
    validate(payload)


def test_catalogo_invalido_nao_publica_stream_quebrado(tmp_path):
    invalido = tmp_path / "catalog.json"
    invalido.write_text(json.dumps({"streams": [{"id": "x", "provider": "liveatc"}]}), encoding="utf-8")
    payload = build_state(invalido)

    assert payload["source"] == "none"
    assert payload["degraded"] is True
    assert payload["count"] == 0
    validate(payload)


def test_validate_payload_rejeita_campo_extra():
    payload = build_state(PACKAGE / "catalog.json")
    payload["extra"] = True
    try:
        validate_payload(payload)
    except jsonschema.ValidationError:
        pass
    else:  # pragma: no cover
        raise AssertionError("payload com campo extra deveria falhar")
