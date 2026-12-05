"""weather-svc - estado meteorologico externo read-only (M2.1).

Primaria: METAR de aviationweather.gov (L-W5: a estacao chega como entrada; o
service NAO deriva aeroporto por lat/lon). Fallback: Open-Meteo por lat/lon.

Nenhuma escrita no FSX/sim: a unica saida e o envelope POSTado na ingestao do
relay (WS 9001 via ingest 9003).
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

import requests

USER_AGENT = "foton-weather-svc/1.0 (read-only; FATIA 1)"


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def unix_to_iso(value: Any) -> str:
    try:
        return datetime.fromtimestamp(float(value), tz=timezone.utc).isoformat().replace("+00:00", "Z")
    except (TypeError, ValueError, OSError):
        return utc_now_iso()


def _num(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _direction(value: Any) -> float | None:
    """Normaliza direcao para [0, 360). 'VRB' e calmaria viram None."""
    numero = _num(value)
    if numero is None:
        return None
    return numero % 360.0


@dataclass
class WeatherSources:
    primary_url: str = "https://aviationweather.gov/api/data/metar"
    fallback_url: str = "https://api.open-meteo.com/v1/forecast"
    timeout_s: float = 6.0


def fetch_metar(
    station: str,
    sources: WeatherSources,
    session: requests.Session | None = None,
) -> dict:
    """Le o METAR da fonte primaria. Levanta excecao em qualquer falha."""
    http = session or requests
    resposta = http.get(
        sources.primary_url,
        params={"ids": station, "format": "json"},
        timeout=sources.timeout_s,
        headers={"User-Agent": USER_AGENT},
    )
    resposta.raise_for_status()
    dados = resposta.json()
    if not isinstance(dados, list) or not dados:
        raise ValueError("aviationweather.gov respondeu sem METAR")

    metar = dados[0]
    if not metar.get("rawOb"):
        raise ValueError("aviationweather.gov respondeu sem rawOb")

    altim = _num(metar.get("altim"))
    return {
        "source": "aviationweather.gov",
        "observed_at": unix_to_iso(metar.get("obsTime")),
        "station": (metar.get("icaoId") or station)[:4].upper(),
        "metar": metar.get("rawOb"),
        "flight_category": metar.get("fltCat") if metar.get("fltCat") in {"VFR", "MVFR", "IFR", "LIFR"} else None,
        "wind_dir_deg": _direction(metar.get("wdir")),
        "wind_kt": _num(metar.get("wspd")),
        "visibility_sm": _num(metar.get("visib")),
        "temp_c": _num(metar.get("temp")),
        "dewpoint_c": _num(metar.get("dewp")),
        "altim_hpa": altim if altim is None or altim >= 850 else altim * 33.8639,
    }


def fetch_open_meteo(lat: float, lon: float, sources: WeatherSources, session: requests.Session | None = None) -> dict:
    """Le o fallback Open-Meteo. Levanta excecao em qualquer falha."""
    http = session or requests
    resposta = http.get(
        sources.fallback_url,
        params={
            "latitude": lat,
            "longitude": lon,
            "current": "temperature_2m,dew_point_2m,wind_speed_10m,wind_direction_10m,visibility",
            "wind_speed_unit": "kn",
            "timezone": "UTC",
        },
        timeout=sources.timeout_s,
        headers={"User-Agent": USER_AGENT},
    )
    resposta.raise_for_status()
    dados = resposta.json()
    current = dados.get("current") if isinstance(dados, dict) else None
    if not isinstance(current, dict):
        raise ValueError("open-meteo respondeu sem bloco 'current'")

    visibilidade_m = _num(current.get("visibility"))
    return {
        "source": "open-meteo",
        "observed_at": current.get("time") or utc_now_iso(),
        "station": None,
        "metar": None,
        "flight_category": None,
        "wind_dir_deg": _direction(current.get("wind_direction_10m")),
        "wind_kt": _num(current.get("wind_speed_10m")),
        "visibility_sm": None if visibilidade_m is None else round(visibilidade_m / 1609.344, 2),
        # surface_pressure NAO e altimetro: nao inventar altim_hpa no fallback.
        "temp_c": _num(current.get("temperature_2m")),
        "dewpoint_c": _num(current.get("dew_point_2m")),
        "altim_hpa": None,
    }


def empty_payload(now: str | None = None) -> dict:
    return {
        "source": "none",
        "observed_at": now or utc_now_iso(),
        "degraded": True,
        "reason": "nenhuma fonte respondeu e nao ha dado anterior",
        "stale": True,
        "station": None,
        "metar": None,
        "flight_category": None,
        "wind_dir_deg": None,
        "wind_kt": None,
        "visibility_sm": None,
        "temp_c": None,
        "dewpoint_c": None,
        "altim_hpa": None,
    }


def build_state(
    station: str,
    lat: float,
    lon: float,
    sources: WeatherSources,
    last: dict | None = None,
    session: requests.Session | None = None,
) -> dict:
    """Um ciclo de leitura: primaria -> fallback -> degradacao explicita."""
    erros: list[str] = []

    try:
        dados = fetch_metar(station, sources, session=session)
        payload = dict(dados)
        payload.update({"degraded": False, "reason": None, "stale": False})
        return payload
    except Exception as exc:  # fonte primaria indisponivel e degradacao registrada
        erros.append(f"primaria aviationweather.gov: {type(exc).__name__}: {exc}")

    try:
        dados = fetch_open_meteo(lat, lon, sources, session=session)
        payload = dict(dados)
        payload.update({"degraded": True, "reason": "; ".join(erros), "stale": False})
        return payload
    except Exception as exc:
        erros.append(f"fallback open-meteo: {type(exc).__name__}: {exc}")

    motivo = "; ".join(erros)[:500]
    if last is not None:
        payload = dict(last)
        payload.update({"degraded": True, "stale": True, "reason": motivo})
        return payload

    payload = empty_payload()
    payload["reason"] = motivo
    return payload


def envelope(topic: str, source: str, seq: int, payload: dict) -> dict:
    return {
        "version": "1.0",
        "topic": topic,
        "source": source,
        "seq": seq,
        "ts_utc": utc_now_iso(),
        "payload": payload,
    }


def publish(ingest_url: str, env: dict, timeout_s: float = 5.0) -> dict:
    """POST do envelope na ingestao do relay. Nenhuma outra saida e permitida."""
    resposta = requests.post(ingest_url, json=env, timeout=timeout_s)
    if resposta.status_code >= 300:
        raise RuntimeError(f"ingestao recusou envelope ({resposta.status_code}): {resposta.text[:300]}")
    return resposta.json()


def dumps(payload: dict) -> str:
    return json.dumps(payload, ensure_ascii=False, sort_keys=True)
