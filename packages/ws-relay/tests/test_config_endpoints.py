"""Testes para POST/PUT/GET /config/{id} (Q2): escrita no SQLite do kernel e publicacao de source.config.v1."""

from __future__ import annotations

import asyncio
import json
import re
import sys
from pathlib import Path

import jsonschema
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import relay  # noqa: E402
from source_contracts import config_hash_for_params, sanitize_config_params

REPO_ROOT = Path(__file__).resolve().parents[3]
CONTRACTS = relay.load_contracts()

HASH_RE = re.compile(r"^[0-9a-f]{8,64}$")


class FakeRequest:
    def __init__(self, instance_id: str, body):
        self.match_info = {"instance_id": instance_id}
        self._body = body

    async def json(self):
        return self._body


def run(coro):
    return asyncio.run(coro)


def make_store(tmp_path) -> relay.KernelConfigStore:
    return relay.KernelConfigStore(db_path=tmp_path / "kernel.sqlite")


def seed(store: relay.KernelConfigStore, instance_id: str, type_id: str = "awc-metar", params=None) -> None:
    store.ensure_schema()
    params = params or {}
    config_hash = config_hash_for_params(type_id, params, None)
    with store._connect() as conn:
        conn.execute(
            "INSERT INTO source_instances(instance_id,type_id,label,enabled,params,secretRef,priority,config_hash,created_at,updated_at)"
            " VALUES(?,?,?,?,?,?,?,?,?,?)",
            (
                instance_id,
                type_id,
                f"{type_id} (seed)",
                1,
                json.dumps(params, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                None,
                100,
                config_hash,
                "2026-12-05T16:00:00Z",
                "2026-12-05T16:00:00Z",
            ),
        )
        conn.commit()


def test_config_hash_eh_hex_deterministico():
    h1 = config_hash_for_params("awc-metar", {"station": "SBGR", "poll_s": 60}, None)
    h2 = config_hash_for_params("awc-metar", {"station": "SBGR", "poll_s": 60}, None)
    h3 = config_hash_for_params("awc-metar", {"station": "SBSP", "poll_s": 60}, None)
    assert HASH_RE.match(h1)
    assert h1 == h2
    assert h1 != h3


def test_sanitize_config_params_remove_chaves_sensiveis():
    sanitized, redacted = sanitize_config_params(
        {"station": "SBGR", "api_key": "s3cr3t", "Authorization": "Bearer xyz", "poll_s": 30}
    )
    assert sanitized == {"poll_s": 30, "station": "SBGR"}
    assert "api_key" in redacted
    assert any("authorization" in r.lower() for r in redacted)


def test_put_grava_no_sqlite_do_kernel_e_publica_source_config(tmp_path):
    store = make_store(tmp_path)
    r = relay.Relay(CONTRACTS)
    r.config_store = store
    body = {
        "type_id": "awc-metar",
        "params": {"station": "SBGR", "poll_s": 30},
        "label": "METAR SBGR",
    }
    resp = run(r.handle_config_put(FakeRequest("awc-metar@default", body)))
    assert resp.status == 200, resp.body
    data = json.loads(resp.body)
    assert data["ok"] is True
    assert data["instance_id"] == "awc-metar@default"
    assert data["type_id"] == "awc-metar"
    assert data["applied_to"] == ["awc-metar@default"]
    assert HASH_RE.match(data["config_hash"])
    assert data["params"] == {"poll_s": 30, "station": "SBGR"}

    # gravado no SQLite do kernel
    row = store.get("awc-metar@default")
    assert row is not None
    assert row["config_hash"] == data["config_hash"]
    assert row["params"] == {"poll_s": 30, "station": "SBGR"}

    # publicado como source.config.v1 via ingestao
    assert r.published.get("source.config") == 1
    raw = json.loads(r.last_raw["source.config"])
    assert raw["version"] == "1.0"
    assert raw["topic"] == "source.config"
    payload = raw["payload"]
    assert payload["type"] == "source.config.v1"
    assert payload["instance_id"] == "awc-metar@default"
    assert payload["type_id"] == "awc-metar"
    assert payload["config_hash"] == data["config_hash"]
    assert payload["applied_to"] == ["awc-metar@default"]
    assert isinstance(payload["provenance"], dict)
    jsonschema.Draft202012Validator(CONTRACTS["source.config"]).validate(payload)


def test_post_mescla_params_sobre_existentes(tmp_path):
    store = make_store(tmp_path)
    r = relay.Relay(CONTRACTS)
    r.config_store = store
    seed(store, "awc-metar@default", params={"station": "SBGR", "poll_s": 60})

    resp = run(r.handle_config_post(FakeRequest("awc-metar@default", {"params": {"poll_s": 120}})))
    assert resp.status == 200
    row = store.get("awc-metar@default")
    assert row["params"] == {"poll_s": 120, "station": "SBGR"}  # mesclado, nao substituído

    # PUT substitui params por completo
    run(r.handle_config_put(FakeRequest("awc-metar@default", {"params": {"lon": -46.4731}})))
    row = store.get("awc-metar@default")
    assert row["params"] == {"lon": -46.4731}


def test_put_instancia_desconhecida_retorna_404(tmp_path):
    store = make_store(tmp_path)
    r = relay.Relay(CONTRACTS)
    r.config_store = store
    resp = run(
        r.handle_config_put(
            FakeRequest("fulano@default", {"type_id": "awc-metar", "params": {}})
        )
    )
    assert resp.status == 404
    assert store.get("fulano@default") is None  # nada gravado


def test_put_rejeita_chave_sensivel_em_params(tmp_path):
    store = make_store(tmp_path)
    r = relay.Relay(CONTRACTS)
    r.config_store = store
    resp = run(
        r.handle_config_put(
            FakeRequest("awc-metar@default", {"type_id": "awc-metar", "params": {"station": "SBGR", "api_key": "s3cr3t"}})
        )
    )
    assert resp.status == 200
    data = json.loads(resp.body)
    assert "api_key" not in data["params"]
    assert "api_key" in data["redacted_fields"]
    row = store.get("awc-metar@default")
    assert "api_key" not in row["params"]


def test_put_type_id_nao_pode_mudar_instancia_existente(tmp_path):
    store = make_store(tmp_path)
    r = relay.Relay(CONTRACTS)
    r.config_store = store
    seed(store, "opensky@default", type_id="opensky")
    resp = run(
        r.handle_config_put(
            FakeRequest("opensky@default", {"type_id": "awc-metar", "params": {}})
        )
    )
    assert resp.status == 409, resp.body


def test_get_depois_de_put_retorna_linha_do_kernel(tmp_path):
    store = make_store(tmp_path)
    r = relay.Relay(CONTRACTS)
    r.config_store = store
    run(r.handle_config_put(FakeRequest("awc-metar@default", {"type_id": "awc-metar", "params": {"station": "SBGR"}})))
    resp = run(r.handle_config_get(FakeRequest("awc-metar@default", None)))
    assert resp.status == 200
    data = json.loads(resp.body)
    assert data["ok"] is True
    assert data["source"] == "kernel-sqlite"
    assert data["instance_id"] == "awc-metar@default"
    assert data["params"] == {"station": "SBGR"}
    assert HASH_RE.match(data["config_hash"])


def test_get_instancia_desconhecida_retorna_404(tmp_path):
    store = make_store(tmp_path)
    r = relay.Relay(CONTRACTS)
    r.config_store = store
    resp = run(r.handle_config_get(FakeRequest("naoexiste@default", None)))
    assert resp.status == 404


def test_body_nao_objeto_retorna_400(tmp_path):
    store = make_store(tmp_path)
    r = relay.Relay(CONTRACTS)
    r.config_store = store
    resp = run(r.handle_config_put(FakeRequest("awc-metar@default", [1, 2, 3])))
    assert resp.status == 400


def test_instance_id_invalido_retorna_400(tmp_path):
    store = make_store(tmp_path)
    r = relay.Relay(CONTRACTS)
    r.config_store = store
    resp = run(r.handle_config_put(FakeRequest("../../etc", {"type_id": "awc-metar", "params": {}})))
    assert resp.status == 400
