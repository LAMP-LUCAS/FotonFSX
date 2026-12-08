"""Semantica comum dos contratos de governanca de fontes (Lane R, Q2 hibrido).

Dono das regras: relay + servicos Python. O source-kernel publica os envelopes;
aqui eles sao validados, armazenados e aplicados. Regras de ouro:

- um dono por capability: kernel publica governanca (type/instance/health/quota/
  payload/probe/config por `instance_id`); servicos publicam dominio
  (weather.state / traffic.state / sdr.monitor) e saude da PROPRIA instancia.
- nenhum segredo e lido, logado, publicado ou devolvido por este modulo.
- todo dado e read-only em relacao ao simulador (Onda 0).
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlparse
from urllib.request import urlopen

# Topicos de governanca aceitos na ingestao (allowlist). O dominio permanece
# com os servicos; estes topicos sao de propriedade do kernel/relay.
GOVERNANCE_TOPICS = (
    "source.type",
    "source.instance",
    "sources.health",
    "quota.event",
    "source.payload",
    "source.probe",
    "source.config",
)

# Chaves que nunca entram em params efetivos (BYOK/vault/secretRef).
SENSITIVE_HINTS = (
    "secret",
    "password",
    "passwd",
    "token",
    "api_key",
    "apikey",
    "authorization",
    "credential",
    "client_secret",
    "private_key",
)

SECRET_PATTERNS = (
    re.compile(r"\bbearer\s+[A-Za-z0-9\-._~+/]{8,}=*", re.IGNORECASE),
    re.compile(r"\bclient_secret\b", re.IGNORECASE),
    re.compile(r"\b(?:api[_-]?key|token|password)\s*[:=]\s*[\"']?[A-Za-z0-9\-._~+/]{12,}", re.IGNORECASE),
)

# Params que os servicos Python sabem aplicar (whitelist; evita campo arbitrario).
APPLYABLE_PARAMS = (
    "station",
    "lat",
    "lon",
    "radius_nm",
    "interval",
    "poll_s",
    "timeout",
    "primary_url",
    "fallback_url",
    "opensky_url",
    "dump1090_url",
    "catalog",
    "instance_id",
    "type_id",
    "config_hash",
)
PARAM_ALIASES = {"poll_s": "interval", "poll_s_seconds": "interval"}

_HASH_RE = re.compile(r"^[0-9a-f]{8,64}$")

# Canonical JSON idêntico ao do kernel (JSON.stringify default: chaves em ordem
# de inserção, separadores compactos, não-ASCII escapado como \uXXXX — espelha
# charCodeAt do JS no fnv1a).
def stable_json(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=True, separators=(",", ":"))


def fnv1a_hex(text: str) -> str:
    """FNV-1a 32-bit idêntico ao `fnv1a` do source-kernel (util.mjs).

    Retorna hexadecimal sem padding (ex.: "1a2b3c4d"), igual ao kernel.
    """
    h = 2166136261
    for ch in text:
        h ^= ord(ch)
        h = (h * 16777619) & 0xFFFFFFFF
    return format(h, "x")


def config_hash_for_params(type_id: str, params: dict, secret_ref: str | None = None) -> str:
    """config_hash compatível com o kernel (catalog.mjs applyInstanceConfig).

    kernel: fnv1a(stableJson({ type_hash, params, secretRef })). Aqui o
    type_id é usado como type_hash quando o tipo do kernel não está disponível
    no relay, preservando determinismo e colisão baixa.
    """
    canonico = stable_json({"type_id": type_id, "params": params or {}, "secretRef": secret_ref})
    return fnv1a_hex(canonico)


def sanitize_config_params(params: dict) -> tuple[dict, list[str]]:
    """Remove chaves sensíveis de params e lista os campos redigidos.

    Nunca expõe valores de segredo; apenas remove a chave e a registra em
    redacted_fields. Usado pelos endpoints de config do relay.
    """
    sanitized: dict = {}
    redacted: list[str] = []
    if not isinstance(params, dict):
        return sanitized, redacted
    for chave, valor in params.items():
        if any(hint in chave.lower() for hint in SENSITIVE_HINTS) or has_secret_material(valor):
            redacted.append(chave)
            continue
        sanitized[chave] = valor
    return sanitized, redacted


def make_series_payload(
    instance_id: str,
    type_id: str,
    payload_sanitizado: dict,
    provenance: dict | None = None,
    latency_ms: float | None = None,
    redacted_fields: list[str] | None = None,
) -> dict:
    """Constrói o payload de source.series.v1 (tabela source_series do kernel)."""
    prov = dict(provenance or {})
    prov.setdefault("source", "source-kernel")
    prov.setdefault("contract", "source.series.v1")
    return {
        "version": "v1",
        "type": "source.series.v1",
        "ts_utc": utc_now_iso(),
        "instance_id": instance_id,
        "type_id": type_id,
        "payload_sanitizado": payload_sanitizado,
        "provenance": prov,
        "latency_ms": latency_ms,
        "redacted_fields": redacted_fields if isinstance(redacted_fields, list) else [],
    }


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def make_envelope(topic: str, source: str, seq: int, payload: dict) -> dict:
    return {
        "version": "1.0",
        "topic": topic,
        "source": source,
        "seq": int(seq),
        "ts_utc": utc_now_iso(),
        "payload": payload,
    }


def config_hash(params: dict) -> str:
    """Hash estavel (16 hex) dos params efetivos, para auditoria/config_hash."""
    canonico = json.dumps(params, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonico.encode("utf-8")).hexdigest()[:16]


def has_secret_material(value: Any) -> bool:
    """Detecta material sensivel evidente sem nunca o expor."""
    texto = json.dumps(value, ensure_ascii=False, default=str) if not isinstance(value, str) else value
    return any(pattern.search(texto) for pattern in SECRET_PATTERNS)


def validate_common_fields(payload: dict, topic: str) -> None:
    """Validacao semantica complementar ao JSON Schema (G09: anti-invencao)."""
    if not isinstance(payload, dict):
        raise ValueError("payload de governanca precisa ser objeto")
    if payload.get("version") != "v1":
        raise ValueError("payload.version deve ser 'v1'")
    tipo = payload.get("type")
    if tipo != f"{topic}.v1":
        raise ValueError(f"payload.type deve ser '{topic}.v1'")

    ident = payload.get("instance_id") or payload.get("source_id")
    if not isinstance(ident, str) or not ident.strip():
        raise ValueError("payload.instance_id/source_id deve ser string nao vazia")

    for chave in ("type_id", "config_hash", "secretRef"):
        if chave in payload and payload[chave] is not None and not isinstance(payload[chave], str):
            raise ValueError(f"payload.{chave} deve ser string ou null")
    valor_hash = payload.get("config_hash")
    if valor_hash is not None and not _HASH_RE.match(valor_hash):
        raise ValueError("payload.config_hash deve ser hexadecimal (8-64 chars)")

    prov = payload.get("provenance")
    if prov is not None:
        if not isinstance(prov, dict):
            raise ValueError("payload.provenance deve ser objeto")
        if has_secret_material(prov):
            raise ValueError("payload.provenance contem material sensivel")

    redaction = payload.get("redacted_fields")
    if redaction is not None:
        if not isinstance(redaction, list) or any(not isinstance(x, str) for x in redaction):
            raise ValueError("payload.redacted_fields deve ser array de strings")

    params = payload.get("params")
    if params is not None:
        if not isinstance(params, dict):
            raise ValueError("payload.params deve ser objeto")
        for chave in params:
            if any(hint in chave.lower() for hint in SENSITIVE_HINTS):
                raise ValueError("payload.params contem chave sensivel; use secretRef mascarado")
        if has_secret_material(params):
            raise ValueError("payload.params contem material sensivel")

    if has_secret_material(payload):
        raise ValueError("payload de governanca contem material sensivel")


def effective_params(defaults: dict, config: dict | None) -> dict:
    """Aplica params efetivos vindos do topico source.config.v1 sobre os defaults.

    So chaves conhecidas e nao sensiveis sao aceitas. Valores numericos sao
    coeridos ao tipo do default, preservando o contrato do servico.
    """
    result = dict(defaults)
    if not isinstance(config, dict):
        return result
    params = config.get("params")
    if not isinstance(params, dict):
        return result
    for chave, valor in params.items():
        if any(hint in chave.lower() for hint in SENSITIVE_HINTS):
            continue
        alvo = PARAM_ALIASES.get(chave, chave)
        if alvo not in APPLYABLE_PARAMS:
            continue
        result[alvo] = valor
    for chave, default in list(defaults.items()):
        if chave not in result or isinstance(default, bool):
            continue
        if isinstance(default, (int, float)) and not isinstance(result[chave], bool):
            try:
                result[chave] = type(default)(result[chave])
            except (TypeError, ValueError):
                result[chave] = default
        elif isinstance(default, str) and not isinstance(result[chave], str):
            result[chave] = str(result[chave])
    return result


def load_config_file(path: str | Path, instance_id: str) -> dict | None:
    """Fallback de config por arquivo/env (Q6): JSON com configs por instancia."""
    try:
        dados = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if isinstance(dados, list):
        for item in dados:
            if isinstance(item, dict) and item.get("instance_id") == instance_id:
                return item
        return None
    if isinstance(dados, dict):
        configs = dados.get("configs")
        if isinstance(configs, dict):
            return configs.get(instance_id)
        if dados.get("instance_id") == instance_id:
            return dados
    return None


def fetch_config(ingest_base: str, instance_id: str, timeout_s: float = 2.0) -> dict | None:
    """Le a ultima config publicada no relay para a instancia (reload por topico)."""
    base = (ingest_base or "").rstrip("/")
    if not base:
        return None
    url = f"{base}/config/{quote(instance_id, safe='')}"
    try:
        with urlopen(url, timeout=max(0.1, min(float(timeout_s), 5.0))) as resposta:
            return json.loads(resposta.read().decode("utf-8"))
    except Exception:
        return None


def resolve_config(
    ingest_base: str,
    instance_id: str,
    defaults: dict,
    env_var: str | None = None,
    timeout_s: float = 2.0,
) -> dict:
    """Config efetiva: relay (topico) > arquivo/env > defaults da CLI."""
    config = fetch_config(ingest_base, instance_id, timeout_s=timeout_s)
    if config is None and env_var:
        caminho = os.environ.get(env_var)
        if caminho:
            config = load_config_file(caminho, instance_id)
    return effective_params(defaults, config)


def probe_url(url: str, timeout_s: float = 3.0, kernel_probe_url: str | None = None) -> dict:
    """Probe REAL read-only, com timeout/budget. Nao devolve corpo nem headers.

    Quando `kernel_probe_url` esta disponivel, reusa o probe do kernel (dono da
    governanca) e apenas sanitiza a resposta. Budget: timeout em [0.1, 5.0]s.
    """
    resultado = {
        "ok": False,
        "status": None,
        "latency_ms": None,
        "age_s": None,
        "reason": None,
        "via": "kernel" if kernel_probe_url else "relay",
    }
    orcamento = max(0.1, min(float(timeout_s), 5.0))
    try:
        partes = urlparse(url)
        if partes.scheme not in ("http", "https") or not partes.netloc:
            resultado["reason"] = "url invalida (apenas http/https)"
            return resultado
        inicio = time.monotonic()
        if kernel_probe_url:
            alvo = f"{kernel_probe_url.rstrip('/')}?url={quote(url, safe='')}"
        else:
            alvo = url
        with urlopen(alvo, timeout=orcamento) as resposta:
            resultado["status"] = int(getattr(resposta, "status", 0) or 0)
            resultado["ok"] = 200 <= resultado["status"] < 400
        resultado["latency_ms"] = round((time.monotonic() - inicio) * 1000, 1)
        if not resultado["ok"]:
            resultado["reason"] = f"status HTTP {resultado['status']}"
        return resultado
    except Exception as exc:
        resultado["latency_ms"] = round((time.monotonic() - inicio) * 1000, 1)
        resultado["reason"] = f"{type(exc).__name__}: timeout/budget {orcamento}s"
        return resultado


def health_payload(
    instance_id: str,
    type_id: str,
    state: str,
    reason: str | None = None,
    capability: str | None = None,
    degraded: bool = False,
    stale: bool = False,
    latency_ms: float | None = None,
    config_hash_value: str | None = None,
) -> dict:
    """Payload sources.health.v1 da instancia possuida pelo servico."""
    return {
        "version": "v1",
        "type": "sources.health.v1",
        "ts_utc": utc_now_iso(),
        "source_id": instance_id,
        "instance_id": instance_id,
        "type_id": type_id,
        "config_hash": config_hash_value,
        "capability": capability,
        "chain": [instance_id],
        "active": instance_id,
        "state": state,
        "degraded": degraded,
        "stale": stale,
        "breaker": {"state": "closed", "failures": 0},
        "quota": {"limit": None, "remaining": None, "ratio": None},
        "cache": {"present": not stale, "age_s": None},
        "latency_ms": latency_ms,
        "reason": reason,
        "provenance": {"source": "service-runtime", "contract": "sources.health.v1"},
        "redacted_fields": ["secretRef"],
    }


def quota_payload(
    instance_id: str,
    type_id: str,
    kind: str,
    detail: str | None = None,
    remaining: float | None = None,
    limit: float | None = None,
) -> dict:
    """Payload quota.event.v1 da instancia possuida pelo servico."""
    payload = {
        "version": "v1",
        "type": "quota.event.v1",
        "ts_utc": utc_now_iso(),
        "source_id": instance_id,
        "instance_id": instance_id,
        "type_id": type_id,
        "kind": kind,
        "remaining": remaining,
        "limit": limit,
        "ratio": None if remaining is None or limit is None or not limit else round(remaining / limit, 4),
        "action": "observar",
        "detail": detail,
        "provenance": {"source": "service-runtime", "contract": "quota.event.v1"},
        "redacted_fields": ["secretRef"],
    }
    return payload
