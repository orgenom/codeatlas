"""Grafana Tempo: find recent traces with TraceQL, then read each one whole.

Options:
  url        Tempo's HTTP address, e.g. http://localhost:3200 (required)
  query      TraceQL for which traces to read (default "{}", any trace)
  limit      traces to read each poll (default 30)
  interval   seconds between polls (default 10)
  token | user + password, org, headers   see docs/live.md

Search finds trace ids; each new id is then read with /api/traces/<id>, which
answers OTLP JSON (older Tempo says ``batches`` and
``instrumentationLibrarySpans``; both are accepted).
"""

from __future__ import annotations

from collections import OrderedDict
from typing import Any

from ..events import Event
from ..http import get
from ..otlp import spans
from .base import Adapter


def normalise_trace(data: Any) -> dict[str, Any]:
    """Any of Tempo's trace answers as one OTLP ``{"resourceSpans": [...]}``."""
    if not isinstance(data, dict):
        return {"resourceSpans": []}
    if "trace" in data and isinstance(data["trace"], dict):
        data = data["trace"]
    batches = data.get("resourceSpans") or data.get("batches") or data.get("resource_spans") or []
    for rs in batches:
        if "scopeSpans" not in rs and "instrumentationLibrarySpans" in rs:
            rs["scopeSpans"] = [
                {"scope": ils.get("instrumentationLibrary") or {}, "spans": ils.get("spans", [])}
                for ils in rs["instrumentationLibrarySpans"]
            ]
    return {"resourceSpans": batches}


class Tempo(Adapter):
    name = "tempo"
    signals = frozenset({"span", "error"})
    interval = 10.0

    def configure(self) -> None:
        self.url, self.headers = self.connection()
        self.query = str(self.option("query", "{}"))
        self.limit = int(self.option("limit", 30))
        self.seen: OrderedDict[str, None] = OrderedDict()

    def search(self, start: float, end: float) -> list[str]:
        params = {
            "q": self.query,
            "start": int(start),
            "end": max(int(end), int(start) + 1),
            "limit": self.limit,
        }
        answer = get(f"{self.url}/api/search", params=params, headers=self.headers) or {}
        return [
            str(t.get("traceID") or t.get("traceId"))
            for t in answer.get("traces") or []
            if t.get("traceID") or t.get("traceId")
        ]

    def read(self, trace_id: str) -> list[Event]:
        data = get(
            f"{self.url}/api/traces/{trace_id}",
            headers={**self.headers, "Accept": "application/json"},
        )
        return list(spans(normalise_trace(data), source=self.id))

    def poll(self, start: float, end: float) -> list[Event]:
        events: list[Event] = []
        for trace_id in self.search(start, end):
            if trace_id in self.seen:
                continue
            self.seen[trace_id] = None
            while len(self.seen) > 5000:
                self.seen.popitem(last=False)
            events += self.read(trace_id)
        return events

    def backfill(self, start: float, end: float) -> list[Event]:
        events: list[Event] = []
        for trace_id in self.search(start, end):
            events += self.read(trace_id)
        return events
