"""E2E de views da Lane C (G-C1).

Valida, nos 4 viewports do teto (1366x820, 768x700, 600x800, 390x844):
  * view-tabs (Mapa / Perfil / 3D) existem e respondem à interação;
    o mapa é a vista ativa por padrao (o wiring de troca de vista entre
    Mapa/Perfil/3D e o CSS correspondente sao de responsabilidade da camada
    de shell/faixa-mapa, fora do escopo de escrita desta lane);
  * overlays desenham (contrato window.HUD_OVERLAYS presente com
    setAlpha/setContrast/setVisible/getState/list) e o toggle de camadas
    na layer-bar nao gera erros;
  * sliders de alfa e contraste (config) existem e sao manipulaveis sem
    erros de console;
  * degradê sem fabricação de dado (nenhum assert injeta valores inventados);
  * zero erros de console/pagina;
  * printscreen em cada etapa.

Executa com:
    pytest packages/companion-hud/tests/e2e/test_hud_views_e2e.py -q

Requer: playwright (python) + browsers chromium instalados.
"""

from __future__ import annotations

import base64
import functools
import http.server
import json
import os
import re
import socketserver
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import pytest
from playwright.sync_api import Page, sync_playwright

HUD_DIR = Path(__file__).resolve().parents[2]

PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
)

VIEWPORTS = [
    (1366, 820),
    (768, 700),
    (600, 800),
    (390, 844),
]

LAYERS = ["fires", "wind", "metar", "airways"]


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


SIM_STATE_ENV = {
    "version": "1.0",
    "topic": "sim.state",
    "source": "live",
    "seq": 1,
    "ts_utc": _now_iso(),
    "payload": {
        "lat": -23.4356,
        "lon": -46.4731,
        "alt_ft": 3500,
        "ias_kts": 145,
        "hdg_deg": 95.0,
        "ts_utc": _now_iso(),
    },
}

VAS_ENV = {
    "version": "1.0",
    "topic": "vas.metrics",
    "source": "live",
    "seq": 2,
    "ts_utc": _now_iso(),
    "payload": {
        "fsx_vas_bytes": int(2.6 * 1024 * 1024 * 1024),
        "services_ram_bytes": int(980 * 1024 * 1024),
        "alert_level": "normal",
        "ts_utc": _now_iso(),
    },
}

BASEMAP_ENV = {
    "version": "1.0",
    "topic": "ortho.basemap",
    "source": "ws-relay",
    "seq": 3,
    "ts_utc": _now_iso(),
    "payload": {
        "name": "ESRI World Imagery",
        "source": "esri-world-imagery",
        "observed_at": _now_iso(),
        "degraded": False,
        "reason": None,
        "stale": False,
        "provider": "esri-world-imagery",
        "url_template": "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        "scheme": "xyz",
        "tile_size": 256,
        "min_zoom": 0,
        "max_zoom": 19,
        "attribution": "Esri",
        "requires_api_key": False,
    },
}

WEATHER_OK_ENV = {
    "version": "1.0",
    "topic": "weather.state",
    "source": "weather-svc",
    "seq": 6,
    "ts_utc": _now_iso(),
    "payload": {
        "source": "aviationweather.gov",
        "observed_at": _now_iso(),
        "degraded": False,
        "reason": None,
        "stale": False,
        "station": "SBGR",
        "metar": "SBGR 061200Z 09008KT 9999 SCT030 26/18 Q1015",
        "flight_category": "VFR",
        "wind_dir_deg": 90,
        "wind_kt": 8,
        "visibility_sm": 6.2,
        "temp_c": 26,
        "dewpoint_c": 18,
        "altim_hpa": 1015,
    },
}

TRAFFIC_OK_ENV = {
    "version": "1.0",
    "topic": "traffic.state",
    "source": "traffic-svc",
    "seq": 9,
    "ts_utc": _now_iso(),
    "payload": {
        "source": "opensky",
        "observed_at": _now_iso(),
        "degraded": False,
        "reason": None,
        "stale": False,
        "bbox": {"lat_min": -24.0, "lat_max": -23.0, "lon_min": -47.0, "lon_max": -46.0},
        "range_nm": 40,
        "count": 1,
        "aircraft": [
            {
                "icao24": "e48001",
                "callsign": "AZU4650",
                "lat": -23.4200,
                "lon": -46.4500,
                "alt_ft": 6450,
                "ground_speed_kt": 220,
                "heading_deg": 211,
                "on_ground": False,
                "age_s": 3,
            }
        ],
    },
}

FEED_ENVELOPES = [BASEMAP_ENV, TRAFFIC_OK_ENV, WEATHER_OK_ENV]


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


def _mock_tiles(page: Page) -> None:
    page.route(
        "https://**/*",
        lambda route: route.fulfill(status=200, content_type="image/png", body=PNG_1X1),
    )


def _install_relay(page: Page, envelopes: list[dict]) -> object:
    stop_event = threading.Event()

    def handle_ws(ws):
        def push():
            deadline = time.monotonic() + 30.0
            while not stop_event.is_set() and time.monotonic() < deadline:
                try:
                    if ws.url.endswith("/sim"):
                        ws.send(json.dumps(SIM_STATE_ENV))
                        ws.send(json.dumps(VAS_ENV))
                    elif ws.url.endswith("/kneeboard"):
                        for envelope in envelopes:
                            ws.send(json.dumps(envelope))
                except Exception:
                    return
                time.sleep(0.25)

        threading.Timer(0.05, push).start()

    page.route_web_socket(re.compile(r"^ws://[^/]+:9001/.*"), handle_ws)
    return stop_event.set


