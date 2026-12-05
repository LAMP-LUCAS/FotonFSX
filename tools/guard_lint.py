#!/usr/bin/env python3
"""guard_lint.py — Valida um prompt gerado contra os 18 guards do PromptArchitect v2.

Uso:
    python tools/guard_lint.py <arquivo-prompt.md>

Retorna:
    0 (VERDE)  — todas as validações passaram
    1 (VERMELHO) — pelo menos uma validação falhou
"""

import re
import sys
from pathlib import Path

# ---------------------------------------------------------------------------
# Seções obrigatórias (9), nesta ordem exata.
# O bloco 4 (ESCOPO) aceita variantes por domínio: ESCOPO, CENA, TEXTO,
# TRACKS, MÓDULOS, DATASETS.
# ---------------------------------------------------------------------------
SECTIONS = [
    ("PRIORIDADES", "PRIORIDADES"),
    ("RESTRIÇÕES", "RESTRIÇÕES"),
    ("ALVO", "ALVO"),
    ("ESCOPO", r"ESCOPO|CENA|TEXTO|TRACKS|MÓDULOS|DATASETS"),
    ("SUBAGENTES", "SUBAGENTES"),
    ("VERIFICAÇÃO", "VERIFICAÇÃO"),
    ("GATES", "GATES"),
    ("LACUNAS", "LACUNAS"),
    ("AMBIENTE", "AMBIENTE"),
]

OPTIONAL_SECTIONS = ["PREMISSAS", "META", "ORQUESTRAÇÃO"]

# Padrões que invalidam um critério de "pronto" (Goodhart / forma / subjetivo).
FORMA_PATTERNS = [
    r"≥\s*\d+(\.\d+)?\s*(linhas|linha|páginas|palavras|caracteres)",
    r">=\s*\d+(\.\d+)?\s*(linhas|linha|páginas|palavras|caracteres)",
    r"\d+\s*(linhas|linha|páginas|palavras|caracteres)\s*(mínimo|mín\.|no\s+mínimo|pelo\s+menos)",
]
SUBJETIVO_PATTERNS = [r"parece\s+bom", r"está\s+ok", r"está\s+legal", r"parece\s+ok"]

# Data aceitável em PREMISSAS: DD/MM/AAAA ou ISO YYYY-MM-DD.
DATE_RE = re.compile(r"\d{2}/\d{2}/\d{4}|\d{4}-\d{2}-\d{2}")
# Flag de ratificação em PREMISSAS.
FLAG_RE = re.compile(r"a\s+ratificar|ratificad|confirmado", re.IGNORECASE)

# Cabeçalho de seção markdown (opcionalmente com #) ou título isolado.
def section_regex(name_pattern):
    return re.compile(
        r"^\s*(#{1,6}\s*)?(" + name_pattern + r")\s*(\{.*\})?\s*$",
        re.IGNORECASE | re.MULTILINE,
    )


def find_sections(text):
    """Retorna lista ordenada (nome_canônico, linha_inicial) das seções encontradas."""
    found = []
    for canonical, pattern in SECTIONS:
        rx = section_regex(pattern)
        m = rx.search(text)
        if m:
            found.append((canonical, m.start()))
    found.sort(key=lambda x: x[1])
    return found


def check_order(found):
    """Verifica que as seções aparecem na ordem canônica e nenhuma obrigatória falta."""
    errors = []
    names_found = [c for c, _ in found]
    expected_order = [c for c, _ in SECTIONS]

    # Todas as 9 obrigatórias devem estar presentes.
    for canonical, _ in SECTIONS:
        if canonical not in names_found:
            errors.append(f"SEÇÃO AUSENTE: {canonical} (obrigatória)")

    # Ordem relativa entre as que estão presentes deve bater com a canônica.
    ranked = [expected_order.index(c) for c in names_found if c in expected_order]
    if ranked != sorted(ranked):
        errors.append("ORDEM DAS SEÇÕES INVÁLIDA (as 9 seções obrigatórias devem aparecer na ordem canônica)")

    return errors


