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

from ...registry import Registry, UnknownName
from .base import Adapter, AdapterError, Emit


def _lazy_entry(registry: Registry[type[Adapter]], ep: metadata.EntryPoint) -> None:
    """An installed adapter is imported when the live file names it, like a built-in one."""
    registry.register_lazy(ep.name, ep.value)


#: Every adapter by the name a live file uses. Each is imported only when it is used.
ADAPTERS: Registry[type[Adapter]] = Registry(
    "live adapter", group="codeatlas.live", on_entry_point=_lazy_entry, tolerant=True
)
for _name, _target in {
    "otlp": "codeatlas.live.adapters.otlp:OtlpReceiver",
    "tail": "codeatlas.live.adapters.tail:LogTail",
    "sim": "codeatlas.live.adapters.demo:Demo",
    "demo": "codeatlas.live.adapters.demo:Demo",
    "tempo": "codeatlas.live.adapters.tempo:Tempo",
    "prometheus": "codeatlas.live.adapters.prometheus:Prometheus",
    "loki": "codeatlas.live.adapters.loki:Loki",
    "sentry": "codeatlas.live.adapters.sentry:Sentry",
    "grafana": "codeatlas.live.adapters.grafana:Grafana",
}.items():
    ADAPTERS.register_lazy(_name, _target)


def names() -> list[str]:
    return sorted(ADAPTERS.names())


def adapter_class(name: str) -> type[Adapter]:
    try:
        return ADAPTERS.get(name)
    except UnknownName:
        known = ", ".join(names())
        raise AdapterError(f"no live adapter called '{name}'. Known: {known}") from None


__all__ = ["ADAPTERS", "Adapter", "AdapterError", "Emit", "adapter_class", "names"]
