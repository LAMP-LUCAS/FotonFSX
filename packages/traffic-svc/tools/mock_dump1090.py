#!/usr/bin/env python3
"""Stub local dump1090-compativel para demonstracao/teste do traffic-svc.

Serve `GET /json` no formato do dump1090 (`{"now": <unix>, "aircraft": [...]}`).
Nao le hardware, nao escreve nada, nao faz rede externa. Existe apenas para
exercitar o fallback do traffic-svc sem um receptor ADS-B real.

Uso: python packages/traffic-svc/tools/mock_dump1090.py --port 8080
"""

from __future__ import annotations

import argparse
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any


def payload() -> dict[str, Any]:
    now = int(time.time())
    return {
        "now": now,
        "messages": 42,
        "aircraft": [
            {
                "hex": "abc123",
                "flight": "TAM9001 ",
                "lat": -23.5000,
                "lon": -46.3000,
                "alt_baro": 12000,
                "gs": 280,
                "track": 45.0,
                "seen_pos": 1.5,
            },
            {
                "hex": "def456",
                "flight": "GLO4321 ",
                "lat": -23.6000,
                "lon": -46.4000,
                "alt_baro": "ground",
                "gs": 0,
                "track": 180.0,
                "seen_pos": 3.0,
            },
        ],
    }


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        if self.path.split("?", 1)[0] != "/json":
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        body = json.dumps(payload()).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format, *args):  # noqa: A002
        pass


def main() -> int:
    parser = argparse.ArgumentParser(description="Mock dump1090-compativel (read-only)")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8080)
    args = parser.parse_args()
    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"mock dump1090 em http://{args.host}:{args.port}/json", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
