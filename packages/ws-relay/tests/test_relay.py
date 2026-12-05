"""Testes do relay: validacao de ingestao e proibicao de escrita em topicos do sim."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import relay  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[3]
WEATHER = json.loads((REPO_ROOT / "contracts" / "examples" / "weather.state.v1.example.json").read_text(encoding="utf-8"))

CONTRACTS = relay.load_contracts()


def envelope(topic: str, payload: dict, **overrides) -> dict:
    base = {
        "version": "1.0",
        "topic": topic,
        "source": "weather-svc",
        "seq": 0,
        "ts_utc": "2026-12-05T16:00:00Z",
        "payload": payload,
    }
    base.update(overrides)
    return base


def test_aceita_payload_valido_do_contrato():
    topic, payload = relay.validate_envelope(envelope("weather.state", WEATHER), CONTRACTS)
    assert topic == "weather.state"
    assert payload["station"] == "SBGR"


def test_rejeita_topico_do_sim_com_403():
    with pytest.raises(relay.PublishError) as exc:
        relay.validate_envelope(envelope("sim.state", {"lat": 0}), CONTRACTS)
    assert exc.value.status == 403


def test_rejeita_topico_desconhecido():
    with pytest.raises(relay.PublishError) as exc:
        relay.validate_envelope(envelope("atc.command", {"x": 1}), CONTRACTS)
    assert exc.value.status == 400


def test_rejeita_payload_invalido():
    invalido = dict(WEATHER)
    invalido["extra"] = "nao permitido"
    with pytest.raises(relay.PublishError) as exc:
        relay.validate_envelope(envelope("weather.state", invalido), CONTRACTS)
    assert "payload invalido" in str(exc.value)


def test_rejeita_ts_invalido():
    with pytest.raises(relay.PublishError):
        relay.validate_envelope(envelope("weather.state", WEATHER, ts_utc="ontem"), CONTRACTS)


def test_payload_cru_ganha_envelope():
    contador: dict[str, int] = {}
    env = relay.build_envelope(WEATHER, {"topic": "weather.state", "source": "weather-svc"}, contador)
    assert env["topic"] == "weather.state"
    assert env["version"] == "1.0"
    assert env["seq"] == 0
    relay.validate_envelope(env, CONTRACTS)

    env2 = relay.build_envelope(WEATHER, {"topic": "weather.state"}, contador)
    assert env2["seq"] == 1


def test_payload_cru_sem_topico_falha():
    with pytest.raises(relay.PublishError):
        relay.build_envelope(WEATHER, {}, {})
