"""Testes do traffic-svc: OpenSky ok, OpenSky derrubado, ambos derrubados."""

from __future__ import annotations

import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import jsonschema
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from traffic_svc.core import TrafficSources, bbox_from, build_state  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[3]
SCHEMA = json.loads((REPO_ROOT / "contracts" / "traffic.state.v1.json").read_text(encoding="utf-8"))

NOW = 1796497205
OPENSKY_OK = {
    "time": NOW,
    "states": [
        ["e495a1", "GLO1234 ", "Brazil", NOW - 4, NOW, -46.4731, -23.4356, 3810.0, False, 146.6, 342.5],
        ["a1b2c3", "AZU4321 ", "Brazil", NOW - 9, NOW, -46.6562, -23.6278, 0.0, True, 6.2, 90.0],
    ],
}

DUMP1090_OK = {
    "now": NOW + 2,
    "aircraft": [
        {
            "hex": "abc123",
            "flight": "TAM9001 ",
            "lat": -23.5,
            "lon": -46.3,
            "alt_baro": 12000,
            "gs": 280,
            "track": 45.0,
            "seen_pos": 1.5,
        },
        {
            "hex": "def456",
            "flight": "",
            "lat": -23.6,
            "lon": -46.4,
            "alt_baro": "ground",
            "gs": 0,
            "track": None,
            "seen_pos": 3.0,
        },
    ],
}


class _Handler(BaseHTTPRequestHandler):
    routes: dict[str, tuple[int, object]] = {}

    def do_GET(self):  # noqa: N802
        path = self.path.split("?", 1)[0]
        status, body = self.routes.get(path, (404, {"error": "not found"}))
        payload = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *_args):
        pass


@pytest.fixture()
def server():
    handler = type("Handler", (_Handler,), {"routes": {}})
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{httpd.server_address[1]}"
    try:
        yield base, handler.routes
    finally:
        httpd.shutdown()
        httpd.server_close()


def sources(base: str) -> TrafficSources:
    return TrafficSources(opensky_url=f"{base}/opensky", dump1090_url=f"{base}/json", timeout_s=2.0)


def validate(payload: dict) -> None:
    jsonschema.Draft202012Validator(SCHEMA).validate(payload)


def test_bbox_centrada_no_ponto():
    bbox = bbox_from(0.0, 0.0, 60.0)
    assert bbox["lat_min"] == pytest.approx(-1.0)
    assert bbox["lat_max"] == pytest.approx(1.0)
    assert bbox["lon_min"] == pytest.approx(-1.0)
    assert bbox["lon_max"] == pytest.approx(1.0)


def test_opensky_ok(server):
    base, routes = server
    routes["/opensky"] = (200, OPENSKY_OK)

    payload = build_state(-23.4356, -46.4731, 40.0, sources(base))

    assert payload["source"] == "opensky"
    assert payload["degraded"] is False
    assert payload["stale"] is False
    assert payload["count"] == 2
    assert payload["aircraft"][0]["callsign"] == "GLO1234"
    assert payload["aircraft"][1]["on_ground"] is True
    validate(payload)


def test_opensky_derrubado_usa_dump1090(server):
    base, routes = server
    routes["/opensky"] = (503, {"error": "unavailable"})
    routes["/json"] = (200, DUMP1090_OK)

    payload = build_state(-23.4356, -46.4731, 40.0, sources(base))

    assert payload["source"] == "dump1090"
    assert payload["degraded"] is True
    assert payload["stale"] is False
    assert "provedor de tráfego sem resposta" in payload["reason"]
    assert payload["count"] == 2
    assert payload["aircraft"][1]["alt_ft"] == 0.0
    assert payload["aircraft"][1]["on_ground"] is True
    validate(payload)


def test_ambos_derrubados_marca_stale(server):
    base, routes = server
    routes["/opensky"] = (200, OPENSKY_OK)
    primeiro = build_state(-23.4356, -46.4731, 40.0, sources(base))
    assert primeiro["degraded"] is False

    routes["/opensky"] = (500, {"error": "boom"})
    routes["/json"] = (500, {"error": "boom"})
    payload = build_state(-23.4356, -46.4731, 40.0, sources(base), last=primeiro)

    assert payload["degraded"] is True
    assert payload["stale"] is True
    assert payload["source"] == "opensky"
    assert payload["count"] == primeiro["count"]
    assert "provedores de tráfego indisponíveis" in payload["reason"]
    validate(payload)


def test_ambos_derrubados_sem_dado_anterior(server):
    base, routes = server
    routes["/opensky"] = (500, {"error": "boom"})
    routes["/json"] = (500, {"error": "boom"})

    payload = build_state(-23.4356, -46.4731, 40.0, sources(base))

    assert payload["source"] == "none"
    assert payload["degraded"] is True
    assert payload["stale"] is True
    assert payload["count"] == 0
    assert payload["aircraft"] == []
    validate(payload)
