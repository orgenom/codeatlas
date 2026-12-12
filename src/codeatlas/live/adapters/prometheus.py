"""Prometheus (or Mimir, Thanos, VictoriaMetrics): numbers per thing from PromQL.

With no options beyond ``url`` it reads the metrics the OpenTelemetry
collector's span metrics and service graph connectors write: requests, errors
and p95 per service and span name, and calls between services. Those land on
the map like traces would, as rates instead of single calls.

Options:
  url               the Prometheus HTTP address (required)
  spanmetrics       read span metrics (default true)
  calls_metric      default traces_span_metrics_calls_total
  duration_metric   default traces_span_metrics_duration_milliseconds (a histogram; use
                    traces_span_metrics_duration_seconds for collectors that write seconds)
  servicegraph      read traces_service_graph_request_total (default true)
  queries           more PromQL, each {"query", "name", "entity"?, "unit"?}: every series
                    becomes a gauge called name, placed by its labels (service_name, job,
                    code_filepath ...) or on entity. Use it for disk used and limit, queue
                    depth, coverage, anything with a number.
  window            rate window (default "1m")
  token | user + password, org, headers
"""

from __future__ import annotations

from typing import Any

from ..events import Event
from ..http import get
from .base import Adapter

SERVICE_LABELS = ("service_name", "service", "job", "app", "application")
#: Prometheus label names for the attributes the resolver reads.
LABELS = {
    "span_name": "name",
    "http_route": "http.route",
    "http_method": "http.request.method",
    "code_filepath": "code.file.path",
    "code_file_path": "code.file.path",
    "code_function": "code.function.name",
    "code_function_name": "code.function.name",
    "logger": "logger.name",
    "span_kind": "span.kind",
}


def series_event(labels: dict[str, str], value: float, at: float, name: str, source: str) -> Event:
    service = next((labels[k] for k in SERVICE_LABELS if labels.get(k)), None)
    attrs: dict[str, Any] = {
        LABELS.get(k, k): v
        for k, v in labels.items()
        if k not in SERVICE_LABELS and k != "__name__"
    }
    span_name = attrs.pop("name", None)
    kind = str(attrs.get("span.kind", "")).lower()
    return Event(
        "metric",
        at,
        span_name or name,
        {"service.name": service} if service else {},
        attrs,
        value=value,
        source=source,
        span_kind="client" if "client" in kind else ("producer" if "producer" in kind else None),
    )


class Prometheus(Adapter):
    name = "prometheus"
    signals = frozenset({"metric"})
    interval = 15.0

    def configure(self) -> None:
        self.url, self.headers = self.connection()
        self.window = str(self.option("window", "1m"))
        calls = str(self.option("calls_metric", "traces_span_metrics_calls_total"))
        duration = str(self.option("duration_metric", "traces_span_metrics_duration_milliseconds"))
        scale = 1000.0 if duration.endswith("_seconds") else 1.0
        by = "service_name, span_name, span_kind"
        self.stats: list[tuple[str, str, float]] = []
        if self.option("spanmetrics", True):
            self.stats += [
                ("rate", f"sum by ({by}) (rate({calls}[{self.window}]))", 1.0),
                (
                    "errors",
                    f"sum by ({by}) "
                    f'(rate({calls}{{status_code="STATUS_CODE_ERROR"}}[{self.window}]))',
                    1.0,
                ),
                (
                    "p95_ms",
                    f"histogram_quantile(0.95, sum by (le, {by}) (rate({duration}_bucket[5m])))",
                    scale,
                ),
            ]
        self.graph = bool(self.option("servicegraph", True))
        self.queries = list(self.option("queries") or [])

    def query(self, promql: str, at: float) -> list[tuple[dict[str, str], float]]:
        answer = (
            get(
                f"{self.url}/api/v1/query",
                params={"query": promql, "time": f"{at:.3f}"},
                headers=self.headers,
            )
            or {}
        )
        if answer.get("status") not in (None, "success"):
            raise RuntimeError(answer.get("error") or "query failed")
        out = []
        for row in (answer.get("data") or {}).get("result") or []:
            try:
                value = float(row["value"][1])
            except (KeyError, IndexError, TypeError, ValueError):
                continue
            if value != value:  # NaN: no data in the window
                continue
            out.append((row.get("metric") or {}, value))
        return out

    def poll(self, start: float, end: float) -> list[Event]:
        events: list[Event] = []
        errors: list[str] = []
        for stat, promql, scale in self.stats:
            try:
                rows = self.query(promql, end)
            except Exception as exc:  # noqa: BLE001 - one missing metric must not hide the rest
                errors.append(f"{stat}: {exc}")
                continue
            for labels, value in rows:
                event = series_event(labels, value * scale, end, stat, self.id)
                event.attrs["codeatlas.stat"] = stat
                event.attrs["codeatlas.series"] = "|".join(
                    f"{k}={v}" for k, v in sorted(labels.items())
                )
                events.append(event)
        if self.graph:
            try:
                for labels, value in self.query(
                    f"sum by (client, server) "
                    f"(rate(traces_service_graph_request_total[{self.window}]))",
                    end,
                ):
                    events.append(
                        Event(
                            "metric",
                            end,
                            "codeatlas.edge",
                            {},
                            {
                                "client": labels.get("client"),
                                "server": labels.get("server"),
                                "stat": "rate",
                            },
                            value=value,
                            source=self.id,
                        )
                    )
            except Exception as exc:  # noqa: BLE001
                errors.append(f"service graph: {exc}")
        for q in self.queries:
            try:
                for labels, value in self.query(str(q["query"]), end):
                    event = series_event(labels, value, end, str(q.get("name", "value")), self.id)
                    event.name = str(q.get("name", "value"))
                    if q.get("entity"):
                        event.attrs["codeatlas.entity"] = q["entity"]
                    if q.get("unit"):
                        event.attrs["unit"] = q["unit"]
                    events.append(event)
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{q.get('name', 'query')}: {exc}")
        if errors and not events:
            raise RuntimeError("; ".join(errors)[:300])
        self.message = "; ".join(errors)[:300]
        return events
