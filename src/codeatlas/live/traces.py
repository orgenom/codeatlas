"""Recent traces, kept small, for replaying a flow with real timing and for checking flows.

A trace is reduced to its placed spans: which entity, when, for how long, and
whether it failed. Matching a trace to a flow asks whether the flow's stations
appear in the trace in the same order. A station counts when the trace touched
it or anything inside it, or the thing it sits in.
"""

from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any


@dataclass
class TraceSpan:
    span_id: str
    parent_id: str | None
    entity: str | None
    name: str
    start: float
    duration_ms: float
    error: bool
    service: str | None


@dataclass
class Trace:
    trace_id: str
    spans: list[TraceSpan] = field(default_factory=list)
    updated: float = 0.0

    @property
    def start(self) -> float:
        return min((s.start for s in self.spans), default=0.0)

    @property
    def duration_ms(self) -> float:
        if not self.spans:
            return 0.0
        end = max(s.start + s.duration_ms / 1000 for s in self.spans)
        return round((end - self.start) * 1000, 2)

    @property
    def error(self) -> bool:
        return any(s.error for s in self.spans)

    def to_dict(self) -> dict[str, Any]:
        start = self.start
        return {
            "id": self.trace_id,
            "start": round(start, 3),
            "duration_ms": self.duration_ms,
            "error": self.error,
            "spans": [
                {
                    "id": s.span_id,
                    "parent": s.parent_id,
                    "entity": s.entity,
                    "name": s.name,
                    "offset_ms": round((s.start - start) * 1000, 2),
                    "duration_ms": round(s.duration_ms, 2),
                    "error": s.error,
                    "service": s.service,
                }
                for s in sorted(self.spans, key=lambda s: s.start)
            ],
        }


class TraceStore:
    def __init__(self, keep: int = 500, spans_per_trace: int = 500) -> None:
        self.traces: OrderedDict[str, Trace] = OrderedDict()
        self.keep = keep
        self.spans_per_trace = spans_per_trace

    def add(self, trace_id: str, span: TraceSpan, now: float) -> None:
        trace = self.traces.get(trace_id)
        if trace is None:
            trace = self.traces[trace_id] = Trace(trace_id)
            while len(self.traces) > self.keep:
                self.traces.popitem(last=False)
        else:
            self.traces.move_to_end(trace_id)
        if len(trace.spans) < self.spans_per_trace:
            trace.spans.append(span)
        trace.updated = now

    def get(self, trace_id: str) -> Trace | None:
        return self.traces.get(trace_id)

    def recent(self) -> list[Trace]:
        return list(reversed(self.traces.values()))


Related = Any  # a callable (a, b) -> bool: a is b, or one sits inside the other


def follow(
    steps: list[str], trace: Trace, related: Related
) -> tuple[int, list[dict[str, Any] | None]]:
    """How many of a flow's steps the trace visits in order, and the span that matched each step.

    Greedy in time order: each step takes the first span after the previous
    step's span whose entity is that step's station or related to it.
    """
    ordered = sorted((s for s in trace.spans if s.entity), key=lambda s: s.start)
    start = trace.start
    matched: list[dict[str, Any] | None] = []
    at = 0
    hits = 0
    for station in steps:
        found = None
        for i in range(at, len(ordered)):
            if related(station, ordered[i].entity):
                found = i
                break
        if found is None:
            matched.append(None)
            continue
        span = ordered[found]
        matched.append(
            {
                "entity": span.entity,
                "name": span.name,
                "offset_ms": round((span.start - start) * 1000, 2),
                "duration_ms": round(span.duration_ms, 2),
                "error": span.error,
            }
        )
        hits += 1
        at = found + 1
    return hits, matched


def conformance(steps: list[str], traces: list[Trace], related: Related) -> dict[str, Any]:
    """Of the traces that reach the flow's first station, the share that follow every step in "
    "order."""
    if not steps:
        return {"reached": 0, "followed": 0, "share": None, "partial": 0}
    reached = followed = partial = 0
    for trace in traces:
        if not any(s.entity and related(steps[0], s.entity) for s in trace.spans):
            continue
        reached += 1
        hits, _ = follow(steps, trace, related)
        if hits == len(steps):
            followed += 1
        elif hits > 1:
            partial += 1
    return {
        "reached": reached,
        "followed": followed,
        "partial": partial,
        "share": round(followed / reached, 3) if reached else None,
    }
