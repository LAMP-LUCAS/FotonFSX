set shell := ["powershell.exe", "-NoProfile", "-Command"]

# Mostra comandos recomendados e como iniciar a stack com segurança.
default:
    @just help

help:
    @Write-Host ""
    @Write-Host "FotonFSX - comandos principais" -ForegroundColor Cyan
    @Write-Host ""
    @Write-Host "  INICIO RAPIDO (recomendado)" -ForegroundColor Green
    @Write-Host "    just up              Sobe a stack completa com preflight, health gates e endpoint negociado"
    @Write-Host "    just up-replay       Sobe a stack sem FSX (replay deterministico)"
    @Write-Host "    just up-status       Mostra PIDs/URLs/health da stack ativa"
    @Write-Host ""
    @Write-Host "  DESENVOLVIMENTO" -ForegroundColor Green
    @Write-Host "    just bootstrap       Instala/valida ambiente local"
    @Write-Host "    just validate        Valida contratos JSON Schema"
    @Write-Host "    just audit-check     Auditoria de contratos Onda 0"
    @Write-Host "    just test-hud        Testes unitarios + E2E do HUD"
    @Write-Host "    just wave-check      Gate completo da onda"
    @Write-Host ""
    @Write-Host "  DIAGNOSTICO" -ForegroundColor Green
    @Write-Host "    just doctor          Valida stream local por ~20s"
    @Write-Host "    just status          git status --porcelain"
    @Write-Host ""
    @Write-Host "  LEGADO / PARCIAL (evite para uso diario)" -ForegroundColor Yellow
    @Write-Host "    just stack           DELEGADO a 'just up' (mantido por compatibilidade)"
    @Write-Host "    just stack-replay    DELEGADO a 'just up-replay'"
    @Write-Host "    just bridge          Sobe somente o sim-bridge (sem relay/HUD/servicos)"
    @Write-Host "    just hud             Serve somente o HUD estatico (sem WS/relay)"
    @Write-Host ""
    @Write-Host "  Docs: docs/04-desenvolvimento/stack-up.md" -ForegroundColor DarkGray
    @Write-Host ""

bootstrap:
    @.\scripts\bootstrap.ps1

check-env:
    @just --version; dotnet --list-sdks; git --version; git lfs version

validate:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe scripts/validate_contracts.py } else { & python scripts/validate_contracts.py }

audit-check:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe scripts/audit_checklist.py } else { & python scripts/audit_checklist.py }

test-t0:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe -m pytest tests/t0 -q } else { & python -m pytest tests/t0 -q }

test-t1:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe -m pytest tests/t1 -q } else { & python -m pytest tests/t1 -q }

test-t2:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe -m pytest tests/t2 -q } else { & python -m pytest tests/t2 -q }

test-hud:
    @node --test packages/companion-hud/tests/unit/*.test.mjs; $env:NO_PROXY="127.0.0.1,localhost"; if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe -m pytest packages/companion-hud/tests/e2e -v } else { & python -m pytest packages/companion-hud/tests/e2e -v }

test-t3-manual:
    @Write-Host "test-t3-manual: execução manual (conforme guards.md)" -ForegroundColor Yellow

wave-check:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe scripts/wave_check.py } else { & python scripts/wave_check.py }

bridge:
    @dotnet run -c Release --project packages/sim-bridge/sim-bridge.csproj -- --rate 2 --ws-port 9001

bridge-live:
    @dotnet run -c Release --project packages/sim-bridge/sim-bridge.csproj -- --rate 2 --ws-port 9001

bridge-replay:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe scripts/bridge_replay.py } else { & python scripts/bridge_replay.py }

hud:
    @python -m http.server 8080 --directory packages/companion-hud

# Compatibilidade: delega para o entrypoint canônico (evita porta/endpoint quebrados do stack.py legado).
stack:
    @Write-Host "[compat] 'just stack' foi descontinuado para uso diario; delegando para 'just up'." -ForegroundColor Yellow
    @just up

stack-replay:
    @Write-Host "[compat] 'just stack-replay' foi descontinuado para uso diario; delegando para 'just up-replay'." -ForegroundColor Yellow
    @just up-replay

# Entrypoint canônico: preflight -> lock -> start ordenado com health gates -> endpoint -> supervisão -> shutdown
up:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe scripts/stack_up.py } else { & python scripts/stack_up.py }

up-replay:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe scripts/stack_up.py --replay recordings/seed-wave0.jsonl } else { & python scripts/stack_up.py --replay recordings/seed-wave0.jsonl }

up-status:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe scripts/stack_up.py --status } else { & python scripts/stack_up.py --status }

cleanup:
    @Write-Host "ATENCAO: isso encerra processos python/dotnet deste host (pode afetar outras tarefas)." -ForegroundColor Yellow
    @Write-Host "Limpando processos órfãos do sim-bridge e hud..." -ForegroundColor Yellow; $orphanDots = Get-Process -Name dotnet -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -eq 'dotnet' }; $orphanPythons = Get-Process -Name python -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -eq 'python' }; if ($orphanDots) { $orphanDots | ForEach-Object { Write-Host "Finalizando dotnet PID $($_.Id) (iniciado em $($_.StartTime))" -ForegroundColor Red; Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue } }; if ($orphanPythons) { $orphanPythons | ForEach-Object { Write-Host "Finalizando python PID $($_.Id) (iniciado em $($_.StartTime))" -ForegroundColor Red; Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue } }; Write-Host "Limpeza concluída." -ForegroundColor Green

stream:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe scripts/stream.py } else { & python scripts/stream.py }

doctor:
    @if (Test-Path .venv\Scripts\python.exe) { & .venv\Scripts\python.exe scripts/validate_stream.py --seconds 20 } else { & python scripts/validate_stream.py --seconds 20 }

demo:
    Start-Process powershell -ArgumentList '-NoProfile', '-Command', 'just hud' -WindowStyle Hidden
    Start-Sleep -Seconds 2; dotnet run -c Release -p:DefineConstants= --project packages/sim-bridge/sim-bridge.csproj -- --replay recordings/synthetic-source.jsonl --ws-port 9001 --record

status:
    @git status --porcelain

commit msg:
    @git commit -m "{{msg}}"

clean:
    @Remove-Item -Recurse -Force .venv, bin, obj, .pytest_cache, __pycache__ -ErrorAction SilentlyContinue
