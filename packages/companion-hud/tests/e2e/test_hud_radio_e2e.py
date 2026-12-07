"""E2E do Rádio ativo (M1.1 / lane o1) do Companion HUD.

Cobre os quatro estados visuais do painel — ON, IDLE, DEG e STBY — com o
relay e os tiles mockados (sem rede real):

* ON   — T0 chatter tocando, proveniência SIM, controles de transporte vivos;
* IDLE — T0 saudável porém parado, proveniência SIM, cartão sem degradar;
* DEG  — T2 sdr-local indisponível: fallback automático para T0 + sim-comms
         em menos de 5 s, com banner e razão nomeada;
* STBY — relay conectado mas sem `radio.adapter.v1`: nenhum dado é inventado,
         proveniência OFFLINE e cartão compacto.

Também verifica o contrato read-only: tune/play/pause/mute constroem comandos
locais e **não** enviam nada ao simulador (nenhum frame `kind:"command"` sai
da página).

O teste de captura é opcional: com `HUD_CAPTURE_DIR` definido ele grava PNGs
do cartão e do HUD em nomes embaralhados (crítico visual cego) e um manifesto
`radio-capture-map.json` fora da pasta de imagens do crítico.
"""

from __future__ import annotations

import base64
import functools
import http.server
import json
import os
import random
import re
import secrets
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

RADIO_CARD = '[data-kb-panel="radio"]'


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

TRAFFIC_ENV = {
    "version": "1.0",
    "topic": "traffic.state",
    "source": "traffic-svc",
    "seq": 4,
    "ts_utc": _now_iso(),
    "payload": {
        "source": "opensky",
        "observed_at": _now_iso(),
        "degraded": False,
        "reason": None,
        "stale": False,
        "bbox": {"lat_min": -24.0, "lat_max": -23.0, "lon_min": -47.0, "lon_max": -46.0},
        "range_nm": 40,
        "count": 2,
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
            },
            {
                "icao24": "e48002",
                "callsign": "TAM3562",
                "lat": -23.4500,
                "lon": -46.4900,
                "alt_ft": 13750,
                "ground_speed_kt": 310,
                "heading_deg": 351,
                "on_ground": False,
                "age_s": 5,
            },
        ],
    },
}

SDR_ENV = {
    "version": "1.0",
    "topic": "sdr.monitor",
    "source": "sdr-svc",
    "seq": 5,
    "ts_utc": _now_iso(),
    "payload": {
        "source": "liveatc",
        "observed_at": _now_iso(),
        "degraded": False,
        "reason": None,
        "stale": False,
        "count": 1,
        "streams": [
            {
                "id": "sbgr-twr",
                "provider": "liveatc",
                "label": "SBGR Torre",
                "url": "https://example.invalid/sbgr-twr.mp3",
                "format": "mp3",
                "frequency_khz": 118100,
                "airport": "SBGR",
                "verified": True,
                "notes": None,
            }
        ],
    },
}

