"""Testes do weather-svc: fonte primaria ok, primaria derrubada, ambas derrubadas."""

from __future__ import annotations

import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import jsonschema
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from weather_svc.core import WeatherSources, build_state  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[3]
SCHEMA = json.loads((REPO_ROOT / "contracts" / "weather.state.v1.json").read_text(encoding="utf-8"))

METAR_OK = [
    {
        "icaoId": "SBGR",
        "obsTime": 1796497200,
        "temp": 18,
        "dewp": 17,
        "wdir": 60,
        "wspd": 10,
        "visib": 4.97,
        "altim": 1018,
        "fltCat": "IFR",
        "rawOb": "METAR SBGR 051900Z 06010KT 8000 -RA OVC008 18/17 Q1018",
    }
]

OPEN_METEO_OK = {
    "current": {
        "time": "2026-12-05T19:00",
        "temperature_2m": 21.4,
        "dew_point_2m": 18.1,
        "wind_speed_10m": 7.2,
        "wind_direction_10m": 130,
        "visibility": 12000,
    }
}


class _Handler(BaseHTTPRequestHandler):
    routes: dict[str, tuple[int, object]] = {}

    def do_GET(self):  # noqa: N802 - API do http.server
        path = self.path.split("?", 1)[0]
        status, body = self.routes.get(path, (404, {"error": "not found"}))
        payload = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *_args):  # silencio nos testes
        pass


@pytest.fixture()
def server():
    handler = type("Handler", (_Handler,), {"routes": {}})
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{httpd.server_address[1]}"
    try:
        yield base, handler.routes
    finally:
        httpd.shutdown()
        httpd.server_close()


def sources(base: str) -> WeatherSources:
    return WeatherSources(primary_url=f"{base}/metar", fallback_url=f"{base}/open-meteo", timeout_s=2.0)


def validate(payload: dict) -> None:
    jsonschema.Draft202012Validator(SCHEMA).validate(payload)


def test_primaria_ok(server):
    base, routes = server
    routes["/metar"] = (200, METAR_OK)

    payload = build_state("SBGR", -23.4, -46.5, sources(base))

    assert payload["source"] == "aviationweather.gov"
    assert payload["degraded"] is False
    assert payload["stale"] is False
    assert payload["reason"] is None
    assert payload["station"] == "SBGR"
    assert payload["flight_category"] == "IFR"
    assert payload["altim_hpa"] == 1018.0
    validate(payload)


def test_primaria_derrubada_usa_fallback_e_degrada(server):
    base, routes = server
    routes["/metar"] = (503, {"error": "timeout"})
    routes["/open-meteo"] = (200, OPEN_METEO_OK)

    payload = build_state("SBGR", -23.4, -46.5, sources(base))

    assert payload["source"] == "open-meteo"
    assert payload["degraded"] is True
    assert payload["stale"] is False
    assert "primaria aviationweather.gov" in payload["reason"]
    assert payload["station"] is None
    assert payload["wind_kt"] == pytest.approx(7.2)
    validate(payload)


def test_ambas_derrubadas_marca_stale_ultimo_dado(server):
    base, routes = server
    routes["/metar"] = (200, METAR_OK)
    primeiro = build_state("SBGR", -23.4, -46.5, sources(base))
    assert primeiro["degraded"] is False

    routes["/metar"] = (500, {"error": "boom"})
    routes["/open-meteo"] = (500, {"error": "boom"})
    payload = build_state("SBGR", -23.4, -46.5, sources(base), last=primeiro)

    assert payload["degraded"] is True
    assert payload["stale"] is True
    assert payload["source"] == "aviationweather.gov"
    assert payload["temp_c"] == primeiro["temp_c"]
    assert "fallback open-meteo" in payload["reason"]
    validate(payload)


def test_ambas_derrubadas_sem_dado_anterior_e_ausente(server):
    base, routes = server
    routes["/metar"] = (500, {"error": "boom"})
    routes["/open-meteo"] = (500, {"error": "boom"})

    payload = build_state("SBGR", -23.4, -46.5, sources(base))

    assert payload["source"] == "none"
    assert payload["degraded"] is True
    assert payload["stale"] is True
    assert payload["temp_c"] is None
    validate(payload)
