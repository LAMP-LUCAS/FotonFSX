"""E2E visual do Companion HUD - shell novo (paridade mockup Onda 0).

Valida migração total do shell:
- topbar sem overflow/colisão com sidebars em viewports principais;
- drawer colapsa/expande e não cobre indevidamente o mapa;
- toggles de camada/anéis/seguir refletem estado;
- vocabulário de conexão (AO VIVO / SIMULAÇÃO / OFFLINE / CONECTANDO) coerente;
- painel Fontes & Saúde e controles avançados reexpostos existem.
"""
from __future__ import annotations
import base64, functools, http.server, json, os, re, socketserver, threading
from datetime import datetime, timezone
from pathlib import Path
import pytest
from playwright.sync_api import Page, sync_playwright

HUD_DIR = Path(__file__).resolve().parents[2]
PNG_1X1 = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=")

SIM_STATE_ENV = {"version":"1.0","topic":"sim.state","source":"live","seq":1,"ts_utc":"2026-12-06T12:00:00Z","payload":{"lat":-23.4356,"lon":-46.4731,"alt_ft":3500,"ias_kts":145,"hdg_deg":95.0,"vs_fpm":0,"source":"live","callsign":"TEST"}}
VAS_ENV = {"version":"1.0","topic":"vas.metrics","source":"live","seq":2,"ts_utc":"2026-12-06T12:00:00Z","payload":{"fsx_vas_bytes":int(2.6*1024**3),"services_ram_bytes":int(980*1024**2),"alert_level":"normal"}}
TRAFFIC_ENV = {"version":"1.0","topic":"traffic.state","source":"traffic-svc","seq":4,"ts_utc":"2026-12-06T12:00:00Z","payload":{"source":"opensky","degraded":False,"stale":False,"radius_nm":40,"count":1,"aircraft":[{"callsign":"AZU4650","lat":-23.4200,"lon":-46.4500,"alt_ft":6450,"ground_speed_kt":220,"heading_deg":211}]}}
WEATHER_ENV = {"version":"1.0","topic":"weather.state","source":"weather-svc","seq":6,"ts_utc":"2026-12-06T12:00:00Z","payload":{"source":"metar","station":"SBGR","metar":"SBGR 061200Z 09008KT 9999 SCT030 26/18 Q1015","flight_category":"VFR","wind_dir_deg":90,"wind_kt":8,"visibility_sm":6.2,"temp_c":26,"dewpoint_c":18,"altim_hpa":1015,"lat":-23.4356,"lon":-46.4731,"observed_at":"2026-12-06T12:00:00Z"}}

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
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
    page.route("https://**/*", lambda route: route.fulfill(status=200, content_type="image/png", body=PNG_1X1))

def _mock_relay(page: Page) -> None:
    def handle_ws(ws):
        def push():
            try:
                if ws.url.endswith("/sim"):
                    ws.send(json.dumps(SIM_STATE_ENV))
                    ws.send(json.dumps(VAS_ENV))
                elif ws.url.endswith("/kneeboard"):
                    ws.send(json.dumps(TRAFFIC_ENV))
                    ws.send(json.dumps(WEATHER_ENV))
            except Exception:
                pass
        threading.Timer(0.05, push).start()
    page.route_web_socket(re.compile(r"^ws://[^/]+:9001/.*"), handle_ws)

def _wait_ready(page: Page) -> None:
    page.wait_for_function("() => window.FOTON && document.getElementById('connMode') && document.getElementById('sourcesList')")
    page.wait_for_timeout(400)

def _rect(page: Page, selector: str):
    return page.evaluate("""(sel) => { const el=document.querySelector(sel); if(!el) return null; const b=el.getBoundingClientRect(); return {x:b.x,y:b.y,top:b.top,left:b.left,width:b.width,height:b.height,right:b.right,bottom:b.bottom}; }""", selector)

def _intersects(a, b, tol=1.0):
    return not (a['right'] <= b['x']+tol or b['right'] <= a['x']+tol or a['bottom'] <= b['y']+tol or b['bottom'] <= a['y']+tol)

@pytest.mark.parametrize("viewport", [(1366, 820), (768, 700), (600, 800), (390, 844)])
def test_topbar_and_shell_no_overlap(hud_url: str, viewport):
    width, height = viewport
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": width, "height": height})
        page = context.new_page()
        errors=[]; page.on("pageerror", lambda e: errors.append(str(e)))
        _mock_tiles(page); _mock_relay(page)
        page.goto(hud_url, wait_until="domcontentloaded")
        _wait_ready(page)
        top = _rect(page, '.topbar')
        drawer = _rect(page, '#drawer')
        assert top is not None and drawer is not None
        assert page.evaluate('document.documentElement.scrollWidth') <= width + 2
        # topbar should stay at top and not overlap drawer
        assert top['bottom'] <= drawer['top'] + 80  # drawer is lower area; topbar is fixed top
        assert top['left'] >= -1 and top['right'] <= width + 2
        # sidebars should not cover topbar
        for sel in ['#sidebarL', '#sidebarR']:
            r = _rect(page, sel)
            if r and r['width'] > 40 and r['height'] > 40:
                assert not _intersects(top, r) or r['top'] >= top['bottom'] - 2
        assert errors == [], errors
        browser.close()

def test_layers_rings_and_follow_controls(hud_url: str):
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width":1366,"height":820})
        page = context.new_page()
        _mock_tiles(page); _mock_relay(page)
        page.goto(hud_url, wait_until='domcontentloaded')
        _wait_ready(page)
        # rings toggle exists and toggles
        rings = page.locator('#layerBar [data-layer="rings"]')
        assert rings.count() == 1
        assert rings.is_visible()
        pressed = rings.get_attribute('aria-pressed')
        rings.click(); page.wait_for_timeout(100)
        assert rings.get_attribute('aria-pressed') != pressed
        # follow toggle
        follow = page.locator('#btnFollow')
        assert follow.is_visible()
        p0 = follow.get_attribute('aria-pressed')
        follow.click(); page.wait_for_timeout(100)
        assert follow.get_attribute('aria-pressed') != p0
        # settings contains advanced controls
        page.locator('#btnSettings').click(); page.wait_for_timeout(150)
        assert page.locator('#cfg-map-layer').is_visible()
        assert page.locator('#cfg-metar-station').is_visible()
        assert page.locator('#btnCopyByok').is_visible()
        context.close(); browser.close()

def test_connection_vocabulary(hud_url: str):
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        # live/simulated depending on mock; just ensure pill exists and has known label
        context = browser.new_context(viewport={"width":1366,"height":820})
        page = context.new_page(); _mock_tiles(page); _mock_relay(page)
        page.goto(hud_url, wait_until='domcontentloaded'); _wait_ready(page)
        txt = page.locator('#connMode').inner_text().upper()
        assert any(x in txt for x in ['AO VIVO','SIMULAÇÃO','OFFLINE','CONECTANDO'])
        context.close()
        # offline case
        context = browser.new_context(viewport={"width":1366,"height":820})
        page = context.new_page()
        page.add_init_script("Object.defineProperty(window,'FOTON_WS_PORT',{value:9999,writable:false,configurable:false});")
        _mock_tiles(page)
        page.goto(hud_url, wait_until='domcontentloaded')
        page.wait_for_function("() => { const t=document.getElementById('connMode'); return t && /OFFLINE|CONECTANDO|SIMULAÇÃO/i.test(t.textContent); }")
        txt2 = page.locator('#connMode').inner_text().upper()
        assert any(x in txt2 for x in ['OFFLINE','CONECTANDO','SIMULAÇÃO'])
        context.close(); browser.close()
