"""E2E visual do Companion HUD — F1 (Níveis 1 e 2).

Cobre o que a lane F1 prometeu sem tocar em comportamento funcional:

* topbar responsiva: sem overflow horizontal e sem sobreposição com o
  kneeboard em 1366x820, 768x700, 600x800 e 390x844;
* doca do mapa (controles + legenda) sem colidir com o kneeboard;
* corpo de todos os cartões do kneeboard — inclusive `MONITOR SDR` —
  inteiramente visível (sem corte pela barra inferior) em 768x700,
  600x800 e 390x844;
* legenda dos anéis de distância (NM) e do tráfego ADS-B visível somente
  quando as camadas estão ligadas (estado vem das classes `.active`);
* vocabulário de estados `LIVE | REPLAY | DESCONECTADO` coerente com
  `ok | degraded | absent` do kneeboard.

O teste de captura (`test_capture_three_states`) é opcional: só roda quando
`HUD_CAPTURE_DIR` aponta para um diretório (ex.: `captures/`). Ele gera os
PNGs dos três estados para o crítico visual cego.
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
from datetime import datetime, timezone
from pathlib import Path

import pytest
from playwright.sync_api import Page, sync_playwright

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

VAS_ENV = {
    "version": "1.0",
    "topic": "vas.metrics",
    "source": "live",
    "seq": 2,
    "ts_utc": "2026-12-06T12:00:00Z",
    "payload": {
        "fsx_vas_bytes": int(2.6 * 1024 * 1024 * 1024),
        "services_ram_bytes": int(980 * 1024 * 1024),
        "alert_level": "normal",
    },
}

BASEMAP_ENV = {
    "version": "1.0",
    "topic": "ortho.basemap",
    "source": "ws-relay",
    "seq": 3,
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
    "seq": 4,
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

SDR_ENV = {
    "version": "1.0",
    "topic": "sdr.monitor",
    "source": "sdr-svc",
    "seq": 5,
    "ts_utc": "2026-12-06T12:00:00Z",
    "payload": {
        "source": "sdr-local",
        "streams": [
            {
                "id": "sbgr-twr",
                "name": "SBGR Torre",
                "airport": "SBGR",
                "url": "https://example.invalid/sbgr-twr.mp3",
                "type": "audio/mpeg",
                "frequency_mhz": 118.4,
                "verified": True,
            }
        ],
    },
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def weather_env(degraded: bool = False) -> dict:
    payload = {
        "source": "open-meteo",
        "stations": [
            {
                "icao": "SBGR",
                "name": "Guarulhos",
                "lat": -23.4356,
                "lon": -46.4731,
                "raw": "SBGR 061200Z 09008KT 9999 SCT030 26/18 Q1015",
                "observed_at": _now_iso(),
                "wind": "09008KT",
                "temp_c": 26,
                "qnh": 1015,
            }
        ],
    }
    if degraded:
        payload["degraded"] = True
        payload["reason"] = "provedor de METAR respondeu com atraso"
    return {
        "version": "1.0",
        "topic": "weather.state",
        "source": "weather-svc",
        "seq": 6,
        "ts_utc": _now_iso(),
        "payload": payload,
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


def _mock_tiles(page: Page) -> None:
    page.route(
        "https://**/*",
        lambda route: route.fulfill(status=200, content_type="image/png", body=PNG_1X1),
    )


def _mock_relay(page: Page, weather_degraded: bool = False) -> None:
    def handle_ws(ws):
        def push():
            try:
                if ws.url.endswith("/sim"):
                    ws.send(json.dumps(SIM_STATE_ENV))
                    ws.send(json.dumps(VAS_ENV))
                elif ws.url.endswith("/kneeboard"):
                    ws.send(json.dumps(BASEMAP_ENV))
                    ws.send(json.dumps(TRAFFIC_ENV))
                    ws.send(json.dumps(weather_env(weather_degraded)))
                    ws.send(json.dumps(SDR_ENV))
            except Exception:
                pass

        threading.Timer(0.05, push).start()

    page.route_web_socket(re.compile(r"^ws://[^/]+:9001/.*"), handle_ws)


def _wait_ready(page: Page, require_telemetry: bool = True) -> None:
    expr = "() => window.HUD_MAP && document.querySelectorAll('.kb-card').length >= 4"
    if require_telemetry:
        expr = (
            "() => window.HUD_MAP && document.querySelectorAll('.kb-card').length >= 4"
            " && document.getElementById('tel-alt').textContent !== '--'"
        )
    page.wait_for_function(expr)
    page.wait_for_timeout(350)


def _rect(page: Page, selector: str) -> dict:
    return page.evaluate(
        """(sel) => {
            const el = document.querySelector(sel);
            if (!el) return null;
            const b = el.getBoundingClientRect();
            return { x: b.x, y: b.y, top: b.top, left: b.left, width: b.width, height: b.height,
                     right: b.right, bottom: b.bottom };
        }""",
        selector,
    )


def _intersects(a: dict, b: dict, tol: float = 1.0) -> bool:
    return not (
        a["right"] <= b["x"] + tol
        or b["right"] <= a["x"] + tol
        or a["bottom"] <= b["y"] + tol
        or b["bottom"] <= a["y"] + tol
    )


def _assert_no_overflow(page: Page, width: int, height: int) -> None:
    topbar = _rect(page, "#hud-topbar")
    kneeboard = _rect(page, "#kneeboard")
    map_box = _rect(page, "#map")
    dock = _rect(page, "#map-dock")

    assert map_box is not None and map_box["width"] >= width - 1 and map_box["height"] >= height - 1

    # Topbar não transborda a própria caixa nem a viewport.
    metrics = page.evaluate(
        """() => {
            const tb = document.getElementById('hud-topbar');
            const box = tb.getBoundingClientRect();
            const children = Array.from(tb.children).map(c => {
                const b = c.getBoundingClientRect();
                return { id: c.id, left: b.left, right: b.right, top: b.top, bottom: b.bottom };
            });
            return { scrollWidth: tb.scrollWidth, clientWidth: tb.clientWidth,
                     box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
                     children };
        }"""
    )
    assert metrics["scrollWidth"] <= metrics["clientWidth"] + 1, (
        f"topbar com overflow horizontal em {width}x{height}: "
        f"{metrics['scrollWidth']} > {metrics['clientWidth']}"
    )
    for child in metrics["children"]:
        assert child["left"] >= metrics["box"]["left"] - 1, child
        assert child["right"] <= metrics["box"]["right"] + 1, child
        assert child["top"] >= metrics["box"]["top"] - 1, child
        assert child["bottom"] <= metrics["box"]["bottom"] + 1, child

    assert topbar["right"] <= width + 1 and topbar["bottom"] <= height + 1
    assert kneeboard["top"] >= topbar["bottom"] - 1, (
        f"kneeboard invade a topbar em {width}x{height}: "
        f"kb.top={kneeboard['top']} topbar.bottom={topbar['bottom']}"
    )
    assert kneeboard["right"] <= width + 1 and kneeboard["bottom"] <= height + 1

    # A doca do mapa (controles + legenda) não cobre o kneeboard.
    assert not _intersects(dock, kneeboard), (
        f"doca do mapa sobrepõe o kneeboard em {width}x{height}: {dock} x {kneeboard}"
    )

    assert page.evaluate("document.documentElement.scrollWidth") <= width + 1


@pytest.mark.parametrize("viewport", [(1366, 820), (768, 700), (600, 800), (390, 844)])
def test_topbar_and_dock_never_overlap(hud_url: str, viewport: tuple[int, int]):
    width, height = viewport
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": width, "height": height})
        page = context.new_page()

        page_errors: list[str] = []
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        _mock_tiles(page)
        _mock_relay(page)

        page.goto(hud_url, wait_until="domcontentloaded")
        _wait_ready(page)

        _assert_no_overflow(page, width, height)

        assert page_errors == [], f"Erros de console em {width}x{height}: {page_errors}"
        browser.close()


NARROW_VIEWPORTS = [(768, 700), (600, 800), (390, 844)]

# Folga mínima entre a base do corpo do cartão e o limite inferior
# (viewport ou topo da doca de controles do mapa).
DOCK_CLEARANCE = 8.0


def _horizontal_overlap(a: dict, b: dict, tol: float = 1.0) -> bool:
    return not (a["right"] <= b["x"] + tol or b["right"] <= a["x"] + tol)


@pytest.mark.parametrize("viewport", NARROW_VIEWPORTS)
def test_narrow_viewports_show_every_card_body(hud_url: str, viewport: tuple[int, int]):
    """Regressão do corte do cartão MONITOR SDR em telas estreitas.

    Mede o `bounding_box()` de cada `.kb-card-body` e exige que a base
    esteja dentro do próprio kneeboard, dentro da viewport e — quando a
    doca do mapa cruza horizontalmente o kneeboard — acima da doca com
    folga. Também exige que o kneeboard não precise de rolagem interna.
    """
    width, height = viewport
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": width, "height": height})
        page = context.new_page()

        page_errors: list[str] = []
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        _mock_tiles(page)
        _mock_relay(page)

        page.goto(hud_url, wait_until="domcontentloaded")
        _wait_ready(page)
        # O registry de painéis refresca a 1 Hz; medir antes do primeiro tick
        # estável pode capturar corpos provisórios e gerar falha intermitente.
        page.wait_for_timeout(1200)
        _assert_no_overflow(page, width, height)

        kneeboard = _rect(page, "#kneeboard")
        dock = _rect(page, "#map-dock")
        assert kneeboard is not None and dock is not None

        scroll = page.evaluate(
            """() => {
                const kb = document.getElementById('kneeboard');
                return { scrollHeight: kb.scrollHeight, clientHeight: kb.clientHeight };
            }"""
        )
        assert scroll["scrollHeight"] <= scroll["clientHeight"] + 1, (
            f"kneeboard exige rolagem interna em {width}x{height}: "
            f"{scroll['scrollHeight']} > {scroll['clientHeight']}"
        )

        cards = page.locator("#kneeboard .kb-card")
        assert cards.count() >= 4, f"esperados >= 4 cartões em {width}x{height}"

        panels: set[str] = set()
        for index in range(cards.count()):
            card = cards.nth(index)
            panel = card.get_attribute("data-kb-panel") or f"card-{index}"
            panels.add(panel)

            body_box = card.locator(".kb-card-body").bounding_box()
            card_box = card.bounding_box()
            assert body_box is not None, f"{panel} sem bounding_box em {width}x{height}"
            assert card_box is not None, f"{panel} sem bounding_box em {width}x{height}"
            assert body_box["height"] > 0, f"{panel} com corpo de altura zero"

            body_top = body_box["y"]
            body_bottom = body_box["y"] + body_box["height"]
            card_bottom = card_box["y"] + card_box["height"]

            # Não pode ser recortado pelo próprio contêiner do kneeboard.
            assert body_top >= kneeboard["top"] - 0.5, (
                f"corpo de {panel} acima do kneeboard em {width}x{height}: "
                f"{body_top} < {kneeboard['top']}"
            )
            assert body_bottom <= kneeboard["bottom"] + 0.5, (
                f"corpo de {panel} cortado pelo kneeboard em {width}x{height}: "
                f"body.bottom={body_bottom} kb.bottom={kneeboard['bottom']}"
            )
            assert card_bottom <= kneeboard["bottom"] + 0.5, (
                f"cartão {panel} cortado pelo kneeboard em {width}x{height}: "
                f"card.bottom={card_bottom} kb.bottom={kneeboard['bottom']}"
            )

            # Dentro da viewport, com margem.
            assert body_bottom <= height - DOCK_CLEARANCE + 0.5, (
                f"corpo de {panel} fora da viewport em {width}x{height}: "
                f"body.bottom={body_bottom} limite={height - DOCK_CLEARANCE}"
            )

            # Quando a doca cruza o kneeboard na horizontal, a base do corpo
            # (e do cartão) precisa terminar acima dela.
            if _horizontal_overlap(kneeboard, dock):
                dock_limit = dock["top"] - DOCK_CLEARANCE
                assert body_bottom <= dock_limit + 0.5, (
                    f"corpo de {panel} coberto pela doca em {width}x{height}: "
                    f"body.bottom={body_bottom} dock.top={dock['top']}"
                )
                assert card_bottom <= dock_limit + 0.5, (
                    f"cartão {panel} coberto pela doca em {width}x{height}: "
                    f"card.bottom={card_bottom} dock.top={dock['top']}"
                )

        # O cartão que o crítico cego viu cortado precisa estar presente.
        assert "sdr" in panels, f"cartão MONITOR SDR ausente em {width}x{height}: {panels}"

        assert page_errors == [], f"Erros de console em {width}x{height}: {page_errors}"
        browser.close()


def test_legend_follows_rings_and_traffic_toggles(hud_url: str):
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1366, "height": 820})
        page = context.new_page()

        page_errors: list[str] = []
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        _mock_tiles(page)
        _mock_relay(page)

        page.goto(hud_url, wait_until="domcontentloaded")
        _wait_ready(page)

        legend = page.locator("#map-legend")
        rings_item = page.locator("#map-legend .map-legend-rings")
        traffic_item = page.locator("#map-legend .map-legend-traffic")

        # Ambos os botões nascem ativos -> legenda completa.
        assert legend.is_visible()
        assert rings_item.is_visible() and traffic_item.is_visible()
        assert "NM" in legend.inner_text() and "ADS-B" in legend.inner_text()

        # Anéis desligados: só o item de tráfego permanece.
        page.click("#btn-toggle-rings")
        page.wait_for_timeout(120)
        assert not rings_item.is_visible()
        assert traffic_item.is_visible()
        assert legend.is_visible()

        # Tráfego desligado também: legenda some por completo.
        page.click("#btn-toggle-traffic")
        page.wait_for_timeout(120)
        assert not legend.is_visible()

        # Só anéis de volta: legenda reaparece com um item.
        page.click("#btn-toggle-rings")
        page.wait_for_timeout(120)
        assert legend.is_visible()
        assert rings_item.is_visible() and not traffic_item.is_visible()

        # Restaura o estado inicial.
        page.click("#btn-toggle-traffic")
        page.wait_for_timeout(120)
        assert rings_item.is_visible() and traffic_item.is_visible()

        assert page_errors == [], f"Erros de console: {page_errors}"
        browser.close()


def test_status_badge_vocabulary(hud_url: str):
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        # LIVE: envelope com source live.
        context = browser.new_context(viewport={"width": 1366, "height": 820})
        page = context.new_page()
        _mock_tiles(page)
        _mock_relay(page)
        page.goto(hud_url, wait_until="domcontentloaded")
        _wait_ready(page)
        badge = page.locator("#status")
        assert "conectado" in (badge.get_attribute("class") or "")
        assert "LIVE" in badge.inner_text().upper()
        context.close()

        # REPLAY: envelope com source synthetic.
        replay_env = dict(SIM_STATE_ENV)
        replay_env["source"] = "synthetic"
        replay_env["payload"] = dict(SIM_STATE_ENV["payload"], source="synthetic")

        context = browser.new_context(viewport={"width": 1366, "height": 820})
        page = context.new_page()
        _mock_tiles(page)

        def handle_ws(ws):
            def push():
                try:
                    if ws.url.endswith("/sim"):
                        ws.send(json.dumps(replay_env))
                except Exception:
                    pass

            threading.Timer(0.05, push).start()

        page.route_web_socket(re.compile(r"^ws://[^/]+:9001/.*"), handle_ws)
        page.goto(hud_url, wait_until="domcontentloaded")
        page.wait_for_function("() => document.getElementById('status').textContent.includes('REPLAY')")
        badge = page.locator("#status")
        assert "replay" in (badge.get_attribute("class") or "")
        context.close()

        # DESCONECTADO: nenhum relay disponível. Torna FOTON_WS_PORT
        # não-gravável antes do endpoint.js carregar (ele define 9001), de
        # modo que o ws-client tente uma porta sem ouvinte (9999), seja
        # recusado imediatamente e fique DESCONECTADO independentemente de
        # haver uma sim-bridge em :9001.
        context = browser.new_context(viewport={"width": 1366, "height": 820})
        page = context.new_page()
        page.add_init_script(
            "Object.defineProperty(window, 'FOTON_WS_PORT', { value: 9999, writable: false, configurable: false });"
        )
        _mock_tiles(page)
        page.goto(hud_url, wait_until="domcontentloaded")
        page.wait_for_function(
            "() => document.getElementById('status').textContent.toUpperCase().includes('DESCONECTADO')"
        )
        badge = page.locator("#status")
        classes = badge.get_attribute("class") or ""
        assert "conectado" not in classes and "replay" not in classes
        context.close()

        browser.close()


def _capture_dir() -> Path | None:
    raw = os.environ.get("HUD_CAPTURE_DIR")
    return Path(raw).resolve() if raw else None


@pytest.mark.skipif(_capture_dir() is None, reason="defina HUD_CAPTURE_DIR para gerar capturas")
def test_capture_three_states(hud_url: str):
    out_dir = _capture_dir()
    assert out_dir is not None
    out_dir.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        def shoot(
            name: str,
            *,
            relay: bool,
            degraded: bool = False,
            ready: bool = True,
            offline: bool = False,
            viewport: tuple[int, int] = (1366, 820),
        ):
            width, height = viewport
            context = browser.new_context(viewport={"width": width, "height": height})
            page = context.new_page()
            if offline:
                # Isola a captura DESCONECTADO de uma sim-bridge real em :9001
                # (mesmo recurso de test_status_badge_vocabulary).
                page.add_init_script(
                    "Object.defineProperty(window, 'FOTON_WS_PORT', "
                    "{ value: 9999, writable: false, configurable: false });"
                )
            _mock_tiles(page)
            if relay:
                _mock_relay(page, weather_degraded=degraded)
            page.goto(hud_url, wait_until="domcontentloaded")
            if ready:
                _wait_ready(page)
            else:
                # Sem relay: espera o estado estável "DESCONECTADO" (pílula
                # vermelha) para a captura não pegar o "conectando" transitório.
                page.wait_for_function(
                    """() => document.querySelectorAll('.kb-card.is-absent').length >= 4
                        && document.querySelector('.kb-strip-feed.kb-feed-desconectado') !== null
                        && document.getElementById('status').textContent.toUpperCase().includes('DESCONECTADO')"""
                )
                page.wait_for_timeout(120)
            page.screenshot(path=str(out_dir / f"hud-{name}.png"))
            counts = page.evaluate(
                """() => ({
                    ok: document.querySelectorAll('.kb-card.is-ok').length,
                    degraded: document.querySelectorAll('.kb-card.is-degraded').length,
                    absent: document.querySelectorAll('.kb-card.is-absent').length,
                    status: document.getElementById('status').textContent.trim(),
                })"""
            )
            context.close()
            return counts

        ok_counts = shoot("ok", relay=True)
        assert ok_counts["absent"] == 0, ok_counts
        assert ok_counts["ok"] >= 3, ok_counts

        degraded_counts = shoot("degraded", relay=True, degraded=True)
        assert degraded_counts["degraded"] >= 1, degraded_counts
        assert degraded_counts["absent"] == 0, degraded_counts

        absent_counts = shoot("absent", relay=False, ready=False, offline=True)
        assert absent_counts["absent"] >= 4, absent_counts
        assert "DESCONECTADO" in absent_counts["status"].upper(), absent_counts

        # Capturas estreitas para o crítico cego: o mesmo estado saudável
        # em 768x700, 600x800 e 390x844 — inclui o MONITOR SDR inteiro.
        for width, height in NARROW_VIEWPORTS:
            narrow_counts = shoot(
                f"narrow-{width}x{height}",
                relay=True,
                viewport=(width, height),
            )
            assert narrow_counts["absent"] == 0, narrow_counts
            assert narrow_counts["ok"] >= 3, narrow_counts

        browser.close()
