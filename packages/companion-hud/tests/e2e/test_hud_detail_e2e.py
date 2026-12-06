"""E2E do painel de detalhes unificado (N3) do Companion HUD.

Cobre abertura por cartão (METAR), abertura por marcador no mapa (aeronave),
abertura do SDR, foco visível, aria-expanded/aria-controls, Escape com retorno
de foco ao gatilho e ausência de deslocamento da topbar/mapa/kneeboard.

Mocks de WebSocket (/sim e /kneeboard) e tiles externos: sem rede real.
"""
from __future__ import annotations

import base64
import functools
import http.server
import json
import re
import socketserver
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

HUD_DIR = Path(__file__).resolve().parents[2]

PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
)

SIM_STATE_ENV = {
    "version": "1.0",
    "topic": "sim.state",
    "source": "live",
    "seq": 1,
    "ts_utc": "2026-12-06T12:00:00Z",
    "payload": {
        "lat": -23.4356,
        "lon": -46.4731,
        "alt_ft": 3500,
        "ias_kts": 145,
        "hdg_deg": 95.0,
        "source": "live",
    },
}

BASEMAP_ENV = {
    "version": "1.0",
    "topic": "ortho.basemap",
    "source": "ws-relay",
    "seq": 2,
    "ts_utc": "2026-12-06T12:00:00Z",
    "payload": {
        "name": "ESRI World Imagery",
        "source": "esri-world-imagery",
        "url_template": "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        "tile_size": 256,
        "attribution": "Esri",
    },
}

TRAFFIC_ENV = {
    "version": "1.0",
    "topic": "traffic.state",
    "source": "traffic-svc",
    "seq": 3,
    "ts_utc": "2026-12-06T12:00:00Z",
    "payload": {
        "source": "opensky",
        "degraded": False,
        "stale": False,
        "radius_nm": 40,
        "count": 2,
        "aircraft": [
            {
                "callsign": "AZU4650",
                "lat": -23.4200,
                "lon": -46.4500,
                "alt_ft": 6450,
                "gs_kts": 220,
                "hdg_deg": 211,
            },
            {
                "callsign": "TAM3562",
                "lat": -23.4500,
                "lon": -46.4900,
                "alt_ft": 13750,
                "gs_kts": 310,
                "hdg_deg": 351,
            },
        ],
    },
}

NOW_ISO = datetime.now(timezone.utc).isoformat()

WEATHER_ENV = {
    "version": "1.0",
    "topic": "weather.state",
    "source": "weather-svc",
    "seq": 4,
    "ts_utc": NOW_ISO,
    "payload": {
        "source": "aviationweather",
        "stations": [
            {
                "icao": "SBGR",
                "name": "Guarulhos",
                "lat": -23.4356,
                "lon": -46.4731,
                "raw": "SBGR 061200Z 09008KT 9999 SCT030 24/18 Q1015",
                "observed_at": NOW_ISO,
                "temp_c": 24,
                "dewpoint_c": 18,
                "wind": "09008KT",
                "qnh": 1015,
                "flight_category": "VFR",
            }
        ],
    },
}

SDR_ENV = {
    "version": "1.0",
    "topic": "sdr.monitor",
    "source": "sdr-svc",
    "seq": 5,
    "ts_utc": NOW_ISO,
    "payload": {
        "source": "sdr-svc",
        "streams": [
            {
                "id": "sbgr-twr",
                "name": "SBGR Tower",
                "airport": "SBGR",
                "frequency_khz": 118100,
                "url": "https://example.test/sbgr-tower.mp3",
                "type": "mp3",
                "verified": True,
            }
        ],
    },
}


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):  # noqa: A002
        pass


@pytest.fixture(scope="module")
def hud_url():
    handler = functools.partial(QuietHandler, directory=str(HUD_DIR))
    with socketserver.TCPServer(("127.0.0.1", 0), handler) as httpd:
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        yield f"http://127.0.0.1:{port}/index.html"
        httpd.shutdown()


