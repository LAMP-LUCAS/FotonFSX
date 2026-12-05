#!/usr/bin/env python3
"""Orquestrador da stack completa (Onda 0 + Fatia 1).

Resolve automaticamente:
- Porta livre para o sim-bridge (9002 ou fallback 9012..9020) quando o SO reserva a 9002.
- NO_PROXY=127.0.0.1,localhost para evitar interceptacao de proxy HTTP na ingestao local.
- Upstream do ws-relay usando `localhost` (exigido pelo HttpListener do .NET).
- Encerramento limpo de todos os subprocessos ao receber Ctrl+C.
"""
from __future__ import annotations

import argparse
import os
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SIM_BRIDGE_EXE = ROOT / "packages" / "sim-bridge" / "bin" / "Release" / "net8.0" / "win-x86" / "sim-bridge.exe"


def is_port_free(port: int, host: str = "127.0.0.1") -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.2)
        return s.connect_ex((host, port)) != 0


def pick_free_port(preferred: int, fallbacks: list[int]) -> int:
    for port in [preferred, *fallbacks]:
        if is_port_free(port):
            return port
    raise RuntimeError(f"Nenhuma porta livre encontrada a partir de {preferred}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Sobe a stack completa do FotonFSX.")
    parser.add_argument("--replay", type=str, default=None, help="Arquivo .jsonl para modo replay (ex: recordings/seed-wave0.jsonl)")
    parser.add_argument("--hud-port", type=int, default=8080)
    parser.add_argument("--ws-port", type=int, default=9001)
    parser.add_argument("--ingest-port", type=int, default=9003)
    parser.add_argument("--station", type=str, default="SBGR")
    parser.add_argument("--lat", type=float, default=-23.4356)
    parser.add_argument("--lon", type=float, default=-46.4731)
    args = parser.parse_args()

    bridge_port = pick_free_port(9002, [9012, 9013, 9014, 9015])
    ws_port = pick_free_port(args.ws_port, [9101, 9102])
    ingest_port = pick_free_port(args.ingest_port, [9103, 9104])

    env = os.environ.copy()
    existing_no_proxy = env.get("NO_PROXY", "")
    local_bypass = "127.0.0.1,localhost"
    env["NO_PROXY"] = f"{existing_no_proxy},{local_bypass}".strip(",")

    py = sys.executable
    ingest_url = f"http://127.0.0.1:{ingest_port}/publish"

    bridge_cmd = [str(SIM_BRIDGE_EXE), "--rate", "2", "--ws-port", str(bridge_port)]
    if args.replay:
        bridge_cmd.extend(["--replay", args.replay])

    specs: list[tuple[str, list[str]]] = [
        ("sim-bridge", bridge_cmd),
        ("ws-relay", [
            py, str(ROOT / "packages" / "ws-relay" / "relay.py"),
            "--host", "0.0.0.0",
            "--ws-port", str(ws_port),
            "--ingest-port", str(ingest_port),
            "--upstream", f"ws://localhost:{bridge_port}/sim",
        ]),
        ("companion-hud", [py, "-m", "http.server", str(args.hud_port), "--directory", str(ROOT / "packages" / "companion-hud")]),
        ("weather-svc", [
            py, str(ROOT / "packages" / "weather-svc" / "weather_svc" / "__main__.py"),
            "--station", args.station, "--lat", str(args.lat), "--lon", str(args.lon),
            "--interval", "60", "--ingest", ingest_url,
        ]),
        ("traffic-svc", [
            py, str(ROOT / "packages" / "traffic-svc" / "traffic_svc" / "__main__.py"),
            "--lat", str(args.lat), "--lon", str(args.lon),
            "--radius-nm", "40", "--interval", "15", "--ingest", ingest_url,
        ]),
        ("sdr-stub", [
            py, str(ROOT / "packages" / "sdr-stub" / "sdr_stub" / "__main__.py"),
            "--catalog", str(ROOT / "packages" / "sdr-stub" / "catalog.json"),
            "--interval", "120", "--ingest", ingest_url,
        ]),
    ]

    procs: list[tuple[str, subprocess.Popen[bytes]]] = []
    print(f"[stack] bridge=localhost:{bridge_port} | relay=0.0.0.0:{ws_port} | ingest=:{ingest_port} | hud=:{args.hud_port}")

    try:
        for name, cmd in specs:
            p = subprocess.Popen(cmd, cwd=str(ROOT), env=env)
            procs.append((name, p))
            print(f"[stack] iniciado {name} (PID {p.pid})")
            if name in ("sim-bridge", "ws-relay"):
                time.sleep(1.0)

        while True:
            for name, p in procs:
                code = p.poll()
                if code is not None:
                    print(f"[stack] AVISO: {name} encerrou com codigo {code}")
                    return code
            time.sleep(1.0)
    except KeyboardInterrupt:
        print("\n[stack] encerrando todos os processos...")
    finally:
        for name, p in reversed(procs):
            if p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    p.kill()
        print("[stack] finalizado.")
    return 0


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    raise SystemExit(main())
