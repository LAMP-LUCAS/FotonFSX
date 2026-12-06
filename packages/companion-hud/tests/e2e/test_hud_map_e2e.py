"""Testes de integração e E2E do Companion HUD + Kneeboard no Chromium.

Valida geometria real, controles do mapa (APP/TMA/ENR, +/-, Follow/Pan,
SAT/TOPO/OSM, Anéis, Tráfego), readout de cursor BRG/NM, integração com
basemap.js / traffic.js sem camadas duplicadas ou congeladas em zoom 13,
filtro do Kneeboard e inspeção drill-down de aeronaves.
"""
from __future__ import annotations

import base64
import functools
import http.server
import json
import re
import socketserver
import threading
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

HUD_DIR = Path(__file__).resolve().parents[2]

# PNG 1x1 transparente válido para mockar tiles externos sem depender de internet
PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
)

SIM_STATE_ENV = {
    "version": "1.0",
    "topic": "sim.state",
    "source": "live",
    "seq": 1,
    "ts_utc": "2026-12-05T21:00:00Z",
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
    "ts_utc": "2026-12-05T21:00:00Z",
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
    "ts_utc": "2026-12-05T21:00:00Z",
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


def test_hud_map_controls_layout_and_integration(hud_url: str):
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1366, "height": 820})
        page = context.new_page()

        page_errors: list[str] = []
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        # Mock de tiles externos para teste offline determinístico
        page.route(
            "https://**/*",
            lambda route: route.fulfill(status=200, content_type="image/png", body=PNG_1X1),
        )

        # Mock dos WebSockets /sim e /kneeboard na porta 9001
        def handle_ws(ws):
            def push():
                try:
                    if ws.url.endswith("/sim"):
                        ws.send(json.dumps(SIM_STATE_ENV))
                    elif ws.url.endswith("/kneeboard"):
                        ws.send(json.dumps(BASEMAP_ENV))
                        ws.send(json.dumps(TRAFFIC_ENV))
                except Exception:
                    pass

            threading.Timer(0.05, push).start()

        page.route_web_socket(re.compile(r"^ws://[^/]+:9001/.*"), handle_ws)

        page.goto(hud_url, wait_until="domcontentloaded")
        page.wait_for_function(
            "() => window.HUD_MAP && document.querySelectorAll('.kb-card').length >= 4 && document.getElementById('tel-alt').textContent !== '--'"
        )
        page.wait_for_timeout(300)

        # 1. Nenhum erro JS não tratado
        assert page_errors == [], f"Erros de console encontrados: {page_errors}"

        # 2. Geometria real: #map ocupa a tela toda e #kneeboard não sobrepõe a topbar
        map_box = page.locator("#map").bounding_box()
        topbar_box = page.locator("#hud-topbar").bounding_box()
        kb_box = page.locator("#kneeboard").bounding_box()
        assert map_box is not None and map_box["width"] >= 1300 and map_box["height"] >= 800
        assert topbar_box is not None and kb_box is not None
        assert kb_box["y"] >= topbar_box["y"] + topbar_box["height"] - 1

        # 3. Sem SVG duplicado congelado de traffic.js
        assert page.locator(".kb-traffic-overlay").count() == 0

        # 4. Presets de Zoom + botões +/- funcionam de fato e atualizam tiles ESRI
        page.click("#btn-zoom-app")
        assert page.evaluate("window.HUD_MAP.getZoom()") == 14
        page.click("#btn-zoom-tma")
        assert page.evaluate("window.HUD_MAP.getZoom()") == 11
        page.click("#btn-zoom-enr")
        assert page.evaluate("window.HUD_MAP.getZoom()") == 8
        page.click("#btn-zoom-in")
        assert page.evaluate("window.HUD_MAP.getZoom()") == 9
        page.click("#btn-zoom-out")
        assert page.evaluate("window.HUD_MAP.getZoom()") == 8

        # Verifica que o basemap ESRI usa o zoom atual (8/), não zoom 13 fixo
        esri_srcs = page.evaluate(
            "Array.from(document.querySelectorAll('.kb-esri-layer img'))"
            ".filter(i => i.style.display !== 'none').map(i => i.src)"
        )
        assert any("/tile/8/" in s for s in esri_srcs), f"ESRI não acompanhou zoom 8: {esri_srcs[:3]}"

        # 5. Troca de camadas SAT -> TOPO -> OSM desativa ESRI e ativa tileLayer correspondente
        page.click("#btn-layer-topo")
        assert page.evaluate("window.HUD_MAP.getLayer()") == "topo"
        assert page.evaluate("document.querySelector('.kb-esri-layer').style.display") == "none"
        topo_srcs = page.evaluate(
            "Array.from(document.querySelectorAll('.hud-tile-layer img'))"
            ".filter(i => i.style.display !== 'none').map(i => i.src)"
        )
        assert any("opentopomap.org/8/" in s for s in topo_srcs)

        page.click("#btn-layer-osm")
        assert page.evaluate("window.HUD_MAP.getLayer()") == "osm"
        osm_srcs = page.evaluate(
            "Array.from(document.querySelectorAll('.hud-tile-layer img'))"
            ".filter(i => i.style.display !== 'none').map(i => i.src)"
        )
        assert any("openstreetmap.org/8/" in s for s in osm_srcs)

        page.click("#btn-layer-sat")
        assert page.evaluate("document.querySelector('.kb-esri-layer').style.display") == "block"

        # 6. Pan com o mouse move o centro e desativa Follow; clicar Follow recentraliza
        page.click("#btn-zoom-tma")
        before_center = page.evaluate("window.HUD_MAP.getCenter()")
        page.mouse.move(650, 420)
        page.mouse.down()
        page.mouse.move(780, 500, steps=5)
        page.mouse.up()
        after_center = page.evaluate("window.HUD_MAP.getCenter()")
        assert page.evaluate("window.HUD_MAP.getFollow()") is False
        assert abs(after_center["lat"] - before_center["lat"]) > 0.001
        assert abs(after_center["lon"] - before_center["lon"]) > 0.001

        page.click("#btn-follow")
        assert page.evaluate("window.HUD_MAP.getFollow()") is True
        recentered = page.evaluate("window.HUD_MAP.getCenter()")
        assert abs(recentered["lat"] - (-23.4356)) < 1e-4

        # 7. Readout de cursor mostra BRG e NM relativos à aeronave
        page.mouse.move(500, 300)
        readout = page.locator("#map-nav-readout").inner_text()
        assert "BRG" in readout and "NM" in readout

        # 8. Anéis de distância ligam/desligam via botão
        assert page.evaluate("document.querySelectorAll('#map svg circle').length") >= 1
        page.click("#btn-toggle-rings")
        assert page.evaluate("window.HUD_MAP.getShowRings()") is False
        assert page.evaluate("document.querySelectorAll('#map svg circle').length") == 0
        page.click("#btn-toggle-rings")

        # 9. Tráfego plotado no mapa + Filtro no Kneeboard + Inspetor Drill-Down
        assert page.locator("#map svg text:has-text('AZU4650')").count() == 1
        assert page.locator("#map svg text:has-text('TAM3562')").count() == 1

        page.fill(".kb-tr-filter", "AZU")
        page.wait_for_function("() => document.querySelectorAll('.kb-tr-clickable').length === 1")
        assert page.locator("#map svg text:has-text('AZU4650')").count() == 1
        assert page.locator("#map svg text:has-text('TAM3562')").count() == 0

        # Clica na aeronave filtrada no Kneeboard -> abre o inspetor Nível 3
        page.locator(".kb-tr-clickable:has-text('AZU4650')").click()
        assert page.locator("#traffic-inspector").is_visible()
        insp_text = page.locator("#traffic-inspector").inner_text()
        assert "AZU4650" in insp_text and "6450 ft" in insp_text and "BRG" in insp_text

        # Fecha o inspetor
        page.click("#ti-close-btn")
        assert not page.locator("#traffic-inspector").is_visible()

        # Toggle Tráfego oculta marcadores
        page.click("#btn-toggle-traffic")
        assert page.locator("#map svg text:has-text('AZU4650')").count() == 0

        assert page_errors == [], f"Erros de console após interações: {page_errors}"
        browser.close()