def test_hud_detail_keyboard_and_escape(hud_url: str):
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1366, "height": 820})
        page = context.new_page()

        page_errors: list[str] = []
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        page.route(
            "https://**/*",
            lambda route: route.fulfill(status=200, content_type="image/png", body=PNG_1X1),
        )

        def handle_ws(ws):
            def push_sim():
                try:
                    for _ in range(8):
                        ws.send(json.dumps(SIM_STATE_ENV))
                        time.sleep(0.1)
                except Exception:
                    pass

            def push_feed():
                try:
                    time.sleep(0.05)
                    for envelope in (BASEMAP_ENV, WEATHER_ENV, TRAFFIC_ENV, SDR_ENV):
                        ws.send(json.dumps(envelope))
                except Exception:
                    pass

            if ws.url.endswith("/sim"):
                threading.Thread(target=push_sim, daemon=True).start()
            elif ws.url.endswith("/kneeboard"):
                threading.Thread(target=push_feed, daemon=True).start()

        page.route_web_socket(re.compile(r"^ws://[^/]+:9001/.*"), handle_ws)

        page.goto(hud_url, wait_until="domcontentloaded")
        page.wait_for_function(
            "() => window.HUD_DETAIL && window.HUD_DETAIL.contract === 'view-render/v1' && "
            "document.getElementById('detail-drawer') && "
            "document.querySelectorAll('.kb-card').length >= 4 && "
            "document.querySelector('[data-detail-panel=\"weather\"]')"
        )
        page.wait_for_timeout(300)

        # 0. Estado inicial: drawer fechado e 12 ações declarativas intactas.
        assert page.evaluate("document.getElementById('detail-drawer').hidden") is True
        assert page.evaluate("document.querySelectorAll('[data-action-bound=\"1\"]').length") == 12

        topbar_before = page.locator("#hud-topbar").bounding_box()
        map_before = page.locator("#map").bounding_box()
        kb_before = page.locator("#kneeboard").bounding_box()
        assert topbar_before and map_before and kb_before

        weather_trigger = page.locator('[data-detail-panel="weather"]')
        assert weather_trigger.get_attribute("aria-expanded") == "false"
        assert weather_trigger.get_attribute("aria-controls") == "detail-drawer"

        # 1. Abre o METAR pelo gatilho de teclado do cartão.
        weather_trigger.click()
        page.wait_for_function("() => !document.getElementById('detail-drawer').hidden")

        drawer = page.locator("#detail-drawer")
        assert drawer.is_visible()
        assert weather_trigger.get_attribute("aria-expanded") == "true"
        assert page.evaluate("document.getElementById('detail-drawer').getAttribute('data-status')") == "ok"

        weather_text = drawer.inner_text()
        assert "SBGR" in weather_text
        assert "SBGR 061200Z" in weather_text
        assert "09008KT" in weather_text
        assert "VFR" in weather_text

        # 2. Foco entra no drawer e a topbar/mapa/kneeboard não se deslocam.
        assert page.evaluate(
            "document.getElementById('detail-drawer').contains(document.activeElement)"
        ) is True
        topbar_after = page.locator("#hud-topbar").bounding_box()
        map_after = page.locator("#map").bounding_box()
        kb_after = page.locator("#kneeboard").bounding_box()
        assert topbar_after == topbar_before
        assert map_after == map_before
        assert kb_after == kb_before
        drawer_box = drawer.bounding_box()
        assert drawer_box is not None
        assert drawer_box["y"] >= topbar_before["y"] + topbar_before["height"] - 1

        # 3. Escape fecha e devolve o foco ao gatilho.
        page.keyboard.press("Escape")
        page.wait_for_function("() => document.getElementById('detail-drawer').hidden")
        assert weather_trigger.get_attribute("aria-expanded") == "false"
        assert page.evaluate(
            "document.activeElement === document.querySelector('[data-detail-panel=\"weather\"]')"
        ) is True

        # 3b. Ativação por teclado: Enter no gatilho reabre o detalhe.
        page.keyboard.press("Enter")
        page.wait_for_function("() => !document.getElementById('detail-drawer').hidden")
        assert weather_trigger.get_attribute("aria-expanded") == "true"
        page.keyboard.press("Escape")
        page.wait_for_function("() => document.getElementById('detail-drawer').hidden")

        # 4. Aeronave no mapa: clique no marcador abre o detalhe do tráfego.
        page.locator("#map svg text:has-text('AZU4650')").click()
        page.wait_for_function("() => !document.getElementById('detail-drawer').hidden")
        traffic_text = drawer.inner_text()
        assert "AZU4650" in traffic_text
        assert "6450 ft" in traffic_text
        assert "BRG / NM" in traffic_text
        assert "211" in traffic_text

        page.keyboard.press("Escape")
        page.wait_for_function("() => document.getElementById('detail-drawer').hidden")

        # O inspetor legado do mapa também abre no clique do marcador; fecha
        # pelo próprio botão para não competir com o drawer no restante do teste.
        if page.locator("#traffic-inspector").is_visible():
            page.click("#ti-close-btn")

        # 5. SDR: catálogo acionável, sem inventar controles de reprodução.
        sdr_trigger = page.locator('[data-detail-panel="sdr"]')
        sdr_trigger.click()
        page.wait_for_function("() => !document.getElementById('detail-drawer').hidden")
        sdr_text = drawer.inner_text()
        assert "SBGR Tower" in sdr_text
        assert "118.100 MHz" in sdr_text
        assert "example.test/sbgr-tower.mp3" in sdr_text
        assert drawer.locator("audio").count() == 0
        assert drawer.locator("button").count() == 1  # apenas o botão Fechar

        page.keyboard.press("Escape")
        page.wait_for_function("() => document.getElementById('detail-drawer').hidden")
        assert sdr_trigger.get_attribute("aria-expanded") == "false"
        assert page.evaluate(
            "document.activeElement === document.querySelector('[data-detail-panel=\"sdr\"]')"
        ) is True

        # 6. Nenhum erro de página e as 12 ações seguem ligadas.
        assert page.evaluate("document.querySelectorAll('[data-action-bound=\"1\"]').length") == 12
        assert page_errors == [], f"Erros de página encontrados: {page_errors}"
        browser.close()
