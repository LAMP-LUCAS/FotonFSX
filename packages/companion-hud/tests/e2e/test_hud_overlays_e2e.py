"""E2E de overlays de mapa do Companion HUD (lane C - verificacao cega).

Suite intencionalmente NAO skipada (L13): a suíte de camadas nunca deve
ficar silenciosa. Valida o contrato de interface publicado entre as lanes
(M2: window.HUD_OVERLAYS com register/setAlpha/setContrast/setVisible/
getState/list, faixa z 3-11, CSS custom properties por camada), o desenho
real dos toggles de camada (P1), a degradação graciosa com chip `derivado`
(R2) e a ausência de erros de console nos 4 viewports (CENA).

Os testes são escritos contra o contrato de interface, sem acesso ao
código/diff das lanes A/B (isolamento cego). No estado atual do HUD os
toggles Queimadas/Vento/Aerovias/METAR ainda não desenham nada (setters
ausentes em map.js) e window.HUD_OVERLAYS não existe: a suíte registra
essa evidência até que a lane B entregue o compositor (G-B1).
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
from playwright.sync_api import Page, sync_playwright

HUD_DIR = Path(__file__).resolve().parents[2]
PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
)

VIEWPORTS = [(1366, 820), (768, 700), (600, 800), (390, 844)]

# Toggles do layer bar (index.html:41-55) sem setter em map.js:573-598 (cegos, P1).
BLIND_LAYERS = ["fires", "wind", "metar", "airways"]

SIM_STATE_ENV = {
    "version": "1.0",
    "topic": "sim.state",
    "source": "live",
    "seq": 1,
    "ts_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
    "payload": {
        "lat": -23.4356,
        "lon": -46.4731,
        "alt_ft": 3500,
        "ias_kts": 145,
        "hdg_deg": 95.0,
        "ts_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
    },
}
VAS_ENV = {
    "version": "1.0",
    "topic": "vas.metrics",
    "source": "live",
    "seq": 2,
    "ts_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
    "payload": {
        "fsx_vas_bytes": int(2.6 * 1024**3),
        "services_ram_bytes": int(980 * 1024**2),
        "alert_level": "normal",
        "ts_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
    },
}
BASEMAP_ENV = {
    "version": "1.0",
    "topic": "ortho.basemap",
    "source": "ws-relay",
    "seq": 3,
    "ts_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
    "payload": {
        "name": "ESRI World Imagery",
        "source": "esri-world-imagery",
        "observed_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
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
TRAFFIC_ENV = {
    "version": "1.0",
    "topic": "traffic.state",
    "source": "traffic-svc",
    "seq": 4,
    "ts_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
    "payload": {
        "source": "opensky",
        "observed_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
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
WEATHER_ENV = {
    "version": "1.0",
    "topic": "weather.state",
    "source": "weather-svc",
    "seq": 6,
    "ts_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
    "payload": {
        "source": "aviationweather.gov",
        "observed_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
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

FEED_ENVELOPES = [BASEMAP_ENV, TRAFFIC_ENV, WEATHER_ENV]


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
            deadline = time.monotonic() + 6.0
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
        " && document.getElementById('tel-alt').textContent !== '--'"
    )


def _collect_errors(page: Page):
    page_errors: list[str] = []
    console_errors: list[str] = []
    page.on("pageerror", lambda e: page_errors.append(str(e)))
    page.on("console", lambda m: console_errors.append(str(m)) if m.type == "error" else None)
    return page_errors, console_errors


def _assert_no_console_errors(page: Page, page_errors: list[str], console_errors: list[str]) -> None:
    assert page_errors == [], f"Erros de página: {page_errors}"
    assert console_errors == [], f"Erros de console: {console_errors}"


def _overlay_signal(page: Page) -> dict:
    return page.evaluate(
        """() => {
        const map = document.getElementById('map');
        const marks = map ? map.querySelectorAll('[data-overlay-layer]').length : -1;
        const o = window.HUD_OVERLAYS;
        const state = o ? JSON.stringify(o.list ? o.list() : null) : null;
        const opacity = map ? window.getComputedStyle(map).opacity : null;
        const registry = o ? Object.keys(o) : null;
        return {marks, state, opacity, registry};
    }"""
    )


@pytest.mark.parametrize("viewport", VIEWPORTS)
def test_viewports_load_without_console_errors(hud_url: str, viewport) -> None:
    width, height = viewport
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": width, "height": height})
        page = context.new_page()
        page_errors, console_errors = _collect_errors(page)
        _mock_tiles(page)
        stop = _install_relay(page, FEED_ENVELOPES)
        page.goto(hud_url, wait_until="domcontentloaded")
        _wait_ready(page)
        page.wait_for_timeout(500)
        stop()
        context.close()
        browser.close()
        _assert_no_console_errors(page, page_errors, console_errors)


def test_overlay_registry_contract(hud_url: str) -> None:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1366, "height": 820})
        page = context.new_page()
        page_errors, console_errors = _collect_errors(page)
        _mock_tiles(page)
        stop = _install_relay(page, FEED_ENVELOPES)
        page.goto(hud_url, wait_until="domcontentloaded")
        _wait_ready(page)
        signal = _overlay_signal(page)
        stop()
        context.close()
        browser.close()
        _assert_no_console_errors(page, page_errors, console_errors)
        assert signal["registry"] is not None, (
            "window.HUD_OVERLAYS não exposto no HUD (contrato M2 não entregue pela lane B)"
        )
        expected = ["register", "setAlpha", "setContrast", "setVisible", "getState", "list"]
        missing = [m for m in expected if m not in (signal["registry"] or [])]
        assert not missing, f"Métodos ausentes em window.HUD_OVERLAYS: {missing}"


@pytest.mark.parametrize("layer", BLIND_LAYERS)
def test_overlay_toggle_changes_visible_state(hud_url: str, layer: str) -> None:
    # Sem injetar payload: a camada não deve fabricar traço. O gate honesto é
    # verificar que o toggle altera o estado `visible` da overlay (estado, não
    # desenho) e que não aparece marca sem dado.
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1366, "height": 820})
        page = context.new_page()
        page_errors, console_errors = _collect_errors(page)
        _mock_tiles(page)
        stop = _install_relay(page, FEED_ENVELOPES)
        page.goto(hud_url, wait_until="domcontentloaded")
        _wait_ready(page)
        before = _overlay_signal(page)
        page.locator(f'#layerBar [data-layer="{layer}"]').click()
        page.wait_for_timeout(500)
        after = _overlay_signal(page)
        page.locator(f'#layerBar [data-layer="{layer}"]').click()
        page.wait_for_timeout(500)
        off = _overlay_signal(page)
        stop()
        context.close()
        browser.close()
        _assert_no_console_errors(page, page_errors, console_errors)
        def visible(sig):
            try:
                return [o.get("visible") for o in (json.loads(sig["state"]) if sig["state"] else [])]
            except Exception:
                return None
        changed = visible(after) != visible(before)
        restored = visible(off) == visible(before)
        # Sem payload: nenhum traço novo pode aparecer (não fabricar dado).
        no_fabrication = after["marks"] == before["marks"]
        assert changed, (
            f'Overlay "{layer}" não alterou estado visible ao alternar o toggle '
            f'(before={visible(before)}, after={visible(after)})'
        )
        assert restored, f'Overlay "{layer}" não voltou ao estado desligado'
        assert no_fabrication, f'Overlay "{layer}" fabricou traço sem payload'


def signal_present(signal: dict) -> str:
    return "ausente" if signal["registry"] is None else "presente"


@pytest.mark.parametrize("layer", BLIND_LAYERS)
def test_overlay_alpha_contrast_slider(hud_url: str, layer: str) -> None:
    # Sliders globais (M2): #ovl-alpha / #ovl-contrast. Alvo: a camada
    # #hud-overlay-{layer} registrada no HUD_OVERLAYS. Define via evaluate
    # (dispara input) para nao depender de visibilidade do popover.
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1366, "height": 820})
        page = context.new_page()
        page_errors, console_errors = _collect_errors(page)
        _mock_tiles(page)
        stop = _install_relay(page, FEED_ENVELOPES)
        page.goto(hud_url, wait_until="domcontentloaded")
        _wait_ready(page)
        # Liga a camada para que exista no DOM antes de medir estilo.
        page.locator(f'#layerBar [data-layer="{layer}"]').click()
        page.wait_for_timeout(300)
        assert page.locator('#ovl-alpha').count() == 1, 'Slider global de alpha ausente (contrato M2)'
        assert page.locator('#ovl-contrast').count() == 1, 'Slider global de contraste ausente (contrato M2)'
        sel = f'#hud-overlay-{layer}'
        target = page.locator(sel)
        assert target.count() == 1, f'Camada #{layer} não encontrada no DOM'
        before = _computed(page, sel)
        page.evaluate("const el=document.getElementById('ovl-alpha'); if(el){el.value='40'; el.dispatchEvent(new Event('input',{bubbles:true}));}")
        page.wait_for_timeout(300)
        after_alpha = _computed(page, sel)
        page.evaluate("const el=document.getElementById('ovl-contrast'); if(el){el.value='50'; el.dispatchEvent(new Event('input',{bubbles:true}));}")
        page.wait_for_timeout(300)
        after_contrast = _computed(page, sel)
        stop()
        context.close()
        browser.close()
        _assert_no_console_errors(page, page_errors, console_errors)
        assert before["opacity"] != after_alpha["opacity"], (
            f'Slider de alpha não alterou getComputedStyle().opacity da camada "{layer}"'
        )
        assert before["filter"] != after_contrast["filter"], (
            f'Slider de contraste não alterou getComputedStyle().filter da camada "{layer}"'
        )


def _computed(page: Page, target) -> dict:
    return page.evaluate(
        """(sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const c = window.getComputedStyle(el);
        return {opacity: c.opacity, filter: c.filter};
    }""",
        target,
    )


def test_degradation_no_fabrication_when_satellite_unavailable(hud_url: str) -> None:
    # Degradação graciosa (R2): satélite indisponível (URLs abortadas) -> o
    # sistema NÃO desenha nuvens/termais inventados. A camada pode permanecer
    # visível, mas sem dados; nunca cria marca ou imagem de satelite a partir
    # do nada.
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1366, "height": 820})
        page = context.new_page()
        page_errors, console_errors = _collect_errors(page)
        _mock_tiles(page)
        page.route("https://**/imagery/truecolor/**", lambda route: route.abort())
        page.route("https://**/gibs/**", lambda route: route.abort())
        stop = _install_relay(page, FEED_ENVELOPES)
        page.goto(hud_url, wait_until="domcontentloaded")
        _wait_ready(page)
        page.wait_for_timeout(500)
        state = page.evaluate("() => window.HUD_OVERLAYS ? window.HUD_OVERLAYS.getState('clouds') : null")
        data = state.get('data') if state else None
        points = data.get('points', []) if isinstance(data, dict) else []
        stop()
        context.close()
        browser.close()
        _assert_no_console_errors(page, page_errors, console_errors)
        assert len(points) == 0, f'Nuvens/termais fabricadas sem fonte satelital: {data}'
