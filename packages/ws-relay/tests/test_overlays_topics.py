"""Testes dos novos topicos de sobreposicao (M1, laneA): fires.state, imagery.layer,
wx.aloft, thermal.index. Os payloads sao validados contra contracts/ publicados."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import relay  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[3]

CONTRACTS = relay.load_contracts()

NOVOS = {
    "fires.state": "fires.state.v1.example.json",
    "imagery.layer": "imagery.layer.v1.example.json",
    "wx.aloft": "wx.aloft.v1.example.json",
    "thermal.index": "thermal.index.v1.example.json",
}


def envelope(topic: str, payload: dict, **overrides) -> dict:
    base = {
        "version": "1.0",
        "topic": topic,
        "source": "source-kernel",
        "seq": 0,
        "ts_utc": "2026-12-09T11:00:00Z",
        "payload": payload,
    }
    base.update(overrides)
    return base


def test_novos_topicos_estao_no_contrato():
    for topico in NOVOS:
        assert topico in CONTRACTS, f"topico {topico} ausente de TOPIC_CONTRACTS"


def test_payload_exemplo_de_cada_novo_topico_aceito():
    for topico, arquivo in NOVOS.items():
        payload = json.loads((REPO_ROOT / "contracts" / "examples" / arquivo).read_text(encoding="utf-8"))
        topico_ret, payload_ret = relay.validate_envelope(envelope(topico, payload), CONTRACTS)
        assert topico_ret == topico
        assert payload_ret is payload


def test_topico_desconhecido_continuar_rejeitado():
    with pytest.raises(relay.PublishError) as exc:
        relay.validate_envelope(envelope("terra.nova", {"x": 1}), CONTRACTS)
    assert exc.value.status == 400


def test_topico_do_sim_continuar_proibido_403():
    with pytest.raises(relay.PublishError) as exc:
        relay.validate_envelope(envelope("sim.state", {"lat": 0}), CONTRACTS)
    assert exc.value.status == 403


def test_fires_estado_degradado_sem_hotspots_e_valido():
    payload = {
        "source": "none",
        "observed_at": "2026-12-09T11:00:00Z",
        "degraded": True,
        "reason": "MAP_KEY nao configurada",
        "stale": False,
        "bbox": {"lat_min": -24.0, "lat_max": -23.0, "lon_min": -47.0, "lon_max": -46.0},
        "count": 0,
        "hotspots": [],
        "integrity": {"fabricated": False, "complete": False},
    }
    topico_ret, _ = relay.validate_envelope(envelope("fires.state", payload), CONTRACTS)
    assert topico_ret == "fires.state"


def test_thermal_index_carrega_basis_derivado():
    payload = {
        "source": "none",
        "observed_at": "2026-12-09T11:00:00Z",
        "degraded": True,
        "reason": "sem dado subjacente fresco",
        "stale": False,
        "basis": "derived:open-meteo",
        "lat": -23.43,
        "lon": -46.47,
        "thermal_index": None,
        "lift_kt": None,
        "level": None,
    }
    topico_ret, _ = relay.validate_envelope(envelope("thermal.index", payload), CONTRACTS)
    assert topico_ret == "thermal.index"
