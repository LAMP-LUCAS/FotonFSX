"""weather-svc - pacote read-only da FATIA 1."""

from .core import WeatherSources, build_state, envelope, publish

__all__ = ["WeatherSources", "build_state", "envelope", "publish"]
