"""Testes para GET /sources/status, /sources/{id}/status e /sources/{id}/parecer (Q4).

Os dados vem do source.probe.v1 publicado pelo kernel via ingestao e armazenados
pelo relay (ultimo probe por instance_id).
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import relay  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[3]

PROBE_OK = {
    "version": "v1",
    "type": "source.probe.v1",
    "ts_utc": "2026-12-08T12:00:00Z",
    "timestamp": "2026-12-08T12:00:00Z",
    "instance_id": "awc-metar@default",
    "source_id": "awc-metar@default",
    "type_id": "awc-metar",
    "capability": "metar",
    "state": "ok",
    "ok": True,
    "status": 200,
    "latency_ms": 120.5,
    "rate_limit_remaining": 45,
    "resposta": "METAR SBGR 081200Z CAVISO",
    "parecer": "Fonte respondeu HTTP 200 com dados validos.",
    "reason": None,
    "provenance": {"source": "source-kernel", "contract": "source.probe.v1"},
    "redacted_fields": [],
}

PROBE_SEM_PARECER = {
    "version": "v1",
    "type": "source.probe.v1",
    "ts_utc": "2026-12-08T12:05:00Z",
    "instance_id": "opensky@default",
    "type_id": "opensky",
    "state": "ok",
    "ok": True,
    "status": 200,
    "latency_ms": 80.0,
    "rate_limit_remaining": None,
    "resposta": None,
    "parecer": None,
    "reason": None,
}


def envelope(topic: str, payload: dict) -> dict:
    return {
        "version": "1.0",
        "topic": topic,
        "source": "source-kernel",
        "seq": 0,
        "ts_utc": "2026-12-08T12:00:00Z",
        "payload": payload,
    }


class FakeRequest:
    def __init__(self, instance_id=None):
        self.match_info = {"instance_id": instance_id} if instance_id is not None else {}


def run(coro):
    return asyncio.run(coro)


def make_relay():
    return relay.Relay(relay.load_contracts())


def test_contract_source_probe_valido():
    contratos = relay.load_contracts()
    assert "source.probe" in contratos
    validator = __import__("jsonschema").Draft202012Validator(contratos["source.probe"])
    validator.validate(PROBE_OK)
    validator.validate(PROBE_SEM_PARECER)


def test_ingest_armazena_ultimo_probe_por_instancia():
    r = make_relay()
    topic, seq = r.publish(envelope("source.probe", PROBE_OK))
    assert topic == "source.probe"
    assert r.probes["awc-metar@default"] is PROBE_OK
    assert r.published.get("source.probe") == 1


def test_sources_status_retorna_probe_armazenado():
    r = make_relay()
    r.publish(envelope("source.probe", PROBE_OK))
    resp = run(r.handle_sources_status(FakeRequest("awc-metar@default")))
    assert resp.status == 200, resp.body
    data = json.loads(resp.body)
    assert data["ok"] is True
    assert data["source"] == "ws-relay"
    assert data["instance_id"] == "awc-metar@default"
    assert data["type_id"] == "awc-metar"
    assert data["state"] == "ok"
    assert data["probe_ok"] is True
    assert data["status"] == 200
    assert data["latency_ms"] == 120.5
    assert data["rate_limit_remaining"] == 45
    assert data["resposta"] == "METAR SBGR 081200Z CAVISO"
    assert data["parecer"] == "Fonte respondeu HTTP 200 com dados validos."
    assert data["timestamp"] == "2026-12-08T12:00:00Z"
    assert isinstance(data["provenance"], dict)


def test_sources_parecer_retorna_parecer():
    r = make_relay()
    r.publish(envelope("source.probe", PROBE_OK))
    resp = run(r.handle_sources_parecer(FakeRequest("awc-metar@default")))
    assert resp.status == 200
    data = json.loads(resp.body)
    assert data["ok"] is True
    assert data["instance_id"] == "awc-metar@default"
    assert data["parecer"] == "Fonte respondeu HTTP 200 com dados validos."
    assert data["timestamp"] == "2026-12-08T12:00:00Z"


def test_sources_status_sem_parecer_deriva_observacao_real():
    r = make_relay()
    r.publish(envelope("source.probe", PROBE_SEM_PARECER))
    resp = run(r.handle_sources_status(FakeRequest("opensky@default")))
    assert resp.status == 200
    data = json.loads(resp.body)
    assert data["parecer"] == "fonte respondeu HTTP 200 em 80.0ms."
    assert data["rate_limit_remaining"] is None


def test_sources_list_status_retorna_todas_as_fontes():
    r = make_relay()
    r.publish(envelope("source.probe", PROBE_OK))
    r.publish(envelope("source.probe", PROBE_SEM_PARECER))
    resp = run(r.handle_sources_list_status(FakeRequest()))
    assert resp.status == 200
    data = json.loads(resp.body)
    assert data["ok"] is True
    assert data["count"] == 2
    ids = {s["instance_id"] for s in data["sources"]}
    assert ids == {"awc-metar@default", "opensky@default"}


def test_sources_status_fonte_sem_probe_retorna_404():
    r = make_relay()
    resp = run(r.handle_sources_status(FakeRequest("nao-existe@default")))
    assert resp.status == 404
    data = json.loads(resp.body)
    assert data["ok"] is False


def test_sources_parecer_fonte_sem_probe_retorna_404():
    r = make_relay()
    resp = run(r.handle_sources_parecer(FakeRequest("nao-existe@default")))
    assert resp.status == 404


def test_sources_status_instance_id_vazio_retorna_400():
    r = make_relay()
    resp = run(r.handle_sources_status(FakeRequest("")))
    assert resp.status == 400


def test_sources_parecer_instance_id_vazio_retorna_400():
    r = make_relay()
    resp = run(r.handle_sources_parecer(FakeRequest("")))
    assert resp.status == 400
