"""weather-svc - entrypoint (M2.1)."""

from __future__ import annotations

import argparse
import logging
import sys
import time

try:  # executado como modulo: python -m weather_svc
    from .core import WeatherSources, build_state, dumps, envelope, publish
except ImportError:  # executado como script: python packages/weather-svc/weather_svc/__main__.py
    from core import WeatherSources, build_state, dumps, envelope, publish

LOG = logging.getLogger("weather-svc")
TOPIC = "weather.state"
SOURCE = "weather-svc"


def run_once(args: argparse.Namespace, last: dict | None) -> dict:
    sources = WeatherSources(
        primary_url=args.primary_url,
        fallback_url=args.fallback_url,
        timeout_s=args.timeout,
    )
    state = build_state(args.station, args.lat, args.lon, sources, last=last)
    return state


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="weather-svc read-only (METAR + Open-Meteo)")
    parser.add_argument("--station", default="SBGR", help="ICAO da estacao METAR (entrada, L-W5)")
    parser.add_argument("--lat", type=float, default=-23.4356)
    parser.add_argument("--lon", type=float, default=-46.4731)
    parser.add_argument("--interval", type=float, default=60.0)
    parser.add_argument("--timeout", type=float, default=6.0)
    parser.add_argument("--ingest", default="http://127.0.0.1:9003/publish")
    parser.add_argument("--primary-url", default=WeatherSources.primary_url)
    parser.add_argument("--fallback-url", default=WeatherSources.fallback_url)
    parser.add_argument("--once", action="store_true", help="um ciclo e encerra")
    parser.add_argument("--log-level", default="INFO")
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=getattr(logging, args.log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    seq = 0
    last: dict | None = None
    try:
        while True:
            state = run_once(args, last)
            if not state["stale"]:
                last = state
            env = envelope(TOPIC, SOURCE, seq, state)
            estado = "degradada" if state["degraded"] else "ok"
            if state["degraded"] and state["source"] == "none":
                estado = "ausente"
            LOG.info(
                "estado=%s source=%s stale=%s station=%s reason=%s",
                estado,
                state["source"],
                state["stale"],
                state["station"],
                state["reason"],
            )
            try:
                publish(args.ingest, env, timeout_s=args.timeout)
                seq += 1
            except Exception as exc:
                LOG.error("falha ao publicar na ingestao: %s", exc)
                if args.once:
                    return 1
            if args.once:
                print(dumps(state))
                return 0
            time.sleep(args.interval)
    except KeyboardInterrupt:
        LOG.info("weather-svc encerrado")
    return 0


if __name__ == "__main__":
    sys.exit(main())
