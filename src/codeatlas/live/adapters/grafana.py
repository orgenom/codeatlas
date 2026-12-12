"""Grafana: read Tempo, Loki and Prometheus through Grafana, with one service account token.

Grafana passes calls to a data source on to it, at
``/api/datasources/proxy/uid/<uid>/...``, with the data source's own
credentials. So one token reaches all three, and the backends themselves need
not be reachable from this machine. The Tempo, Loki and Prometheus adapters
do the reading; this one only points them through Grafana.

Options:
  url         Grafana's address, e.g. https://grafana.example.com (required)
  token       a service account token with Viewer role, as env:NAME (required)
  tempo       {"uid"?, ...tempo options}    leave uid out to use the first Tempo data source
  loki        {"uid"?, ...loki options}     needs "query"
  prometheus  {"uid"?, ...prometheus options}
  interval    seconds between polls (default 15)

Give only the ones you want: a missing key leaves that signal out.
"""

from __future__ import annotations

from typing import Any

from ..config import SourceConfig
from ..events import Event
from ..http import get
from .base import Adapter, AdapterError
from .loki import Loki
from .prometheus import Prometheus
from .tempo import Tempo

KINDS = {"tempo": Tempo, "loki": Loki, "prometheus": Prometheus}


class Grafana(Adapter):
    name = "grafana"
    signals = frozenset({"span", "log", "error", "metric"})
    interval = 15.0

    def configure(self) -> None:
        self.url, self.headers = self.connection()
        if "Authorization" not in self.headers:
            raise AdapterError(
                f"source '{self.id}' (grafana) needs 'token' (env:NAME), a service account token"
            )
        self.parts: list[Adapter] = []
        self._sources: list[dict[str, Any]] | None = None
        for kind, cls in KINDS.items():
            if kind not in self.options or self.options[kind] in (None, False):
                continue
            options = self.options[kind]
            if not isinstance(options, dict):
                options = {}
            uid = options.get("uid") or self.find_uid(kind)
            sub_options = {k: v for k, v in options.items() if k != "uid"}
            sub_options["url"] = f"{self.url}/api/datasources/proxy/uid/{uid}"
            sub = cls(SourceConfig(f"{self.id}.{kind}", cls.name, sub_options), **self.context)
            sub.headers = {**sub.headers, **self.headers}  # type: ignore[attr-defined]
            self.parts.append(sub)
        if not self.parts:
            raise AdapterError(
                f"source '{self.id}' (grafana) names none of tempo, loki, prometheus"
            )
        self.signals = frozenset().union(*(p.signals for p in self.parts))  # type: ignore[misc]

    def find_uid(self, kind: str) -> str:
        if self._sources is None:
            self._sources = list(get(f"{self.url}/api/datasources", headers=self.headers) or [])
        for ds in self._sources:
            if ds.get("type") == kind:
                return str(ds["uid"])
        raise AdapterError(f"Grafana has no {kind} data source this token can see")

    def poll(self, start: float, end: float) -> list[Event]:
        events: list[Event] = []
        problems = []
        for part in self.parts:
            try:
                got = part.poll(start, end)
            except Exception as exc:  # noqa: BLE001
                problems.append(f"{part.name}: {exc}")
                continue
            for event in got:
                event.source = self.id
            events += got
        if problems and not events and len(problems) == len(self.parts):
            raise RuntimeError("; ".join(problems)[:300])
        self.message = "; ".join(problems)[:300]
        return events

    def backfill(self, start: float, end: float) -> list[Event]:
        events: list[Event] = []
        for part in self.parts:
            try:
                events += part.backfill(start, end)
            except Exception:  # noqa: BLE001
                continue
        return events