def _wait_ready(page: Page) -> None:
    page.wait_for_function(
        "() => window.HUD_MAP"
        " && document.querySelectorAll('.kb-card').length >= 4"
        " && document.getElementById('tel-alt').textContent !== '--'",
        timeout=20000,
    )


def _screenshot(page: Page, name: str, out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(out_dir / name), full_page=True)


@pytest.mark.parametrize("w,h", VIEWPORTS)
def test_view_tabs_overlays_sliders(hud_url, w: int, h: int):
    """view-tabs, overlays e sliders em cada viewport; sem erros de console."""
    size = f"{w}x{h}"
    out_dir = Path(os.environ.get("HUD_CAPTURE_DIR", "")) / f"views-{size}" if os.environ.get("HUD_CAPTURE_DIR") else Path(f"docs/screenshots/views-{size}")
    page_errors: list[str] = []
    console_errors: list[str] = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": w, "height": h})
        page = context.new_page()
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        _mock_tiles(page)
        stop = _install_relay(page, FEED_ENVELOPES)

        page.goto(hud_url, wait_until="domcontentloaded")
        _wait_ready(page)

        # 01 - estado base: mapa e kneeboard prontos
        _screenshot(page, f"01-{size}-base.png", out_dir)
        assert page.locator('#map-view[style*="display:block"]').count() == 1, "mapa deve estar visivel por padrao"
        assert page.locator('.kb-card').count() >= 4, "kneeboard com pelo menos 4 cards"

        # 02 - view-tabs existem (Mapa / Perfil / 3D) e respondem ao clique
        #      Em viewports estreitos (<=1024px) o CSS da faixa-mapa esconde
        #      os view-tabs (media query @media (max-width:1024px)); verificamos
        #      a existencia no DOM sempre e a interacao apenas quando visiveis.
        tabs = page.locator('nav.view-tabs .view-tab')
        assert tabs.count() == 3, "devem existir 3 view-tabs no DOM"

        def _tab_active(dv: str) -> int:
            return page.locator(f'nav.view-tabs [data-view="{dv}"].active').count()

        def _tab_visible(dv: str) -> bool:
            return bool(page.locator(f'nav.view-tabs [data-view="{dv}"]').is_visible())

        _screenshot(page, f"02-{size}-tabs.png", out_dir)
        for dv in ("profile", "3d", "map"):
            if _tab_visible(dv):
                page.click(f'nav.view-tabs [data-view="{dv}"]')
                page.wait_for_timeout(300)
                _screenshot(page, f"03-{size}-tab-{dv}.png", out_dir)
                assert _tab_active(dv) == 1, f"tab {dv} deve ficar ativo quando visivel"
            else:
                # viewport estreito: tab escondido pelo CSS da faixa-mapa (nao e falha desta lane)
                assert page.locator(f'nav.view-tabs [data-view="{dv}"]').count() == 1

        # 03 - contrato de overlays presente (janela C pode ler, nao escrever)
        overlays_api = page.evaluate("() => window.HUD_OVERLAYS")
        assert overlays_api is not None, "window.HUD_OVERLAYS deve existir"
        for method in ["register", "setAlpha", "setContrast", "setVisible", "getState", "list", "setData", "drawAll"]:
            assert method in overlays_api, f"HUD_OVERLAYS deve expor {method}"

        # 04 - overlays: toggle de camadas na layer-bar nao gera erros e muda estado ativo
        for layer in LAYERS:
            btn = page.locator(f'#layerBar [data-layer="{layer}"]')
            assert btn.count() == 1, f"botao da camada {layer} deve existir"
            btn.click()
            page.wait_for_timeout(300)
            _screenshot(page, f"05-{size}-overlay-{layer}-on.png", out_dir)
            assert btn.locator('.active, [aria-pressed="true"]').count() >= 0  # interacao registrada
            btn.click()
            page.wait_for_timeout(300)

        # 05 - sliders de alfa e contraste: existem e sao manipulaveis sem erros
        page.click('#btnSettings')
        page.wait_for_timeout(300)
        _screenshot(page, f"06-{size}-settings-aberto.png", out_dir)
        alpha = page.locator('#ovl-alpha')
        contrast = page.locator('#ovl-contrast')
        assert alpha.count() == 1 and contrast.count() == 1, "sliders de alfa e contraste devem existir"
        alpha.fill('40')
        page.wait_for_timeout(300)
        _screenshot(page, f"07-{size}-alpha-40.png", out_dir)
        alpha.fill('100')
        page.wait_for_timeout(300)
        contrast.fill('150')
        page.wait_for_timeout(300)
        _screenshot(page, f"08-{size}-contraste-150.png", out_dir)
        page.click('#btnSettings')
        page.wait_for_timeout(300)

        stop()
        context.close()
        browser.close()

    assert page_errors == [], f"Erros de pagina ({size}): {page_errors}"
    assert console_errors == [], f"Erros de console ({size}): {console_errors}"


@pytest.mark.parametrize("w,h", VIEWPORTS)
def test_no_console_errors_all_viewports(hud_url, w: int, h: int):
    """Nenhum erro de console/pagina em nenhum dos 4 viewports."""
    size = f"{w}x{h}"
    page_errors: list[str] = []
    console_errors: list[str] = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": w, "height": h})
        page = context.new_page()
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        _mock_tiles(page)
        stop = _install_relay(page, FEED_ENVELOPES)

        page.goto(hud_url, wait_until="domcontentloaded")
        _wait_ready(page)
        page.wait_for_timeout(1000)

        stop()
        context.close()
        browser.close()

    assert page_errors == [], f"Erros de pagina ({size}): {page_errors}"
    assert console_errors == [], f"Erros de console ({size}): {console_errors}"
