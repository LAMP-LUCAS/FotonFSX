# scripts/bootstrap.ps1
# Plêiades FSX — Bootstrap reproduzível (Onda 0)
# Uso: .\scripts\bootstrap.ps1 [-SkipInstall] [-Force]

[CmdletBinding()]
param(
    [switch]$SkipInstall,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$repoRoot = Resolve-Path (Join-Path $scriptDir '..')

Write-Host "=== Plêiades FSX — Bootstrap reproduzível ===" -ForegroundColor Cyan
Write-Host "Repositório: $repoRoot`n"

function Test-Comando($nome) {
    return (Get-Command $nome -ErrorAction SilentlyContinue) -ne $null
}

function Instalar-Winget {
    param(
        [string]$Nome,
        [string]$Id,
        [switch]$X86,
        [switch]$Critico
    )
    if (-not $Force -and (Test-Comando $Nome)) {
        Write-Host "[OK] $Nome já instalado." -ForegroundColor Green
        return $true
    }
    if ($SkipInstall) {
        Write-Warning "[SKIP] $Nome não encontrado (-SkipInstall)."
        return $false
    }
    $argumentos = @("install", $Id, "--accept-source-agreements", "--accept-package-agreements")
    if ($X86) {
        $argumentos += @("--architecture", "x86")
    }
    Write-Host "[INSTALANDO] $Nome ($Id)..." -ForegroundColor Yellow
    & winget @argumentos
    $instalado = Test-Comando $Nome
    if (-not $instalado -and $Critico) {
        Write-Error "Falha ao instalar a ferramenta crítica: $Nome"
        exit 1
    }
    if ($instalado) {
        Write-Host "[OK] $Nome instalado." -ForegroundColor Green
    } else {
        Write-Warning "[AVISO] $Nome não pôde ser confirmado após instalação."
    }
    return $instalado
}

# --- 1. Ferramentas via winget ---
if (-not $SkipInstall) {
    Instalar-Winget -Nome "just" -Id "casey.just" -Critico
    Instalar-Winget -Nome "git" -Id "Git.Git" -Critico
    Instalar-Winget -Nome "git lfs" -Id "GitHub.GitLFS"
    Instalar-Winget -Nome "dotnet" -Id "Microsoft.DotNet.SDK.8" -X86
    Instalar-Winget -Nome "python" -Id "Python.Python.3.12" -Critico
}

# --- 2. Git + Git LFS no repositório ---
Push-Location $repoRoot

if (-not (Test-Path ".git")) {
    Write-Host "[GIT] git init ..." -ForegroundColor Yellow
    git init
}
if (-not (Test-Path ".git\config")) {
    Write-Error "git init falhou."
    exit 1
}

Write-Host "[GIT LFS] git lfs install ..." -ForegroundColor Yellow
git lfs install | Out-Null

Write-Host "[GIT LFS] rastreando demos/*.mp4 ..." -ForegroundColor Yellow
git lfs track "demos/*.mp4" | Out-Null

# --- 3. Ambiente virtual Python + dependências ---
$venv = Join-Path $repoRoot ".venv"
$venvPython = Join-Path $venv "Scripts\python.exe"
if (-not (Test-Path $venvPython) -or $Force) {
    Write-Host "[PYTHON] criando .venv ..." -ForegroundColor Yellow
    python -m venv .venv
}
if (-not (Test-Path $venvPython)) {
    Write-Error "Não foi possível criar o .venv."
    exit 1
}

Write-Host "[PIP] instalando jsonschema pytest ..." -ForegroundColor Yellow
& $venvPython -m pip install --upgrade pip jsonschema pytest | Out-Null

# --- 4. Validação final com just ---
Write-Host "[VALIDATE] executando 'just validate' ..." -ForegroundColor Yellow
& just validate
$exitCode = $LASTEXITCODE

Pop-Location

if ($exitCode -eq 0) {
    Write-Host "`n=== Bootstrap concluído com sucesso ===" -ForegroundColor Green
    exit 0
}
Write-Error "`n=== Bootstrap FALHOU na validação de contratos (exit $exitCode) ==="
exit $exitCode
