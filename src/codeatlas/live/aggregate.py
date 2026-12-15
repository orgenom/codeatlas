"""Rolling windows over placed events: what the page draws.

Every number on the live map is a sum over the last 1, 5 or 15 minutes. Sums
are kept per second and per window, and a second that leaves a window is
subtracted from it, so each tick costs the same whatever the event rate.
Durations go into a fixed log-scale histogram, which gives p50 and p95 to
within a bucket and never grows.
"""

from __future__ import annotations

import time
import zlib
from collections import deque
from dataclasses import dataclass, field
from typing import Any

from .events import MAX_PARTS, OTHER_PART, Event, is_write, part_key, payload_bytes, tokens_of
from .resolve import Placement

WINDOWS = (60, 300, 900)
#: Upper bounds of the duration buckets, in milliseconds. The last is open.
BOUNDS = (1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 30000, float("inf"))
#: count, errors, total ms, then one slot per bucket.
SPAN_SIZE = 3 + len(BOUNDS)
#: info, warn, error. Trace and debug count as info, fatal as error.
LOG_SIZE = 3
#: Most single calls one tick carries to the page. Past it, whole traces are thinned.
CALLS_PER_TICK = 240
LOG_SLOT = {"trace": 0, "debug": 0, "info": 0, "warn": 1, "error": 2, "fatal": 2}
#: Per part of a thing (a route, an endpoint): count, errors, writes.
PART_SIZE = 3
#: Gauges whose attribute splits one name into several: a pool's used and idle connections.
SPLIT_KEYS = ("db.client.connection.state", "db.client.connections.state", "state")


def bucket(ms: float) -> int:
    for i, bound in enumerate(BOUNDS):
        if ms <= bound:
            return i
    return len(BOUNDS) - 1


def quantile(hist: list[float], q: float) -> float | None:
    """The value at quantile ``q``, read off the histogram by interpolating inside a bucket."""
    total = sum(hist)
    if total <= 0:
        return None
    goal = q * total
    seen = 0.0
    for i, n in enumerate(hist):
        if n and seen + n >= goal:
            low = 0.0 if i == 0 else BOUNDS[i - 1]
            high = BOUNDS[i] if BOUNDS[i] != float("inf") else low * 2
            return round(low + (high - low) * ((goal - seen) / n), 2)
        seen += n
    return BOUNDS[-2]


class Rolling:
    """Per-second sums of a fixed-size vector, with a running total per window."""

    __slots__ = ("size", "seconds", "totals", "edge", "last")

    def __init__(self, size: int) -> None:
        self.size = size
        self.seconds: dict[int, list[float]] = {}
        self.totals = [[0.0] * size for _ in WINDOWS]
        #: Per window, the newest second already subtracted.
        self.edge = [0] * len(WINDOWS)
        self.last = 0.0

    def add(self, at: float, values: list[tuple[int, float]], now: float) -> None:
        sec = int(min(at, now))
        if sec <= int(now) - WINDOWS[-1]:
            return
        slot = self.seconds.get(sec)
        if slot is None:
            slot = self.seconds[sec] = [0.0] * self.size
        for i, v in values:
            slot[i] += v
        for w, width in enumerate(WINDOWS):
            if not self.edge[w]:
                self.edge[w] = int(now) - width
            if sec > max(self.edge[w], int(now) - width):
                total = self.totals[w]
                for i, v in values:
                    total[i] += v
        self.last = max(self.last, at)

    def advance(self, now: float) -> None:
        for w, width in enumerate(WINDOWS):
            cutoff = int(now) - width
            start = self.edge[w]
            if not start:
                self.edge[w] = cutoff
                continue
            if cutoff <= start:
                continue
            total = self.totals[w]
            if cutoff - start > len(self.seconds):
                expired = [s for s in self.seconds if start < s <= cutoff]
            else:
                expired = [s for s in range(start + 1, cutoff + 1) if s in self.seconds]
            for s in expired:
                for i, v in enumerate(self.seconds[s]):
                    total[i] -= v
            self.edge[w] = cutoff
        oldest = int(now) - WINDOWS[-1]
        for s in [s for s in self.seconds if s <= oldest]:
            del self.seconds[s]

    def empty(self) -> bool:
        return not self.seconds


