# Guia de Setup: FSX:SE + Host Alvo 12 GB (Bootstrap)

Este guia prepara o ambiente Windows 64-bit para desenvolver e rodar o **Plêiades FSX** sem onerar o simulador de 32-bit.

> **Nota sobre RAM (Dev vs Produção):** A máquina de desenvolvimento atual possui **~15,7 GB de RAM**, mas o alvo de produção do projeto é **12 GB de RAM** (`PR04`). Todos os testes de orçamento (`A04`) validam os tetos contra o cenário restrito de **12 GB** (`<= 512 MB` na Onda 0; `<= 4 GB` na Onda 3), enquanto o desenvolvimento local roda com folga em 15,7 GB.

---

## 1. Bootstrap Obrigatório (Ferramentas)

Execute no PowerShell em `L:\LABORATORIO\FotonFSX`:

```powershell
winget install casey.just
winget install Microsoft.DotNet.SDK.8 --architecture x86
cd L:\LABORATORIO\FotonFSX
git init
git lfs install
git lfs track "demos/*.mp4"
```

### Validação do Bootstrap
Confirme que os 3 comandos abaixo passam antes de iniciar a implementação:

```powershell
just --version                  # Esperado: >= 1.x
dotnet --list-sdks              # Esperado: 8.x em [C:\Program Files (x86)\dotnet\sdk]
git status --porcelain          # Esperado: limpo após commit inicial
```

---

## 2. Pré-requisitos já presentes no ambiente

- **FSX: Steam Edition:** `L:\SteamLibrary\steamapps\common\FSX`
- **SimConnect SDK:** `L:\SteamLibrary\steamapps\common\FSX\SDK\Core Utilities Kit\SimConnect SDK`
- **Python 3.12.7**, **Node v22.19.0**, **Git 2.56**, **Git LFS 3.8.1**

> **Regra `R01`:** Nunca modifique `fsx.exe`, `api.dll` ou arquivos dentro da pasta do Steam/SDK.

---

## 3. Boas Práticas Gratuitas para FSX:SE em 12 GB

1. **Memória (`HIGHMEMFIX`):** No FSX:SE o `/LARGEADDRESSAWARE` (teto de 4 GiB VAS) já vem compilado de fábrica. Não é necessário patch binário.
2. **Gráficos (Freeware externo opcional):** Use **dgVoodoo2** (DX9→DX11/12) fora do repositório (`R02`) para estabilizar *alt-tab* e reduzir pressão de memória gráfica.
3. **Orçamento de RAM em voo (Alvo 12 GB):**
   - Windows 10/11: ~3 GB
   - FSX:SE (32-bit): até 4 GiB
   - Serviços Plêiades Onda 0: `<= 512 MB`
   - Serviços Plêiades Onda 3 (com LLM `<= 3B` fallback): `<= 4 GB`
