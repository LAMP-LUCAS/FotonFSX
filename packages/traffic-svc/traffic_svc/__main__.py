"""traffic-svc - entrypoint (M2.2)."""

from __future__ import annotations

import argparse
import json
import logging
import sys
import time

try:  # executado como modulo: python -m traffic_svc
    from .core import TrafficSources, build_state
except ImportError:  # executado como script: python packages/traffic-svc/traffic_svc/__main__.py
    from core import TrafficSources, build_state

LOG = logging.getLogger("traffic-svc")
TOPIC = "traffic.state"
SOURCE = "traffic-svc"


def envelope(seq: int, payload: dict) -> dict:
    from datetime import datetime, timezone

    return {
        "version": "1.0",
        "topic": TOPIC,
        "source": SOURCE,
        "seq": seq,
        "ts_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "payload": payload,
    }


def publish(ingest_url: str, env: dict, timeout_s: float = 5.0) -> dict:
    import requests

    resposta = requests.post(ingest_url, json=env, timeout=timeout_s)
    if resposta.status_code >= 300:
        raise RuntimeError(f"ingestao recusou envelope ({resposta.status_code}): {resposta.text[:300]}")
    return resposta.json()


def fetch_sim_position(ws_url: str, timeout_s: float = 3.0) -> tuple[float, float] | None:
    """Read-only: observa a posição própria no relay para centralizar o tráfego."""
    try:
        import asyncio
        import websockets

        async def _read():
            async with websockets.connect(ws_url, open_timeout=timeout_s) as ws:
                deadline = asyncio.get_event_loop().time() + timeout_s
                while asyncio.get_event_loop().time() < deadline:
                    remaining = max(0.1, deadline - asyncio.get_event_loop().time())
                    msg = await asyncio.wait_for(ws.recv(), timeout=remaining)
                    obj = json.loads(msg)
                    topic = obj.get("topic")
                    if topic not in ("sim.state", "telemetry.flight_state", "position.state"):
                        continue
                    p = obj.get("payload") or {}
                    lat = p.get("latitude_deg", p.get("lat", p.get("latitude")))
                    lon = p.get("longitude_deg", p.get("lon", p.get("longitude")))
                    if lat is None or lon is None:
                        continue
                    latf, lonf = float(lat), float(lon)
                    if abs(latf) <= 90 and abs(lonf) <= 180:
                        return (latf, lonf)
            return None

        return asyncio.run(_read())
    except Exception:
        return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="traffic-svc read-only (OpenSky + dump1090)")
    parser.add_argument("--lat", type=float, default=-23.4356)
    parser.add_argument("--lon", type=float, default=-46.4731)
    parser.add_argument("--radius-nm", type=float, default=40.0)
    parser.add_argument("--interval", type=float, default=15.0)
    parser.add_argument("--timeout", type=float, default=6.0)
    parser.add_argument("--ingest", default="http://127.0.0.1:9003/publish")
    parser.add_argument("--opensky-url", default=TrafficSources.opensky_url)
    parser.add_argument("--dump1090-url", default=TrafficSources.dump1090_url)
    parser.add_argument("--sim-ws", default="ws://127.0.0.1:9001/sim")
    parser.add_argument("--no-follow-sim", action="store_true")
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--log-level", default="INFO")
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=getattr(logging, args.log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    sources = TrafficSources(
        opensky_url=args.opensky_url,
        dump1090_url=args.dump1090_url,
        timeout_s=args.timeout,
    )
    seq = 0
    last: dict | None = None
    try:
        while True:
            lat, lon = args.lat, args.lon
            if not args.no_follow_sim:
                sim_pos = fetch_sim_position(args.sim_ws, timeout_s=min(3.0, args.timeout))
                if sim_pos:
                    lat, lon = sim_pos
                    LOG.info("center from sim lat=%.5f lon=%.5f", lat, lon)
                else:
                    LOG.info("center fallback (no sim position) lat=%.5f lon=%.5f", lat, lon)
            state = build_state(lat, lon, args.radius_nm, sources, last=last)
            if not state["stale"]:
                last = state
            env = envelope(seq, state)
            estado = "ausente" if state["source"] == "none" else ("degradada" if state["degraded"] else "ok")
            LOG.info(
                "estado=%s source=%s stale=%s count=%s reason=%s",
                estado,
                state["source"],
                state["stale"],
                state["count"],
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
                print(json.dumps(state, ensure_ascii=False, sort_keys=True))
                return 0
            time.sleep(args.interval)
    except KeyboardInterrupt:
        LOG.info("traffic-svc encerrado")
    return 0


if __name__ == "__main__":
    sys.exit(main())
