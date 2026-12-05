"""sdr-stub - entrypoint (M2.3)."""

from __future__ import annotations

import argparse
import json
import logging
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

try:  # executado como modulo: python -m sdr_stub
    from .core import build_state, validate_payload
except ImportError:  # executado como script: python packages/sdr-stub/sdr_stub/__main__.py
    from core import build_state, validate_payload

LOG = logging.getLogger("sdr-stub")
TOPIC = "sdr.monitor"
SOURCE = "sdr-stub"
DEFAULT_CATALOG = Path(__file__).resolve().parent.parent / "catalog.json"


def publish(ingest_url: str, env: dict, timeout_s: float = 5.0) -> dict:
    import requests

    resposta = requests.post(ingest_url, json=env, timeout=timeout_s)
    if resposta.status_code >= 300:
        raise RuntimeError(f"ingestao recusou envelope ({resposta.status_code}): {resposta.text[:300]}")
    return resposta.json()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="sdr-stub read-only (catalogo URL + metadados)")
    parser.add_argument("--catalog", default=str(DEFAULT_CATALOG))
    parser.add_argument("--interval", type=float, default=120.0)
    parser.add_argument("--ingest", default="http://127.0.0.1:9003/publish")
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--log-level", default="INFO")
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=getattr(logging, args.log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    catalog_path = Path(args.catalog)
    seq = 0
    last: dict | None = None
    try:
        while True:
            state = build_state(catalog_path, last=last)
            if not state["stale"]:
                last = state
            try:
                validate_payload(state)
            except Exception as exc:
                LOG.error("payload fora do contrato sdr.monitor.v1: %s", exc)
                if args.once:
                    return 1
                time.sleep(args.interval)
                continue
            env = {
                "version": "1.0",
                "topic": TOPIC,
                "source": SOURCE,
                "seq": seq,
                "ts_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                "payload": state,
            }
            estado = "ausente" if state["source"] == "none" else ("degradada" if state["degraded"] else "ok")
            LOG.info("estado=%s source=%s stale=%s count=%s reason=%s", estado, state["source"], state["stale"], state["count"], state["reason"])
            try:
                publish(args.ingest, env)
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
        LOG.info("sdr-stub encerrado")
    return 0


if __name__ == "__main__":
    sys.exit(main())
