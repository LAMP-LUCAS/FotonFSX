"""sdr-stub - pacote read-only da FATIA 1."""

from .core import build_payload, build_state, load_catalog, validate_payload

__all__ = ["build_payload", "build_state", "load_catalog", "validate_payload"]
