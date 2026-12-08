#!/usr/bin/env python3
"""scripts/stack_up.py — launcher ordenado, estruturado e seguro da stack FotonFSX.

Diferença dos targets legados:
- ``just bridge`` sobe SOMENTE o sim-bridge (Onda 0, WS 9001).
- ``just hud``   sobe SOMENTE o http.server do HUD (que depende de um WS em 9001).
- ``just stack`` (legado) agora delega para ``just up`` por segurança.

Este módulo implementa 6 fases explícitas:

  1. PREFLIGHT — Python, dependências, contratos e binário do sim-bridge (build se faltar).
  2. LOCK      — uma única stack por host (logs/stack.lock) + porteiro de portas:
                 só reconquista portas cujo dono é claramente um serviço deste repo.
  3. START     — ordem de dependência, cada etapa com health gate:
                 sim-bridge -> ws-relay -> companion-hud -> weather/traffic/sdr.
  4. ENDPOINT  — logs/endpoint.json publica URLs reais; endpoint.runtime.js (gitignored)
                 publica a porta WS negociada para o HUD (lacuna L-W13).
  5. SUPERVISE — qualquer processo que morre encerra a stack inteira (fail-fast).
  6. SHUTDOWN  — Ctrl+C/SIGTERM -> Ctrl+Break -> terminate -> kill, em ordem reversa.

Nada aqui escreve no simulador: o sim-bridge continua em modo read-only (Onda 0).

Uso:
    just up                                     # live (FSX opcional; mock se ausente)
    just up-replay                               # replay sem FSX
    python scripts/stack_up.py --status          # inspeciona a stack em execução
    python scripts/stack_up.py --replay recordings/seed-wave0.jsonl
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

ROOT = Path(__file__).resolve().parent.parent
LOGS = ROOT / "logs"
STACK_LOGS = LOGS / "stack"
LOCK_FILE = LOGS / "stack.lock"
ENDPOINT_FILE = LOGS / "endpoint.json"
STOP_FILE = LOGS / "stack.stop"

SIM_BRIDGE_EXE = ROOT / "packages" / "sim-bridge" / "bin" / "Release" / "net8.0" / "win-x86" / "sim-bridge.exe"
SIM_BRIDGE_PROJ = ROOT / "packages" / "sim-bridge" / "sim-bridge.csproj"
RELAY_SCRIPT = ROOT / "packages" / "ws-relay" / "relay.py"
# Publicador de governanca (Q2 hibrido): LIGADO por default (Q5). Use
# --no-kernel ou FOTON_WITH_KERNEL=0 para desligar; a stack segue sem o
# publicador se o Node/kernel nao estiver disponivel (gate suave).
# Servicos continuam donos de weather/traffic/sdr.
KERNEL_SCRIPT = ROOT / "source-kernel" / "src" / "publish.mjs"
HUD_DIR = ROOT / "packages" / "companion-hud"
ENDPOINT_JS = HUD_DIR / "js" / "endpoint.js"  # default versionado (não sobrescrever)
ENDPOINT_RUNTIME_JS = HUD_DIR / "js" / "endpoint.runtime.js"  # gerado em runtime (gitignored)
VALIDATE_CONTRACTS = ROOT / "scripts" / "validate_contracts.py"

REQUIRED_MODULES = ("aiohttp", "jsonschema", "websockets", "requests")
SERVICE_TOPICS = {
    "weather-svc": "weather.state",
    "traffic-svc": "traffic.state",
    "sdr-stub": "sdr.monitor",
}
# Assinaturas usadas para reconhecer órfãos DESTE repo antes de reconquistar uma porta.
OUR_MARKERS = (
    "sim-bridge.exe",
    "packages\\ws-relay\\relay.py",
    "packages/ws-relay/relay.py",
    "http.server",
    "weather_svc",
    "traffic_svc",
    "sdr_stub",
)

_STOP_REQUESTED = False


# --------------------------------------------------------------------------- #
# Utilitários                                                                 #
# --------------------------------------------------------------------------- #
def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def log(level: str, message: str) -> None:
    print(f"[up {datetime.now():%H:%M:%S}] {level:<7} {message}", flush=True)


def resolver_uso_kernel(args: argparse.Namespace, env: dict[str, str] = os.environ) -> bool:
    """Q5: --with-kernel ligado por default.

    --no-kernel desliga; FOTON_WITH_KERNEL=0|false|nao|no desliga via env.
    Quando ligado e o kernel nao estiver disponível (sem node ou script),
    a stack segue sem o publicador de governanca (gate suave, não falha).
    """
    usar_kernel = True  # default on (Q5)
    if args.no_kernel:
        usar_kernel = False
    elif args.with_kernel is not None:
        usar_kernel = bool(args.with_kernel)
    env_kernel = env.get("FOTON_WITH_KERNEL")
    if env_kernel is not None:
        usar_kernel = usar_kernel and env_kernel.strip().lower() in {"1", "true", "sim", "yes"}
    return usar_kernel


def pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except Exception:
        # No Windows, um PID em encerramento pode devolver WinError 87 e até
        # SystemError do CPython; qualquer falha aqui significa "não vivo".
        return False


def tcp_open(port: int, host: str = "127.0.0.1", timeout: float = 0.3) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(timeout)
        return sock.connect_ex((host, port)) == 0


def kernel_available() -> tuple[bool, str]:
    """Governanca pelo kernel so entra quando o runtime Node e o script existem."""
    if not KERNEL_SCRIPT.is_file():
        return False, f"{KERNEL_SCRIPT} ausente"
    node = shutil.which("node")
    if not node:
        return False, "node ausente no PATH"
    return True, node


def http_json(url: str, timeout: float = 2.0) -> dict | None:
    import urllib.request

    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


def pick_free_port(preferred: int, fallbacks: list[int]) -> int:
    for port in [preferred, *fallbacks]:
        if not tcp_open(port):
            return port
    raise RuntimeError(f"nenhuma porta livre a partir de {preferred}: {[preferred, *fallbacks]}")


def port_owner(port: int) -> int | None:
    """PID que escuta em `port`, via psutil (preferido) ou netstat (fallback)."""
    try:
        import psutil  # opcional; instalado no host de dev

        for conn in psutil.net_connections(kind="inet"):
            if conn.status == psutil.CONN_LISTEN and conn.laddr.port == port and conn.pid:
                return int(conn.pid)
    except Exception:
        pass
    try:
        out = subprocess.run(
            ["netstat", "-ano", "-p", "tcp"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        ).stdout
        for line in out.splitlines():
            parts = line.split()
            if len(parts) >= 5 and parts[3] == "LISTENING" and parts[1].endswith(f":{port}"):
                return int(parts[4])
    except Exception:
        pass
    return None


def cmdline_of(pid: int) -> str:
    try:
        import psutil

        return " ".join(psutil.Process(pid).cmdline())
    except Exception:
        return ""


def looks_like_ours(command: str) -> bool:
    lowered = command.lower()
    return any(marker.lower() in lowered for marker in OUR_MARKERS)


def describe_owner(pid: int | None) -> str:
    if pid is None:
        return "desconhecido"
    command = cmdline_of(pid)
    return f"PID {pid} ({command[:160]})" if command else f"PID {pid}"


def choose_drop_keep(question: str, args: argparse.Namespace) -> str:
    """Pergunta derrubar/manter. Flags permitem operação não interativa."""
    if args.drop_existing:
        return "derrubar"
    if args.keep_existing:
        return "manter"
    log("ASK", f"{question} [D]errubar / [M]anter? (padrão: manter)")
    try:
        answer = input("  > ").strip().lower()
    except (EOFError, KeyboardInterrupt):
        log("WARN", "sem resposta interativa — mantendo o processo existente.")
        return "manter"
    return "derrubar" if answer in {"d", "drop", "derrubar", "s", "sim", "y", "yes"} else "manter"


def find_existing_bridge(ports: list[int]) -> tuple[int | None, int | None]:
    """Retorna (porta, PID) de um sim-bridge já em execução, se houver.

    O sim-bridge usa HttpListener (HTTP.sys), então netstat/psutil atribuem o
    socket ao PID 4 (System). Por isso a identificação é por PROCESSO, e a
    porta vem de `--ws-port` na linha de comando.
    """
    try:
        import psutil

        for proc in psutil.process_iter(["pid", "name", "cmdline"]):
            if proc.info["pid"] == os.getpid():
                continue
            try:
                name = proc.info.get("name") or ""
                argv = list(proc.info.get("cmdline") or [])
            except Exception:
                continue
            if "sim-bridge" not in (name + " " + " ".join(argv)).lower():
                continue
            port: int | None = None
            for index, token in enumerate(argv):
                if token.lower() == "--ws-port" and index + 1 < len(argv):
                    try:
                        port = int(argv[index + 1])
                    except ValueError:
                        pass
                    break
            if port is None:
                port = next((candidate for candidate in ports if tcp_open(candidate)), None)
            return port, int(proc.info["pid"])
    except Exception:
        pass

    # Fallback sem psutil: porta ocupada cujo dono pareça ser o bridge.
    checked: set[int] = set()
    for port in ports:
        if port in checked:
            continue
        checked.add(port)
        if not tcp_open(port):
            continue
        pid = port_owner(port)
        if not pid or pid == os.getpid() or pid == 4:
            continue
        if "sim-bridge" in cmdline_of(pid).lower():
            return port, pid
    return None, None


def request_stack_stop(pid: int) -> bool:
    """Pedido cooperativo: a stack em execução vigia logs/stack.stop."""
    STOP_FILE.write_text(
        json.dumps({"pid": pid, "requested_utc": utc_now()}, indent=2) + "\n",
        encoding="utf-8",
    )
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        if not pid_alive(pid):
            return True
        time.sleep(0.3)
    return False


def write_hud_endpoint(port: int) -> None:
    """Publica a porta negociada para ws-client.js e kneeboard/feed.js.

    Escreve em `endpoint.runtime.js` (gitignored), carregado pelo index.html
    depois do `endpoint.js` padrão versionado. Isso evita sujar o working tree.
    """
    ENDPOINT_RUNTIME_JS.write_text(
        "/* Gerado por scripts/stack_up.py (runtime). Removido no shutdown. */\n"
        f"window.FOTON_WS_PORT = {port};\n",
        encoding="utf-8",
    )
    log("OK", f"endpoint.runtime.js -> ws://<host>:{port}/sim")


def restore_hud_endpoint() -> None:
    """Remove o endpoint de runtime para voltar ao default versionado (9001)."""
    try:
        ENDPOINT_RUNTIME_JS.unlink(missing_ok=True)
    except OSError:
        pass


# --------------------------------------------------------------------------- #
# Fase 1 — preflight                                                          #
# --------------------------------------------------------------------------- #
def preflight(py: str) -> tuple[bool, str]:
    log("STEP", "1/6 PREFLIGHT — ambiente, contratos e binário")
    if sys.version_info < (3, 10):
        return False, "Python >= 3.10 é necessário (o código usa Union types '|')."

    missing = [name for name in REQUIRED_MODULES if importlib.util.find_spec(name) is None]
    if missing:
        return False, (
            "dependências Python ausentes: " + ", ".join(missing) + ". "
            f"Instale com: {py} -m pip install aiohttp jsonschema websockets requests"
        )
    log("OK", "dependências Python: " + ", ".join(REQUIRED_MODULES))

    result = subprocess.run(
        [py, str(VALIDATE_CONTRACTS)],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        return False, "contratos inválidos: " + (result.stdout + result.stderr).strip()[:500]
    log("OK", "contratos validados (validate_contracts.py)")

    if not SIM_BRIDGE_EXE.is_file():
        log("WARN", "sim-bridge.exe ausente — compilando (Release/x86)...")
        dotnet = shutil.which("dotnet")
        candidates = [c for c in (dotnet, r"C:\Program Files (x86)\dotnet\dotnet.exe") if c]
        built = False
        for exe in candidates:
            build = subprocess.run(
                [exe, "build", str(SIM_BRIDGE_PROJ), "-c", "Release", "--nologo", "-v", "quiet"],
                cwd=str(ROOT),
                capture_output=True,
                text=True,
                check=False,
            )
            if build.returncode == 0 and SIM_BRIDGE_EXE.is_file():
                built = True
                break
        if not built:
            return False, "falha ao compilar sim-bridge; rode o build .NET 8 x86 manualmente."
        log("OK", "sim-bridge compilado")
    else:
        log("OK", "sim-bridge.exe presente")

    return True, ""


# --------------------------------------------------------------------------- #
# Fase 2 — lock + porteiro de portas                                          #
# --------------------------------------------------------------------------- #
def acquire_lock() -> tuple[bool, str]:
    LOGS.mkdir(exist_ok=True)
    if LOCK_FILE.exists():
        try:
            previous = json.loads(LOCK_FILE.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            previous = {}
        old_pid = previous.get("pid")
        if isinstance(old_pid, int) and old_pid != os.getpid() and pid_alive(old_pid):
            return False, f"já existe uma stack ativa (PID {old_pid}). Use 'just up-status' antes de subir outra."
        if old_pid and old_pid != os.getpid():
            log("WARN", f"lock stale removido (PID {old_pid} não está vivo).")
        LOCK_FILE.unlink(missing_ok=True)

    payload = json.dumps(
        {"pid": os.getpid(), "started_utc": utc_now(), "owner": "stack_up.py"},
        indent=2,
    )
    try:
        fd = os.open(LOCK_FILE, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(payload)
    except FileExistsError:
        return False, "lock disputado por outra instância; tente novamente."
    except OSError as exc:
        return False, f"não foi possível gravar {LOCK_FILE}: {exc}"
    return True, ""


def release_lock() -> None:
    try:
        if LOCK_FILE.exists():
            data = json.loads(LOCK_FILE.read_text(encoding="utf-8"))
            if data.get("pid") == os.getpid():
                LOCK_FILE.unlink(missing_ok=True)
    except Exception:
        pass


def guard_ports(required: list[tuple[str, int]], allow_reclaim: bool) -> tuple[bool, str]:
    """Reconquista apenas portas pertencentes a processos deste repo; senão aborta."""
    log("STEP", "2/6 LOCK + PORTEIRO — instância única e portas")
    ok, reason = acquire_lock()
    if not ok:
        return False, reason

    for label, port in required:
        owner = port_owner(port)
        if owner is None or owner == os.getpid():
            continue
        command = cmdline_of(owner)
        if not allow_reclaim or not looks_like_ours(command):
            return False, (
                f"porta {port} ({label}) ocupada por {describe_owner(owner)}. "
                "Não vou encerrar um processo que não seja reconhecidamente deste repo. "
                "Encerre-o manualmente ou rode com --no-reclaim após liberá-la."
            )
        log("WARN", f"reconquistando porta {port} ({label}) de órfão {describe_owner(owner)}")
        stop_pid(owner, label, port=port)
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline and tcp_open(port):
            time.sleep(0.2)
        if tcp_open(port):
            return False, f"porta {port} ({label}) não foi liberada após reconquista."

    log("OK", "lock adquirido; portas verificadas: " + ", ".join(f"{n}={p}" for n, p in required))
    return True, ""


# --------------------------------------------------------------------------- #
# Fase 3/4/5 — start, endpoint, supervisão                                    #
# --------------------------------------------------------------------------- #
def stop_pid(pid: int, label: str, port: int | None = None) -> None:
    """Desligamento graceful-first: Ctrl+Break -> terminate -> kill.

    `port` é usado como prontidão quando o processo é filho de outro shell:
    no Windows o PID pode continuar "vivo" na tabela até ser reaped, mas a
    porta já foi liberada.
    """
    def stopped() -> bool:
        return not tcp_open(port) if port is not None else not pid_alive(pid)

    if not pid_alive(pid):
        return
    if os.name == "nt":
        ctrl_break = getattr(signal, "CTRL_BREAK_EVENT", None)
        if ctrl_break is not None:
            try:
                os.kill(pid, ctrl_break)
            except Exception:
                pass
            for _ in range(6):
                if stopped():
                    return
                time.sleep(0.2)
    try:
        os.kill(pid, signal.SIGTERM)
    except Exception:
        pass
    for _ in range(3):
        if stopped():
            return
        time.sleep(0.2)
    try:
        os.kill(pid, signal.SIGKILL)
    except Exception:
        pass


def start_one(
    name: str,
    cmd: list[str],
    env: dict[str, str],
) -> tuple[str, subprocess.Popen[bytes], object, object]:
    STACK_LOGS.mkdir(parents=True, exist_ok=True)
    out = open(STACK_LOGS / f"{name}.out.log", "a", encoding="utf-8", errors="replace")
    err = open(STACK_LOGS / f"{name}.err.log", "a", encoding="utf-8", errors="replace")
    flags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    proc = subprocess.Popen(cmd, cwd=str(ROOT), env=env, stdout=out, stderr=err, creationflags=flags)
    log("OK", f"iniciado {name} (PID {proc.pid}) -> logs/stack/{name}.{{out,err}}.log")
    return name, proc, out, err


def wait_until(label: str, predicate: Callable[[], bool], timeout: float, interval: float = 0.5) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if _STOP_REQUESTED:
            return False
        if predicate():
            return True
        time.sleep(interval)
    return False


def write_endpoint(info: dict) -> None:
    try:
        ENDPOINT_FILE.write_text(json.dumps(info, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    except OSError as exc:
        log("WARN", f"não foi possível escrever {ENDPOINT_FILE}: {exc}")


def clear_endpoint() -> None:
    ENDPOINT_FILE.unlink(missing_ok=True)


def shutdown(
    running: list[tuple[str, subprocess.Popen[bytes], object, object]],
    reason: str,
) -> None:
    log("STEP", "6/6 SHUTDOWN — " + reason)
    for name, proc, out, err in reversed(running):
        if proc.poll() is None:
            log("INFO", f"encerrando {name} (PID {proc.pid})")
            if os.name == "nt":
                ctrl_break = getattr(signal, "CTRL_BREAK_EVENT", None)
                if ctrl_break is not None:
                    try:
                        os.kill(proc.pid, ctrl_break)
                    except Exception:
                        pass
                    try:
                        proc.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        pass
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=3)
        for handle in (out, err):
            try:
                handle.close()
            except Exception:
                pass
    clear_endpoint()
    restore_hud_endpoint()
    STOP_FILE.unlink(missing_ok=True)
    release_lock()
    log("OK", "stack encerrada; lock removido e endpoint.runtime.js limpo.")


# --------------------------------------------------------------------------- #
# Fase --status                                                                #
# --------------------------------------------------------------------------- #
def status() -> int:
    if not ENDPOINT_FILE.exists():
        log("WARN", "nenhuma stack registrada (logs/endpoint.json ausente).")
        return 1
    try:
        info = json.loads(ENDPOINT_FILE.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError) as exc:
        log("ERROR", f"endpoint inválido: {exc}")
        return 1
    print(f"[up] modo={info.get('mode')} iniciado={info.get('started_utc')} pid={info.get('pid')}")
    for name, pid in sorted(info.get("services", {}).items()):
        print(f"  {name:<14} PID {pid:<8} {'vivo' if pid_alive(pid) else 'morto'}")
    for key in ("hud", "websocket", "ingest", "health", "bridge_ws"):
        if info.get(key):
            print(f"  {key:<14} {info[key]}")
    health = http_json(str(info.get("health", "")), timeout=2)
    if health:
        print(f"  upstream      {health.get('upstream_connected')} | clients={health.get('clients')}")
        return 0 if pid_alive(int(info.get("pid", 0))) else 1
    log("WARN", "health da ingestão não respondeu.")
    return 1


def _on_signal(_signum: int, _frame: object) -> None:
    global _STOP_REQUESTED
    _STOP_REQUESTED = True


# --------------------------------------------------------------------------- #
# main                                                                        #
# --------------------------------------------------------------------------- #
def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Sobe a stack FotonFSX de forma ordenada e segura.")
    parser.add_argument("--replay", type=str, default=None, help="Arquivo .jsonl para operar sem FSX")
    parser.add_argument("--bridge-port", type=int, default=9002, help="WS do sim-bridge (upstream do relay)")
    parser.add_argument("--ws-port", type=int, default=9001, help="WS preferido do relay (HUD acompanha endpoint.js)")
    parser.add_argument("--ingest-port", type=int, default=9003, help="HTTP ingest do relay")
    parser.add_argument("--hud-port", type=int, default=8080)
    parser.add_argument("--station", type=str, default="SBGR")
    parser.add_argument("--lat", type=float, default=-23.4356)
    parser.add_argument("--lon", type=float, default=-46.4731)
    parser.add_argument("--no-reclaim", action="store_true", help="Nunca encerra órfãos, mesmo deste repo")
    parser.add_argument("--drop-existing", action="store_true", help="Não pergunta: derruba bridge/stack existente")
    parser.add_argument("--keep-existing", action="store_true", help="Não pergunta: mantém/reutiliza o existente")
    parser.add_argument("--status", action="store_true", help="Somente inspeciona a stack em execução")
    parser.add_argument(
        "--with-kernel",
        action="store_true",
        default=None,
        help="Sobe o source-kernel como publicador de governanca (type/instance/health/quota/config/payload/probe). Padrao: ligado (Q5).",
    )
    parser.add_argument(
        "--no-kernel",
        action="store_true",
        default=False,
        help="Desliga o source-kernel (sobrescreve --with-kernel e FOTON_WITH_KERNEL).",
    )
    return parser


def main() -> int:
    global _STOP_REQUESTED
    parser = build_parser()
    args = parser.parse_args()

    if args.status:
        return status()

    signal.signal(signal.SIGINT, _on_signal)
    signal.signal(signal.SIGTERM, _on_signal)
    if hasattr(signal, "SIGBREAK"):  # Ctrl+Break no Windows
        signal.signal(signal.SIGBREAK, _on_signal)
    STOP_FILE.unlink(missing_ok=True)  # pedido stale de uma execução anterior
    # Se uma execução anterior caiu sem shutdown gracioso, o runtime endpoint
    # pode ter ficado apontando para porta antiga. Limpa antes de decidir portas.
    if not LOCK_FILE.exists():
        restore_hud_endpoint()
    # Health checks do próprio orquestrador também não podem passar por proxy.
    bypass = "127.0.0.1,localhost"
    for key in ("NO_PROXY", "no_proxy"):
        current = os.environ.get(key, "")
        os.environ[key] = f"{current},{bypass}".strip(",")

    py = sys.executable
    usar_kernel = resolver_uso_kernel(args)
    if usar_kernel:
        disponivel, detalhe = kernel_available()
        if not disponivel:
            log("WARN", f"source-kernel indisponivel ({detalhe}); stack segue sem publicador de governanca.")
            usar_kernel = False
        else:
            log("OK", f"governanca habilitada via source-kernel ({detalhe})")
    log("INFO", "FotonFSX stack-up | modo=" + ("replay" if args.replay else "live"))

    ok, reason = preflight(py)
    if not ok:
        log("ERROR", reason)
        return 2

    # --- Detecção de estado externo (G16): stack ativa e/ou bridge já rodando ---
    if LOCK_FILE.exists():
        try:
            previous = json.loads(LOCK_FILE.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            previous = {}
        old_pid = previous.get("pid")
        if isinstance(old_pid, int) and old_pid != os.getpid() and pid_alive(old_pid):
            is_ours = "stack_up.py" in cmdline_of(old_pid).lower()
            if is_ours:
                choice = choose_drop_keep(f"já existe uma stack ativa (PID {old_pid})", args)
                if choice == "manter":
                    log("OK", "mantendo a stack existente; nada foi iniciado.")
                    return 0
                log("WARN", f"encerrando stack anterior (PID {old_pid})...")
                if not request_stack_stop(old_pid):
                    log("WARN", "pedido cooperativo expirou; escalando para encerramento forçado.")
                    stop_pid(old_pid, "stack anterior")
                LOCK_FILE.unlink(missing_ok=True)
                clear_endpoint()

    candidate_ports = [args.bridge_port, 9001, 9012, 9013, 9014, 9015]
    bridge_port_existing, bridge_pid_existing = find_existing_bridge(candidate_ports)
    reuse_bridge: tuple[int, int] | None = None
    if bridge_pid_existing:
        label = f"sim-bridge já rodando ({describe_owner(bridge_pid_existing)}"
        label += f" na porta {bridge_port_existing})" if bridge_port_existing else ")"
        choice = choose_drop_keep(label, args)
        if choice == "manter":
            if bridge_port_existing is None:
                log("ERROR", "sim-bridge existe mas a porta não foi identificada; use --drop-existing.")
                return 3
            reuse_bridge = (bridge_port_existing, bridge_pid_existing)
            log("OK", f"reutilizando sim-bridge da porta {bridge_port_existing} como upstream (sem duplicar instância).")
        else:
            log("WARN", f"encerrando sim-bridge existente (PID {bridge_pid_existing}).")
            stop_pid(bridge_pid_existing, "sim-bridge existente", port=bridge_port_existing)
            if bridge_port_existing:
                deadline = time.monotonic() + 5
                while time.monotonic() < deadline and tcp_open(bridge_port_existing):
                    time.sleep(0.2)

    # --- Portas: 9001 é preferida, mas o HUD agora segue endpoint.js (L-W13) ---
    bridge_port = reuse_bridge[0] if reuse_bridge else pick_free_port(args.bridge_port, [9012, 9013, 9014, 9015])
    relay_port = pick_free_port(args.ws_port, [9101, 9102])
    ingest_port = pick_free_port(args.ingest_port, [9103, 9104])
    hud_port = pick_free_port(args.hud_port, [8180, 8181])

    required = [
        ("ws-relay", relay_port),
        ("ingest", ingest_port),
        ("companion-hud", hud_port),
    ]
    if not reuse_bridge:
        required.insert(0, ("sim-bridge", bridge_port))
    ok, reason = guard_ports(required, allow_reclaim=not args.no_reclaim)
    if not ok:
        log("ERROR", reason)
        release_lock()
        return 3

    write_hud_endpoint(relay_port)

    env = os.environ.copy()
    no_proxy = env.get("NO_PROXY", "")
    env["NO_PROXY"] = f"{no_proxy},127.0.0.1,localhost".strip(",")
    ingest_url = f"http://127.0.0.1:{ingest_port}/publish"
    health_url = f"http://127.0.0.1:{ingest_port}/health"

    bridge_cmd = [str(SIM_BRIDGE_EXE), "--rate", "2", "--ws-port", str(bridge_port)]
    if args.replay:
        bridge_cmd.extend(["--replay", args.replay])

    specs: list[tuple[str, list[str]]] = []
    if not reuse_bridge:
        specs.append(("sim-bridge", bridge_cmd))
    specs.extend([
        ("ws-relay", [
            py, str(RELAY_SCRIPT),
            "--host", "0.0.0.0",
            "--ws-port", str(relay_port),
            "--ingest-port", str(ingest_port),
            "--upstream", f"ws://localhost:{bridge_port}/sim",
        ]),
    ])
    # Kernel publica GOVERNANCA (source.type/instance/health/quota/config/payload/
    # probe); os servicos publicam dominio. Um dono por capability, sem drift.
    if usar_kernel:
        env["FOTON_INGEST_URL"] = ingest_url
        specs.append(("source-kernel", ["node", str(KERNEL_SCRIPT), "--interval", "30"]))
    specs.extend([
        ("companion-hud", [
            py, "-m", "http.server", str(hud_port), "--directory", str(HUD_DIR),
        ]),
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
    ])

    log("STEP", "3/6 START — ordem: sim-bridge -> relay -> HUD -> serviços")
    running: list[tuple[str, subprocess.Popen[bytes], object, object]] = []
    failure = ""
    try:
        gates: dict[str, tuple[str, Callable[[], bool], float]] = {
            "sim-bridge": ("TCP", lambda: tcp_open(bridge_port), 10.0),
            "ws-relay": (
                "HTTP /health + upstream",
                lambda: bool((http_json(health_url) or {}).get("upstream_connected")),
                15.0,
            ),
            "companion-hud": ("HTTP /", lambda: tcp_open(hud_port), 10.0),
        }
        for name, cmd in specs:
            running.append(start_one(name, cmd, env))
            if name in gates:
                label, predicate, timeout = gates[name]
                if not wait_until(f"{name} ({label})", predicate, timeout):
                    detail = STACK_LOGS / f"{name}.err.log"
                    tail = detail.read_text(encoding="utf-8", errors="replace")[-400:] if detail.exists() else ""
                    failure = f"health gate falhou: {name} ({label}) em {timeout}s. {tail}"
                    break
                log("OK", f"health gate {name} verde ({label})")

        if not failure:
            log("STEP", "4/6 ENDPOINT — publicando logs/endpoint.json")
            pids = {name: proc.pid for name, proc, _, _ in running}
            if reuse_bridge:
                pids["sim-bridge (reutilizado)"] = reuse_bridge[1]
            write_endpoint({
                "pid": os.getpid(),
                "started_utc": utc_now(),
                "mode": "replay" if args.replay else "live",
                "hud": f"http://127.0.0.1:{hud_port}",
                "websocket": f"ws://127.0.0.1:{relay_port}/sim",
                "bridge_ws": f"ws://127.0.0.1:{bridge_port}/sim",
                "ingest": ingest_url,
                "health": health_url,
                "kneeboard_paths": ["/weather", "/traffic", "/sdr", "/basemap", "/sources"],
                "governance_publisher": "source-kernel" if usar_kernel else "servicos+runtime",
                "services": pids,
            })
            log("OK", f"HUD em http://127.0.0.1:{hud_port} | WS em ws://127.0.0.1:{relay_port}/sim")

            log("STEP", "5/6 SUPERVISE — fail-fast; Ctrl+C encerra tudo")
            if usar_kernel:
                def kernel_publicou() -> bool:
                    data = http_json(health_url) or {}
                    return (data.get("published") or {}).get("sources.health", 0) > 0

                if not wait_until("source-kernel (governanca)", kernel_publicou, 15.0, interval=1.0):
                    log("WARN", "source-kernel nao publicou sources.health em 15s; governanca pode estar incompleta.")
            # Serviços externos publicam mesmo degradados; esperamos o primeiro envelope
            # de cada tópico, mas não derrubamos a stack se a internet estiver offline.
            def all_published() -> bool:
                data = http_json(health_url) or {}
                published = data.get("published", {}) if isinstance(data, dict) else {}
                return all(published.get(topic, 0) > 0 for topic in SERVICE_TOPICS.values())

            if not wait_until("serviços", all_published, 25.0, interval=1.0):
                log("WARN", "serviços externos não publicaram em 25s (podem estar degradados/offline).")

            while not _STOP_REQUESTED:
                if STOP_FILE.exists():
                    try:
                        requested = json.loads(STOP_FILE.read_text(encoding="utf-8")).get("pid")
                    except (json.JSONDecodeError, OSError):
                        requested = None
                    if requested == os.getpid():
                        _STOP_REQUESTED = True
                        break
                for name, proc, _, _ in running:
                    code = proc.poll()
                    if code is not None:
                        failure = f"{name} encerrou inesperadamente (exit {code})."
                        break
                if failure:
                    break
                time.sleep(1.0)
    except KeyboardInterrupt:
        _STOP_REQUESTED = True
    finally:
        shutdown(running, "solicitado pelo operador" if _STOP_REQUESTED and not failure else (failure or "concluído"))

    return 1 if failure else 0


if __name__ == "__main__":
    raise SystemExit(main())