WEATHER_ENV = {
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

FEED_ENVELOPES = [BASEMAP_ENV, TRAFFIC_ENV, SDR_ENV, WEATHER_ENV]


def radio_env(
    adapter_type: str = "chatter",
    *,
    status: str = "playing",
    health: str = "healthy",
    ok: bool = True,
    mode: str = "sim-comms",
    freq_mhz: float | None = None,
    detail: str | None = None,
    topic: str = "radio.state",
    seq: int = 20,
) -> dict:
    payload = {
        "kind": "response",
        "adapter_type": adapter_type,
        "mode": mode,
        "ts_utc": _now_iso(),
        "ok": ok,
        "status": status,
        "health": health,
    }
    if freq_mhz is not None:
        payload["freq_mhz"] = freq_mhz
    if detail is not None:
        payload["detail"] = detail
    return {
        "version": "1.0",
        "topic": topic,
        "source": "radio-svc",
        "seq": seq,
        "ts_utc": _now_iso(),
        "payload": payload,
    }


SCENARIOS = {
    "ON": [radio_env("chatter", status="playing", freq_mhz=118.4)],
    "IDLE": [radio_env("chatter", status="idle", freq_mhz=118.4)],
    "DEG": [
        radio_env("chatter", status="playing", freq_mhz=118.4),
        radio_env(
            "sdr-local",
            status="error",
            health="unavailable",
            ok=False,
            detail="dongle SDR removido",
            seq=21,
        ),
    ],
    "STBY": [],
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


def _install_relay(page: Page, radio_envelopes: list[dict], sent_frames: list[str] | None = None):
    """Mock de `/sim` e `/kneeboard`.

    O path `/kneeboard` entrega todos os tópicos; feed e tap de rádio filtram
    o que lhes interessa. Os envelopes de rádio são reenviados por alguns
    segundos para sobreviver ao atraso de 200 ms da primeira conexão do tap.
    Devolve uma função `stop()` para encerrar os envios antes de fechar a página.
    """
    stop_event = threading.Event()

    def handle_ws(ws):
        if sent_frames is not None:
            ws.on("framesent", lambda payload: sent_frames.append(str(payload)))

        def push():
            deadline = time.monotonic() + 6.0
            while not stop_event.is_set() and time.monotonic() < deadline:
                try:
                    if ws.url.endswith("/sim"):
                        ws.send(json.dumps(SIM_STATE_ENV))
                        ws.send(json.dumps(VAS_ENV))
                    elif ws.url.endswith("/kneeboard"):
                        for envelope in FEED_ENVELOPES + radio_envelopes:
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
    page.wait_for_selector(f'{RADIO_CARD}[data-radio-visual]', timeout=10_000)


def _wait_radio(page: Page, visual: str, timeout: float = 8_000) -> None:
    page.wait_for_function(
        """(visual) => {
            const card = document.querySelector('[data-kb-panel="radio"]');
            return !!card && card.getAttribute('data-radio-visual') === visual;
        }""",
        arg=visual,
        timeout=timeout,
    )


def _chip(page: Page, selector: str) -> str:
    return page.locator(selector).inner_text().strip()


def _assert_no_console_errors(page: Page, page_errors: list[str], console_errors: list[str]) -> None:
    assert page_errors == [], f"Erros de página: {page_errors}"
    assert console_errors == [], f"Erros de console: {console_errors}"


@pytest.mark.parametrize("state", ["ON", "IDLE", "DEG", "STBY"])
def test_radio_visual_states(hud_url: str, state: str):
    sent_frames: list[str] = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1366, "height": 820})
        page = context.new_page()
        page_errors: list[str] = []
        console_errors: list[str] = []
        missing_resources: list[str] = []
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page.on(
            "console",
            lambda msg: (
                console_errors.append(msg.text)
                if msg.type == "error" and "Failed to load resource" not in msg.text
                else None
            ),
        )
        page.on(
            "response",
            lambda res: missing_resources.append(res.url) if res.status == 404 else None,
        )
        _mock_tiles(page)
        stop = _install_relay(page, SCENARIOS[state], sent_frames)
        page.goto(hud_url, wait_until="domcontentloaded")
        _wait_ready(page)

        if state == "DEG":
            page.select_option('[data-radio-control="tier"]', "2")
            started = time.monotonic()
            _wait_radio(page, "DEG")
            elapsed = time.monotonic() - started
            assert elapsed < 5.0, f"fallback levou {elapsed:.2f}s (contrato < 5s)"
            assert page.locator(".kb-radio-fallback").is_visible()
            fallback_text = page.locator(".kb-radio-fallback").inner_text()
            assert "sdr-local" in fallback_text
            assert "T0" in fallback_text or "chatter" in fallback_text
            assert "sim-comms" in fallback_text
            assert page.locator('[data-radio-control="tier"]').input_value() == "2"
            assert "fallback" in _chip(page, ".kb-radio-tier-active").lower()
        else:
            _wait_radio(page, state)

        # Provedor de estado e controles exigidos pela lane.
        assert page.locator('[data-radio-control="tune"]').count() == 1
        assert page.locator('[data-radio-control="play"]').count() == 1
        assert page.locator('[data-radio-control="pause"]').count() == 1
        assert page.locator('[data-radio-control="mute"]').count() == 1
        assert page.locator('[data-radio-control="tier"]').count() == 1
        assert page.locator('[data-radio-control="mode"]').count() == 1
        assert page.locator(".kb-radio-status[role='status']").count() >= 1

        prov = _chip(page, ".kb-radio-prov")
        visual = _chip(page, ".kb-radio-visual")
        assert visual == state
        if state == "STBY":
            assert prov == "OFFLINE"
            assert page.locator(f'{RADIO_CARD}[data-radio-compact="1"]').count() == 1
            assert page.locator('[data-radio-control="play"]').is_disabled()
        else:
            assert prov == "SIM"
            assert page.locator(f'{RADIO_CARD}[data-radio-compact="0"]').count() == 1

        if state == "ON":
            assert page.locator('[data-radio-control="pause"]').is_enabled()
            assert page.locator('[data-radio-control="mute"]').is_enabled()
            assert page.locator('[data-radio-control="play"]').is_disabled()
        if state == "IDLE":
            assert page.locator('[data-radio-control="play"]').is_enabled()
            assert page.locator('[data-radio-control="pause"]').is_disabled()

        # Read-only: tune só registra intenção local.
        if state in {"ON", "IDLE"}:
            page.fill('[data-radio-control="freq"]', "118.400")
            page.click('[data-radio-control="tune"]')
            page.wait_for_function(
                """() => (document.querySelector('.kb-radio-note') || {}).textContent
                    && document.querySelector('.kb-radio-note').textContent.includes('comando local')"""
            )
            note = page.locator(".kb-radio-note").inner_text()
            assert "118.400" in note
            assert "não enviado" in note
            assert page.locator('[data-radio-control="mute"]').count() == 1

        page.wait_for_timeout(300)
        _assert_no_console_errors(page, page_errors, console_errors)
        unexpected_404 = [
            url
            for url in missing_resources
            if not (url.endswith("/js/endpoint.runtime.js") or url.endswith("/favicon.ico"))
        ]
        assert unexpected_404 == [], f"recursos 404 inesperados: {unexpected_404}"
        assert not [f for f in sent_frames if '"kind":"command"' in f or '"action"' in f], (
            "HUD read-only não pode enviar comandos ao simulador"
        )

        stop()
        context.close()
        browser.close()


