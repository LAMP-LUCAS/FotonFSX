"""Testes de argumentos do stack_up.py: --with-kernel ligado por default (Q5)."""

from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "scripts"))

import stack_up  # noqa: E402


def parse(args):
    return stack_up.build_parser().parse_args(args)


def test_with_kernel_ligado_por_default():
    assert stack_up.resolver_uso_kernel(parse([])) is True


def test_no_kernel_desliga():
    assert stack_up.resolver_uso_kernel(parse(["--no-kernel"])) is False


def test_with_kernel_explicit_permanece_ligado():
    assert stack_up.resolver_uso_kernel(parse(["--with-kernel"])) is True


def test_no_kernel_sobrescreve_with_kernel():
    assert stack_up.resolver_uso_kernel(parse(["--with-kernel", "--no-kernel"])) is False


def test_env_foton_with_kernel_0_desliga():
    env = dict(os.environ, FOTON_WITH_KERNEL="0")
    assert stack_up.resolver_uso_kernel(parse([]), env=env) is False


def test_env_foton_with_kernel_false_desliga():
    env = dict(os.environ, FOTON_WITH_KERNEL="false")
    assert stack_up.resolver_uso_kernel(parse([]), env=env) is False


def test_env_foton_with_kernel_nao_desliga_por_si_somente():
    env = dict(os.environ, FOTON_WITH_KERNEL="1")
    assert stack_up.resolver_uso_kernel(parse([]), env=env) is True


def test_kernel_available_retorna_tupla():
    ok, detalhe = stack_up.kernel_available()
    assert isinstance(ok, bool)
    assert isinstance(detalhe, str)
    if ok:
        assert detalhe  # caminho do node
