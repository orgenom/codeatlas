"""Adapters: one per monitoring stack. Each turns what it reads into Events.

Built-in adapters are listed here. Others are added through the
``codeatlas.live`` entry point group: the entry point names an Adapter class.

    otlp        receives OpenTelemetry (push)
    tail        follows log files (push)
    sim, demo   simulated traffic along the atlas's own flows, from a sim profile (push)
    tempo       Grafana Tempo trace search (poll)
    prometheus  PromQL queries, span metrics and service graphs (poll)
    loki        LogQL queries (poll)
    sentry      issues and their latest event (poll)
    grafana     Tempo, Loki and Prometheus through Grafana's data source proxy (poll)
"""

from __future__ import annotations

from importlib import metadata

from .base import Adapter, AdapterError, Emit

_BUILTIN = {
    "otlp": ("codeatlas.live.adapters.otlp", "OtlpReceiver"),
    "tail": ("codeatlas.live.adapters.tail", "LogTail"),
    "sim": ("codeatlas.live.adapters.demo", "Demo"),
    "demo": ("codeatlas.live.adapters.demo", "Demo"),
    "tempo": ("codeatlas.live.adapters.tempo", "Tempo"),
    "prometheus": ("codeatlas.live.adapters.prometheus", "Prometheus"),
    "loki": ("codeatlas.live.adapters.loki", "Loki"),
    "sentry": ("codeatlas.live.adapters.sentry", "Sentry"),
    "grafana": ("codeatlas.live.adapters.grafana", "Grafana"),
}


def names() -> list[str]:
    found = set(_BUILTIN)
    try:
        found.update(ep.name for ep in metadata.entry_points(group="codeatlas.live"))
    except Exception:  # noqa: BLE001 - a broken plugin must not stop the built-ins
        pass
    return sorted(found)


def adapter_class(name: str) -> type[Adapter]:
    if name in _BUILTIN:
        import importlib

        module, attr = _BUILTIN[name]
        return getattr(importlib.import_module(module), attr)
    for ep in metadata.entry_points(group="codeatlas.live"):
        if ep.name == name:
            return ep.load()
    raise AdapterError(f"no live adapter called '{name}'. Known: {', '.join(names())}")


__all__ = ["Adapter", "AdapterError", "Emit", "adapter_class", "names"]