def span_values(duration_ms: float | None, error: bool) -> list[tuple[int, float]]:
    values = [(0, 1.0)]
    if error:
        values.append((1, 1.0))
    if duration_ms is not None:
        values.append((2, duration_ms))
        values.append((3 + bucket(duration_ms), 1.0))
    return values


def span_summary(total: list[float]) -> list[float | None]:
    """``[count, errors, p50, p95, mean]`` for one window."""
    count = total[0]
    hist = total[3:]
    timed = sum(hist)
    return [
        round(count),
        round(total[1]),
        quantile(hist, 0.5),
        quantile(hist, 0.95),
        round(total[2] / timed, 2) if timed else None,
    ]


@dataclass
class Issue:
    key: str
    entity: str | None
    title: str
    message: str
    frames: list[dict[str, Any]]
    first: float
    last: float
    url: str | None = None
    counts: Rolling = field(default_factory=lambda: Rolling(1))
    total: int = 0


@dataclass
class Gauge:
    value: float
    time: float
    unit: str | None = None


class Aggregator:
    """Everything the page needs, kept small.

    Sums by entity and by link, recent logs, issues, gauges."""

    def __init__(
        self, *, logs_per_entity: int = 40, logs_total: int = 400, issues: int = 200
    ) -> None:
        self.entities: dict[str, Rolling] = {}
        self.logs: dict[str, Rolling] = {}
        self.edges: dict[tuple[str, str], Rolling] = {}
        self.confidence: dict[str, tuple[float, bool, str]] = {}
        self.recent_logs: dict[str, deque[dict[str, Any]]] = {}
        self.all_logs: deque[dict[str, Any]] = deque(maxlen=logs_total)
        self.new_logs: list[dict[str, Any]] = []
        self.logs_per_entity = logs_per_entity
        self.issues: dict[str, Issue] = {}
        self.max_issues = issues
        self.gauges: dict[str, dict[str, Gauge]] = {}
        #: Per entity, per way in (``part_key``): count, errors, writes. Unnamed calls count
        #: under "", so the writes of a whole thing are the sum over its parts.
        self.parts: dict[str, dict[str, Rolling]] = {}
        #: Per entity: input and output tokens of the AI calls that arrived there.
        self.tokens: dict[str, Rolling] = {}
        #: Since the last tick: what moved, for the beads.
        self.delta_edges: dict[tuple[str, str], list[int]] = {}
        self.delta_entities: dict[str, list[int]] = {}
        #: Since the last tick: single calls, for the comets. Each is
        #: ``(trace key, [id, parent id, from, to, start, ms, failed, bytes])``.
        self.delta_calls: list[tuple[int, list[Any]]] = []
        #: One trace in this many is sent, so a busy system still fits the tick.
        self.per_dot = 1
        self.calls_seen = 0
        self.events = 0
        self.dropped = 0

    def note(self, placement: Placement) -> None:
        if placement.entity:
            have = self.confidence.get(placement.entity)
            if have is None or placement.confidence > have[0]:
                self.confidence[placement.entity] = (
                    placement.confidence,
                    placement.coarse,
                    placement.method,
                )

    def entry(self, entity: str, event: Event, now: float) -> None:
        """A span that arrived at an entity from somewhere else: one request handled there."""
        roll = self.entities.get(entity)
        if roll is None:
            roll = self.entities[entity] = Rolling(SPAN_SIZE)
        roll.add(event.time, span_values(event.duration_ms, event.error), now)
        d = self.delta_entities.setdefault(entity, [0, 0])
        d[0] += 1
        d[1] += int(event.error)
        self.part(entity, event, now)
        used = tokens_of(event)
        if used:
            tokens = self.tokens.get(entity)
            if tokens is None:
                tokens = self.tokens[entity] = Rolling(2)
            tokens.add(event.time, [(0, used[0]), (1, used[1])], now)

    def part(self, entity: str, event: Event, now: float) -> None:
        """Count a request under the way in it used, and whether it wrote."""
        parts = self.parts.setdefault(entity, {})
        key = part_key(event) or ""
        if key not in parts and len(parts) >= MAX_PARTS:
            key = OTHER_PART
        roll = parts.get(key)
        if roll is None:
            roll = parts[key] = Rolling(PART_SIZE)
        values = [(0, 1.0)]
        if event.error:
            values.append((1, 1.0))
        if is_write(event):
            values.append((2, 1.0))
        roll.add(event.time, values, now)

    def edge(self, a: str, b: str, event: Event, now: float) -> None:
        key = (a, b)
        roll = self.edges.get(key)
        if roll is None:
            roll = self.edges[key] = Rolling(SPAN_SIZE)
        roll.add(event.time, span_values(event.duration_ms, event.error), now)
        d = self.delta_edges.setdefault(key, [0, 0])
        d[0] += 1
        d[1] += int(event.error)

    def call(self, cid: int, parent: int | None, a: str | None, b: str, event: Event) -> None:
        """One call from ``a`` to ``b`` (``a`` is None for a request from outside the map).

        Whole traces are kept or dropped together, so a request that is drawn is drawn
        from its first hop to its last. When a tick would carry more than
        ``CALLS_PER_TICK``, one trace in ``per_dot`` is kept and the page says so.
        """
        self.calls_seen += 1
        key = zlib.crc32((event.trace_id or str(cid)).encode())
        if key % self.per_dot:
            return
        self.delta_calls.append((
            key,
            [
                cid,
                parent,
                a,
                b,
                round(event.time, 4),
                None if event.duration_ms is None else round(event.duration_ms, 2),
                int(event.error),
                payload_bytes(event),
            ],
        ))  # fmt: skip
        while len(self.delta_calls) > CALLS_PER_TICK and self.per_dot < 1 << 20:
            self.per_dot *= 2
            self.delta_calls = [c for c in self.delta_calls if c[0] % self.per_dot == 0]

    def log(self, entity: str | None, event: Event, placement: Placement, now: float) -> None:
        level = event.level or "info"
        line = {
            "t": round(event.time, 3),
            "level": level,
            "logger": event.name or event.get("logger.name"),
            "body": (event.body or "")[:500],
            "entity": entity,
            "trace": event.trace_id,
            "how": placement.method,
            "source": event.source,
        }
        if entity:
            roll = self.logs.get(entity)
            if roll is None:
                roll = self.logs[entity] = Rolling(LOG_SIZE)
            roll.add(event.time, [(LOG_SLOT.get(level, 0), 1.0)], now)
            ring = self.recent_logs.get(entity)
            if ring is None:
                ring = self.recent_logs[entity] = deque(maxlen=self.logs_per_entity)
            ring.append(line)
        self.all_logs.append(line)
        self.new_logs.append(line)

    def error(
        self, entity: str | None, event: Event, frames: list[dict[str, Any]], now: float
    ) -> None:
        top = next((f for f in reversed(frames) if f.get("in_app")), frames[-1] if frames else {})
        key = (
            event.attrs.get("issue.id")
            or f"{event.name}|{entity}|{top.get('function')}|{top.get('file')}"
        )
        issue = self.issues.get(str(key))
        if issue is None:
            if len(self.issues) >= self.max_issues:
                stale = min(self.issues.values(), key=lambda i: i.last)
                del self.issues[stale.key]
            issue = self.issues[str(key)] = Issue(
                str(key),
                entity,
                event.name or "Error",
                (event.body or "")[:300],
                frames,
                event.time,
                event.time,
                url=event.attrs.get("issue.url"),
            )
        issue.last = max(issue.last, event.time)
        issue.message = (event.body or issue.message)[:300]
        issue.frames = frames or issue.frames
        count = float(event.value or 1)
        issue.counts.add(event.time, [(0, count)], now)
        issue.total += int(count)

    def gauge(self, entity: str, event: Event) -> None:
        name = event.name
        for key in SPLIT_KEYS:
            split = event.attrs.get(key)
            if split:
                name = f"{name}.{split}"
                break
        self.gauges.setdefault(entity, {})[name] = Gauge(
            float(event.value or 0), event.time, event.attrs.get("unit")
        )

    def advance(self, now: float) -> None:
        for table in (self.entities, self.logs, self.edges, self.tokens):
            for key in [k for k, roll in table.items() if (roll.advance(now), roll.empty())[1]]:
                del table[key]  # type: ignore[arg-type]
        for entity, parts in list(self.parts.items()):
            for key in [k for k, roll in parts.items() if (roll.advance(now), roll.empty())[1]]:
                del parts[key]
            if not parts:
                del self.parts[entity]
        for issue in list(self.issues.values()):
            issue.counts.advance(now)

    def snapshot(self, window: int | None = None) -> dict[str, Any]:
        entities: dict[str, Any] = {}
        for ident, roll in self.entities.items():
            entities.setdefault(ident, {})["w"] = [span_summary(t) for t in roll.totals]
        for ident, roll in self.logs.items():
            entities.setdefault(ident, {})["logs"] = [[round(v) for v in t] for t in roll.totals]
        for ident, parts in self.parts.items():
            # Only worth sending when a thing has named parts or writes: else it repeats ``w``.
            if set(parts) != {""} or any(t[2] for t in parts[""].totals):
                entities.setdefault(ident, {})["parts"] = {
                    key: [[round(v) for v in t] for t in roll.totals] for key, roll in parts.items()
                }
        for ident, roll in self.tokens.items():
            entities.setdefault(ident, {})["tokens"] = [[round(v) for v in t] for t in roll.totals]
        for ident, gauges in self.gauges.items():
            entities.setdefault(ident, {})["gauges"] = {
                name: {
                    "value": g.value,
                    "t": round(g.time, 3),
                    **({"unit": g.unit} if g.unit else {}),
                }
                for name, g in gauges.items()
            }
        for ident, entry in entities.items():
            conf = self.confidence.get(ident)
            if conf:
                entry["confidence"], entry["coarse"], entry["how"] = conf
        edges = [
            {"a": a, "b": b, "w": [span_summary(t) for t in roll.totals]}
            for (a, b), roll in self.edges.items()
        ]
        issues = sorted(self.issues.values(), key=lambda i: -i.last)
        return {
            "windows": list(WINDOWS),
            "entities": entities,
            "edges": edges,
            "issues": [
                {
                    "key": i.key,
                    "entity": i.entity,
                    "title": i.title,
                    "message": i.message,
                    "frames": i.frames[-12:],
                    "first": round(i.first, 3),
                    "last": round(i.last, 3),
                    "counts": [round(t[0]) for t in i.counts.totals],
                    "total": i.total,
                    **({"url": i.url} if i.url else {}),
                }
                for i in issues[:60]
            ],
        }

    def take_delta(self) -> dict[str, Any]:
        out = {
            "edges": [[a, b, n, e] for (a, b), (n, e) in self.delta_edges.items()],
            "entities": {k: v for k, v in self.delta_entities.items()},
            "logs": self.new_logs,
        }
        if self.delta_calls:
            out["calls"] = [row for _, row in self.delta_calls]
            out["per_dot"] = self.per_dot
        # Thin less once the traffic has dropped well under what a tick can carry.
        if self.per_dot > 1 and self.calls_seen < CALLS_PER_TICK * self.per_dot // 4:
            self.per_dot //= 2
        self.delta_calls = []
        self.calls_seen = 0
        self.delta_edges = {}
        self.delta_entities = {}
        self.new_logs = []
        return out


def now() -> float:
    return time.time()