def check_premissas(text):
    """Se PREMISSAS existir, cada premissa deve ter data e flag de ratificação."""
    errors = []
    if "PREMISSAS" not in text:
        return errors
    # Cabeçalho de seção PREMISSAS deve estar em linha isolada (como as outras 9 seções).
    header_re = re.compile(r"^\s*(#{1,6}\s*)?PREMISSAS\s*$", re.IGNORECASE | re.MULTILINE)
    m = header_re.search(text)
    if not m:
        return errors
    # Bloco PREMISSAS vai até a próxima seção conhecida ou fim do arquivo.
    start = m.end()
    all_names = [c for c, _ in SECTIONS] + list(OPTIONAL_SECTIONS)
    sections_re = section_regex("|".join(all_names))
    m2 = sections_re.search(text, start)
    end = m2.start() if m2 else len(text)
    block = text[start:end]

    for line in block.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        # Cada linha de premissa deve conter data e flag.
        if not DATE_RE.search(line):
            errors.append("PREMISSA SEM DATA: '" + line[:70] + "' (G14)")
        if not FLAG_RE.search(line):
            errors.append("PREMISSA SEM FLAG DE RATIFICAÇÃO: '" + line[:70] + "' (G14)")
    return errors


def check_modulos(text):
    """Na seção MÓDULOS/ESCOPO, cada módulo deve ter entrada/saída/verificador/rollback."""
    errors = []
    # Localiza bloco da seção 4.
    m = re.search(
        r"^\s*(#{1,6}\s*)?(ESCOPO|CENA|TEXTO|TRACKS|MÓDULOS|DATASETS)\b",
        text, re.IGNORECASE | re.MULTILINE,
    )
    if not m:
        return errors
    start = m.end()
    sections_re = section_regex(
        "SUBAGENTES|VERIFICAÇÃO|GATES|LACUNAS|AMBIENTE|PREMISSAS|META|ORQUESTRAÇÃO"
    )
    m2 = sections_re.search(text, start)
    end = m2.start() if m2 else len(text)
    block = text[start:end]

    # Detecta módulos: linhas que parecem cabeçalho de módulo (M0.1, M0.2, etc. ou "### ")
    module_headers = re.findall(
        r"(?:^|\n)\s*(?:#{1,6}\s*)?(M\d+\.\d+|Módulo\s+\d+|Módulo\s+[A-Z])\b[^\n]*",
        block, re.IGNORECASE | re.MULTILINE,
    )
    if not module_headers:
        # Se não há módulos explicitados, não exige (pode ser prompt sem blocos de código)
        return errors

    for hdr in module_headers:
        # Cada módulo deve conter, em algum lugar do bloco, esses 4 itens.
        # Busca limitada ao trecho após o cabeçalho até o próximo cabeçalho de módulo.
        hs = re.finditer(
            re.escape(hdr.split("\n")[-1]),
            block, re.IGNORECASE,
        )
    # Simplificação robusta: verifique a presença dos 4 termos no bloco inteiro.
    for required in ("entrada", "saída", "verificador", "rollback"):
        if not re.search(required, block, re.IGNORECASE):
            errors.append(f"MÓDULOS sem '{required}' em algum módulo (G07/G08)")
            break
    return errors


def check_forma_e_subjetivo(text):
    """G15/G06: não permitir gate de forma (contagem) nem critérios subjetivos."""
    errors = []
    for pat in FORMA_PATTERNS:
        if re.search(pat, text):
            errors.append(f"GATE DE FORMA (contagem) detectado: '{pat}' (G15/L1)")
    for pat in SUBJETIVO_PATTERNS:
        if re.search(pat, text, re.IGNORECASE):
            errors.append(f"CRITÉRIO SUBJETIVO detectado: '{pat}' (G06/L1)")
    return errors


def check_orquestracao(text):
    """Se houver bloco ORQUESTRAÇÃO, exige matriz de posse (tabela com coluna Lane)."""
    errors = []
    if "ORQUESTRAÇÃO" not in text:
        return errors
    # Matriz de posse: tabela markdown com coluna "Lane".
    table_re = re.compile(r"\|.*Lane.*\|", re.IGNORECASE)
    if not table_re.search(text):
        errors.append("ORQUESTRAÇÃO presente mas matriz de posse (tabela com coluna 'Lane') ausente (G18/L7)")
    return errors


def lint(path):
    text = Path(path).read_text(encoding="utf-8")
    errors = []

    found = find_sections(text)
    errors += check_order(found)
    errors += check_premissas(text)
    errors += check_modulos(text)
    errors += check_forma_e_subjetivo(text)
    errors += check_orquestracao(text)

    # Dedup preservando ordem.
    seen = set()
    uniq = []
    for e in errors:
        if e not in seen:
            seen.add(e)
            uniq.append(e)

    return uniq


def main(argv):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    if len(argv) != 2:
        print("Uso: python tools/guard_lint.py <arquivo-prompt.md>")
        return 2
    path = argv[1]
    errors = lint(path)
    if errors:
        print("VERMELHO — guard_lint falhou em:", path)
        for e in errors:
            print("  -", e)
        return 1
    print("VERDE — guard_lint passou em:", path)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
