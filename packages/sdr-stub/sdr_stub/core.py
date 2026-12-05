"""sdr-stub - catalogo de streams SDR externos, read-only (M2.3).

Formato ratificado L-W3: URL + metadados de LiveATC / websdr / kiwisdr.
Este modulo NAO demodula, NAO baixa audio e NAO abre conexao com os streams;
apenas le o catalogo local, valida contra `contracts/sdr.monitor.v1.json` e
publica o envelope na ingestao do relay (WS 9001 via 9003).
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import jsonschema

REPO_ROOT = Path(__file__).resolve().parents[3]
CONTRACT_PATH = REPO_ROOT / "contracts" / "sdr.monitor.v1.json"


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def load_contract(path: Path = CONTRACT_PATH) -> dict:
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def load_catalog(path: Path) -> list[dict]:
    """Le e valida cada stream do catalogo. Levanta excecao em qualquer falha."""
    with path.open("r", encoding="utf-8") as fh:
        dados = json.load(fh)
    if not isinstance(dados, dict) or not isinstance(dados.get("streams"), list):
        raise ValueError("catalogo precisa de {'streams': [...]}")

    contrato = load_contract()
    item_schema = contrato["properties"]["streams"]["items"]
    validador = jsonschema.Draft202012Validator(item_schema)
    streams = dados["streams"]
    if not streams:
        raise ValueError("catalogo vazio: nenhum stream disponivel")

    for indice, stream in enumerate(streams):
        erros = sorted(validador.iter_errors(stream), key=lambda e: list(e.path))
        if erros:
            detalhe = "; ".join(
                f"{'/'.join(str(p) for p in e.path) or '(raiz)'}: {e.message}" for e in erros[:3]
            )
            raise ValueError(f"stream {indice} invalido contra sdr.monitor.v1: {detalhe}")
    return streams


def build_payload(streams: list[dict], degraded: bool = False, reason: str | None = None, stale: bool = False) -> dict:
    providers = {stream.get("provider") for stream in streams}
    source = next(iter(providers)) if len(providers) == 1 else ("catalog" if providers else "none")
    return {
        "source": source,
        "observed_at": utc_now_iso(),
        "degraded": degraded,
        "reason": reason,
        "stale": stale,
        "count": len(streams),
        "streams": streams,
    }


def empty_payload() -> dict:
    return {
        "source": "none",
        "observed_at": utc_now_iso(),
        "degraded": True,
        "reason": "catalogo indisponivel e sem ultimo catalogo conhecido",
        "stale": True,
        "count": 0,
        "streams": [],
    }


def build_state(catalog_path: Path, last: dict | None = None) -> dict:
    """Um ciclo: catalogo -> decisao explicita (ok / degradada / ausente)."""
    try:
        streams = load_catalog(catalog_path)
        return build_payload(streams, degraded=False, reason=None, stale=False)
    except Exception as exc:
        motivo = f"catalogo {catalog_path.name}: {type(exc).__name__}: {exc}"[:500]
        if last is not None:
            payload = dict(last)
            payload.update({"degraded": True, "stale": True, "reason": motivo})
            return payload
        payload = empty_payload()
        payload["reason"] = motivo
        return payload


def validate_payload(payload: dict) -> None:
    """Garante que o que sai valida contra o contrato publicado."""
    jsonschema.Draft202012Validator(load_contract()).validate(payload)
