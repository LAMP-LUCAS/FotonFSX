"""traffic-svc - estado de trafego externo read-only (M2.2).

Primaria: OpenSky Network. Fallback: receptor ADS-B local dump1090-compativel
(`http://127.0.0.1:8080/json`, L-W4). O service nao escreve em nenhum sistema:
a unica saida e o envelope POSTado na ingestao do relay (WS 9001 via 9003).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

import requests

USER_AGENT = "foton-traffic-svc/1.0 (read-only; FATIA 1)"
M_TO_FT = 3.280839895
MS_TO_KT = 1.943844492


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def unix_to_iso(value: Any) -> str | None:
    try:
        return datetime.fromtimestamp(float(value), tz=timezone.utc).isoformat().replace("+00:00", "Z")
    except (TypeError, ValueError, OSError):
        return None


def _num(value: Any) -> float | None:
    if value is None or isinstance(value, bool) or isinstance(value, str):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _direction(value: Any) -> float | None:
    numero = _num(value)
    return None if numero is None else round(numero % 360.0, 1)


@dataclass
class TrafficSources:
    opensky_url: str = "https://opensky-network.org/api/states/all"
    dump1090_url: str = "http://127.0.0.1:8080/json"
    timeout_s: float = 6.0


def bbox_from(lat: float, lon: float, radius_nm: float) -> dict:
    dlat = radius_nm / 60.0
    cosseno = max(math.cos(math.radians(lat)), 0.05)
    dlon = radius_nm / (60.0 * cosseno)
    return {
        "lat_min": max(-90.0, round(lat - dlat, 6)),
        "lat_max": min(90.0, round(lat + dlat, 6)),
        "lon_min": max(-180.0, round(lon - dlon, 6)),
        "lon_max": min(180.0, round(lon + dlon, 6)),
    }


def _aircraft_age(now_ts: float, reference: Any) -> float | None:
    numero = _num(reference)
    if numero is None:
        return None
    return max(0.0, round(now_ts - numero, 1))


def fetch_opensky(bbox: dict, sources: TrafficSources, session: requests.Session | None = None) -> dict:
    """Le o OpenSky para a bbox. Levanta excecao em qualquer falha."""
    http = session or requests
    resposta = http.get(
        sources.opensky_url,
        params={
            "lamin": bbox["lat_min"],
            "lomin": bbox["lon_min"],
            "lamax": bbox["lat_max"],
            "lomax": bbox["lon_max"],
        },
        timeout=sources.timeout_s,
        headers={"User-Agent": USER_AGENT},
    )
    resposta.raise_for_status()
    dados = resposta.json()
    if not isinstance(dados, dict):
        raise ValueError("opensky respondeu formato inesperado")

    estados = dados.get("states") or []
    now_ts = datetime.now(timezone.utc).timestamp()
    aeronaves: list[dict] = []
    observado_em: str | None = None

    for estado in estados:
        if not isinstance(estado, list) or len(estado) < 11:
            continue
        lat, lon = _num(estado[6]), _num(estado[5])
        if lat is None or lon is None:
            continue
        alt_m = _num(estado[7])
        velocidade_ms = _num(estado[9])
        age = _aircraft_age(now_ts, estado[3] if estado[3] is not None else estado[4])
        momento = unix_to_iso(estado[3] if estado[3] is not None else estado[4])
        if momento and (observado_em is None or momento > observado_em):
            observado_em = momento
        callsign = (estado[1] or "").strip() if isinstance(estado[1], str) else None
        aeronaves.append(
            {
                "icao24": str(estado[0]).lower(),
                "callsign": callsign or None,
                "lat": round(lat, 6),
                "lon": round(lon, 6),
                "alt_ft": None if alt_m is None else round(alt_m * M_TO_FT, 0),
                "ground_speed_kt": None if velocidade_ms is None else round(velocidade_ms * MS_TO_KT, 1),
                "heading_deg": _direction(estado[10]),
                "on_ground": bool(estado[8]),
                "age_s": age,
            }
        )

    return {
        "source": "opensky",
        "observed_at": observado_em or utc_now_iso(),
        "aircraft": aeronaves[:500],
        "count": len(aeronaves[:500]),
    }


def fetch_dump1090(sources: TrafficSources, session: requests.Session | None = None) -> dict:
    """Le o receptor local dump1090-compativel. Levanta excecao em qualquer falha."""
    http = session or requests
    resposta = http.get(
        sources.dump1090_url,
        timeout=sources.timeout_s,
        headers={"User-Agent": USER_AGENT},
    )
    resposta.raise_for_status()
    dados = resposta.json()
    if not isinstance(dados, dict):
        raise ValueError("dump1090 respondeu formato inesperado")

    aeronaves: list[dict] = []
    observado_em: str | None = None
    for bruto in dados.get("aircraft") or []:
        if not isinstance(bruto, dict):
            continue
        lat, lon = _num(bruto.get("lat")), _num(bruto.get("lon"))
        if lat is None or lon is None:
            continue
        hex_id = str(bruto.get("hex") or "").lower()
        if not hex_id:
            continue
        alt_baro = bruto.get("alt_baro")
        no_solo = alt_baro == "ground"
        alt_ft = 0.0 if no_solo else _num(alt_baro)
        callsign = (bruto.get("flight") or "").strip() if isinstance(bruto.get("flight"), str) else None
        age = _num(bruto.get("seen_pos"))
        momento = unix_to_iso(dados.get("now"))
        if momento and (observado_em is None or momento > observado_em):
            observado_em = momento
        aeronaves.append(
            {
                "icao24": hex_id,
                "callsign": callsign or None,
                "lat": round(lat, 6),
                "lon": round(lon, 6),
                "alt_ft": alt_ft,
                "ground_speed_kt": _num(bruto.get("gs")),
                "heading_deg": _direction(bruto.get("track")),
                "on_ground": bool(bruto.get("ground") or no_solo),
                "age_s": None if age is None else round(max(0.0, age), 1),
            }
        )

    return {
        "source": "dump1090",
        "observed_at": observado_em or utc_now_iso(),
        "aircraft": aeronaves[:500],
        "count": len(aeronaves[:500]),
    }


def _friendly_reason(erros: list[str]) -> str:
    """Converte erros técnicos de fonte em mensagem amigável para o HUD.

    Os detalhes técnicos (código HTTP, URL, rastreio de pilha) continuam
    no log do serviço (via __main__.py). O `reason` publicado no contrato
    deve ser compreensível por um operador, não um stack trace.
    """
    if not erros:
        return "sem fonte de tráfego disponível"

    texto = "; ".join(erros).lower()
    if "opensky" in texto and "dump1090" in texto:
        return "provedores de tráfego indisponíveis (OpenSky e receptor ADS-B local)"
    if "opensky" in texto:
        if "429" in texto:
            return "provedor de tráfego sem resposta (limite de requisições excedido)"
        return "provedor de tráfego sem resposta"
    if "dump1090" in texto:
        if "404" in texto or "connection" in texto or "refused" in texto:
            return "receptor ADS-B local não encontrado (dump1090 não está rodando)"
        return "receptor ADS-B local indisponível"
    return "sem fonte de tráfego disponível"


def empty_payload(bbox: dict, radius_nm: float) -> dict:
    return {
        "source": "none",
        "observed_at": utc_now_iso(),
        "degraded": True,
        "reason": "nenhuma fonte respondeu e nao ha dado anterior",
        "stale": True,
        "bbox": bbox,
        "range_nm": radius_nm,
        "count": 0,
        "aircraft": [],
    }


def build_state(
    lat: float,
    lon: float,
    radius_nm: float,
    sources: TrafficSources,
    last: dict | None = None,
    session: requests.Session | None = None,
) -> dict:
    """Um ciclo: OpenSky -> dump1090 -> degradacao explicita (stale)."""
    bbox = bbox_from(lat, lon, radius_nm)
    erros: list[str] = []

    try:
        dados = fetch_opensky(bbox, sources, session=session)
        payload = dict(dados)
        payload.update(
            {
                "bbox": bbox,
                "range_nm": radius_nm,
                "degraded": False,
                "reason": None,
                "stale": False,
            }
        )
        return payload
    except Exception as exc:
        erros.append(f"primaria opensky: {type(exc).__name__}: {exc}")

    try:
        dados = fetch_dump1090(sources, session=session)
        payload = dict(dados)
        payload.update(
            {
                "bbox": bbox,
                "range_nm": radius_nm,
                "degraded": True,
                "reason": _friendly_reason(erros),
                "stale": False,
            }
        )
        return payload
    except Exception as exc:
        erros.append(f"fallback dump1090: {type(exc).__name__}: {exc}")

    motivo = "; ".join(erros)[:500]
    if last is not None:
        payload = dict(last)
        payload.update(
            {
                "bbox": bbox,
                "range_nm": radius_nm,
                "degraded": True,
                "stale": True,
                "reason": _friendly_reason(erros),
            }
        )
        return payload

    payload = empty_payload(bbox, radius_nm)
    payload["reason"] = _friendly_reason(erros)
    return payload