def _capture_dir() -> Path | None:
    raw = os.environ.get("HUD_CAPTURE_DIR")
    return Path(raw).resolve() if raw else None


@pytest.mark.skipif(_capture_dir() is None, reason="defina HUD_CAPTURE_DIR para gerar capturas")
def test_capture_radio_states(hud_url: str):
    """Gera 4 capturas embaralhadas (ON/IDLE/DEG/STBY) para o crítico cego."""
    out_dir = _capture_dir()
    assert out_dir is not None
    out_dir.mkdir(parents=True, exist_ok=True)

    tokens = {state: secrets.token_hex(4) for state in SCENARIOS}
    order = list(SCENARIOS)
    random.Random(20261206).shuffle(order)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        for state in order:
            context = browser.new_context(viewport={"width": 1366, "height": 820})
            page = context.new_page()
            _mock_tiles(page)
            stop = _install_relay(page, SCENARIOS[state])
            page.goto(hud_url, wait_until="domcontentloaded")
            _wait_ready(page)
            if state == "DEG":
                page.select_option('[data-radio-control="tier"]', "2")
                _wait_radio(page, "DEG")
            else:
                _wait_radio(page, state)
            page.wait_for_timeout(300)

            token = tokens[state]
            page.locator(RADIO_CARD).screenshot(path=str(out_dir / f"radio-{token}-card.png"))
            page.screenshot(path=str(out_dir / f"radio-{token}-hud.png"))
            stop()
            context.close()
        browser.close()

    manifest = {
        "note": "não abrir antes de julgar as imagens (crítico cego)",
        "map": {tokens[state]: state for state in SCENARIOS},
    }
    (out_dir / "radio-capture-map.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
