"""Grafana Loki: log lines from a LogQL query.

Options:
  url       Loki's HTTP address, e.g. http://localhost:3100 (required)
  query     LogQL stream selector and filters (required), e.g. {service_name=~"api|bot"}
  limit     lines per poll (default 1000)
  format    how to read each line: auto (default), json, regex; see the tail adapter
  pattern   for regex
  interval  seconds between polls (default 5)
  token | user + password, org, headers

Labels name the service (service_name, service, app, job), the logger
(logger, logger_name) and the level (level, detected_level). A line that holds
a stack trace becomes an error placed by its frames.
"""

from __future__ import annotations

from typing import Any

from ..events import Event, level_of
from ..http import get
from .base import Adapter
from .tail import Parser, Record, to_events

SERVICE_LABELS = ("service_name", "service", "app", "application", "job", "container")
LOGGER_LABELS = ("logger", "logger_name", "logger.name", "scope_name")
LEVEL_LABELS = ("level", "detected_level", "severity", "severity_text")


class Loki(Adapter):
    name = "loki"
    signals = frozenset({"log", "error"})
    interval = 5.0

    def configure(self) -> None:
        self.url, self.headers = self.connection()
        self.query = str(self.option("query", required=True))
        self.limit = int(self.option("limit", 1000))
        self.parser = Parser(str(self.option("format", "auto")), self.option("pattern"))
        self.last_ns = 0

    def fetch(
        self, start: float, end: float
    ) -> list[tuple[dict[str, str], int, str, dict[str, Any]]]:
        params = {
            "query": self.query,
            "start": str(int(start * 1e9)),
            "end": str(int(end * 1e9)),
            "limit": self.limit,
            "direction": "forward",
        }
        answer = (
            get(f"{self.url}/loki/api/v1/query_range", params=params, headers=self.headers) or {}
        )
        data = answer.get("data") or {}
        if data.get("resultType") not in (None, "streams"):
            raise RuntimeError("the query must select log lines, not numbers")
        rows = []
        for stream in data.get("result") or []:
            labels = stream.get("stream") or {}
            for value in stream.get("values") or []:
                meta = value[2] if len(value) > 2 and isinstance(value[2], dict) else {}
                rows.append((labels, int(value[0]), str(value[1]), meta))
        rows.sort(key=lambda r: r[1])
        return rows

    def to_events(
        self, labels: dict[str, str], ns: int, line: str, meta: dict[str, Any]
    ) -> list[Event]:
        at = ns / 1e9
        first, *rest = line.split("\n")
        record = self.parser.line(first, at) or Record(at, "info", None, first.strip())
        record.time = at
        record.extra += [r for r in rest if r.strip()]
        meta_flat = (
            {**(meta.get("structuredMetadata") or {}), **(meta.get("parsed") or {})}
            if "structuredMetadata" in meta or "parsed" in meta
            else meta
        )
        merged = {**labels, **{str(k): str(v) for k, v in meta_flat.items()}}
        logger = next((merged[k] for k in LOGGER_LABELS if merged.get(k)), None)
        level = next((merged[k] for k in LEVEL_LABELS if merged.get(k)), None)
        if logger and not record.logger:
            record.logger = logger
        if level and record.level == "info":
            record.level = level_of(level)
        record.trace = record.trace or merged.get("trace_id") or merged.get("traceID")
        service = next((merged[k] for k in SERVICE_LABELS if merged.get(k)), None)
        return to_events(record, service, self.id)

    def poll(self, start: float, end: float) -> list[Event]:
        if self.last_ns:
            start = max(start, self.last_ns / 1e9)
        events: list[Event] = []
        for labels, ns, line, meta in self.fetch(start, end):
            if ns <= self.last_ns:
                continue
            events += self.to_events(labels, ns, line, meta)
            self.last_ns = max(self.last_ns, ns)
        return events

    def backfill(self, start: float, end: float) -> list[Event]:
        events: list[Event] = []
        for labels, ns, line, meta in self.fetch(start, end):
            events += self.to_events(labels, ns, line, meta)
        return events
