set shell := ["powershell.exe", "-NoProfile", "-Command"]

default:
    @just --list

bootstrap:
    @.\scripts\bootstrap.ps1

check-env:
    @just --version; dotnet --list-sdks; git --version; git lfs version

validate:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe scripts/validate_contracts.py } else { & python scripts/validate_contracts.py }

test-t0:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe -m pytest tests/t0 -q } else { & python -m pytest tests/t0 -q }

test-t1:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe -m pytest tests/t1 -q } else { & python -m pytest tests/t1 -q }

test-t2:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe -m pytest tests/t2 -q } else { & python -m pytest tests/t2 -q }

test-t3-manual:
    @Write-Host "test-t3-manual: execução manual (conforme guards.md)" -ForegroundColor Yellow

wave-check:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe scripts/wave_check.py } else { & python scripts/wave_check.py }

bridge:
    @dotnet run --project src\sim-bridge

bridge-replay:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe scripts/bridge_replay.py } else { & python scripts/bridge_replay.py }

hud:
    @python -m http.server 8080 --directory packages/companion-hud

stream:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe scripts/stream.py } else { & python scripts/stream.py }

demo:
    Start-Process powershell -ArgumentList '-NoProfile', '-Command', 'just hud' -WindowStyle Hidden
    Start-Sleep -Seconds 2; dotnet run -c Release -p:DefineConstants= --project packages/sim-bridge/sim-bridge.csproj -- --replay recordings/synthetic-source.jsonl --ws-port 9001 --record

status:
    @git status --porcelain

commit msg:
    @git commit -m "{{msg}}"

clean:
    @Remove-Item -Recurse -Force .venv, bin, obj, .pytest_cache, __pycache__ -ErrorAction SilentlyContinue
