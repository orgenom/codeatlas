"""The hub: sources in, placed sums out, to every open page.

``Ingestor`` is the pure part: it places events, joins spans to their parents
to find which link a call crossed, and keeps the sums. ``Hub`` runs the
adapters in threads, ticks twice a second, keeps a short history for scrubbing
back, and streams to subscribers. Nothing here knows about HTTP.

How a span becomes movement on the map: a span placed on B whose parent span
was placed on A (A is not B) is one call along the link A to B, and one request
arriving at B. A span with no parent, or whose parent was not placed, is a
request arriving at B from outside. Spans nested in the same entity add
nothing: the work is already counted where it entered. Children usually arrive
before their parents (a parent span ends last), so a child waits briefly for
its parent before it is counted as arriving from outside.
"""

from __future__ import annotations

import queue
import sys
import threading
import time
import traceback
from collections import OrderedDict, deque
from dataclasses import asdict
from pathlib import Path
from typing import Any

from .adapters import Adapter, AdapterError, adapter_class
from .aggregate import Aggregator
from .config import LiveConfig, SourceConfig
from .events import Event
from .resolve import Placement, Resolver
from .traces import TraceSpan, TraceStore, conformance, follow

#: Seconds a child span waits for its parent before it counts as arriving from outside.
PARENT_WAIT = 2.0
#: Span ids remembered, to place the children of spans already seen.
SPAN_MEMORY = 200_000
REDACTED = "‹redacted›"
#: Seconds a backend's worked-out number stays on the map without being read again.
STAT_FRESH = 300
REVISION_KEYS = ("vcs.revision", "vcs.ref.head.revision", "git.commit.sha", "service.version")
#: Gauges with these names fill a level (a tank): used over limit.
LEVEL_PAIRS = (
    ("used", "limit"),
    ("db.used", "db.limit"),
    ("disk.used", "disk.limit"),
    ("size", "capacity"),
    # The OpenTelemetry Collector's Redis receiver.
    ("redis.memory.used", "redis.maxmemory"),
)
#: A connection pool: connections in use, and the most it may open. Current names first.
POOL_USED = ("db.client.connection.count.used", "db.client.connections.usage.used")
POOL_MAX = (
    "db.client.connection.max",
    "db.client.connections.max",
    "db.client.connection.limit",
)
POOL_IDLE = ("db.client.connection.count.idle", "db.client.connections.usage.idle")
#: Messages waiting to be read (the Collector's Kafka receiver), summed over partitions first.
BACKLOG = ("kafka.consumer_group.lag_sum", "kafka.consumer_group.lag", "messaging.lag", "backlog")
#: A cache's lookups that found something, and those that did not (both running totals).
HITS = ("redis.keyspace.hits", "cache.hits")
MISSES = ("redis.keyspace.misses", "cache.misses")


class Ingestor:
    """Placing and summing, with no threads:

    the hub uses one, snapshots and history make their own.
    """

    def __init__(self, resolver: Resolver, config: LiveConfig, *, count: bool = True) -> None:
        self.resolver = resolver
        self.config = config
        self.count = count
        self.agg = Aggregator()
        self.traces = TraceStore()
        self.span_entity: OrderedDict[str, str | None] = OrderedDict()
        #: The call that brought each span's trace to where the span ran, so the page can
        #: start a call when the one before it lands.
        self.span_call: OrderedDict[str, int | None] = OrderedDict()
        self.calls = 0
        #: Spans seen before the span above them. Their call cannot be named until that one's is.
        self.waiting: set[str] = set()
        self.held: dict[str, list[tuple[str | None, str, Event, float, bool]]] = {}
        self.pending: dict[str, list[tuple[Event, str, float]]] = {}
        self.revisions: dict[str, dict[str, Any]] = {}
        #: Links between services reported as totals (a service graph), not as single calls.
        self.stat_edges: dict[tuple[str, str], dict[str, Any]] = {}
        #: Rates and percentiles a backend already worked out (span metrics): entity, stat, series.
        self.stats: dict[str, dict[str, dict[str, tuple[float, float]]]] = {}
        self.events = 0

    # -- in ------------------------------------------------------------------------------

    def redact(self, event: Event) -> None:
        if not self.config.redact:
            return
        for pattern in self.config.redact:
            if event.body:
                event.body = pattern.sub(REDACTED, event.body)
            for key, value in list(event.attrs.items()):
                if isinstance(value, str):
                    event.attrs[key] = pattern.sub(REDACTED, value)

    def place(self, event: Event) -> Placement:
        placement = self.resolver.place(event)
        if not self.count:
            # Backfill reads the past again: it must not count twice in the Unplaced list.
            if placement.entity:
                self.resolver.placed[placement.method] -= 1
            elif placement.method == "unplaced":
                self.resolver.unplaced[self.resolver._label(event)] -= 1
        return placement

    def ingest(self, events: list[Event], now: float) -> None:
        for event in events:
            self.events += 1
            self.redact(event)
            if event.kind == "metric" and event.name == "codeatlas.edge":
                self._stat_edge(event, now)
                continue
            placement = self.place(event)
            if placement.method == "ignored":
                continue
            self.agg.note(placement)
            self._revision(event)
            entity = placement.entity
            if event.kind == "span":
                self._span(event, entity, now)
            elif event.kind == "log":
                self.agg.log(entity, event, placement, now)
            elif event.kind == "error":
                frames = [asdict(f) for f in event.frames]
                self.agg.error(entity, event, frames, now)
                if entity:
                    self.agg.log(
                        entity,
                        Event(
                            "log",
                            event.time,
                            event.name,
                            event.resource,
                            event.attrs,
                            body=f"{event.name}: {event.body or ''}",
                            level="error",
                            trace_id=event.trace_id,
                            source=event.source,
                        ),
                        placement,
                        now,
                    )
            elif event.kind == "metric" and entity:
                stat = event.attrs.get("codeatlas.stat")
                if stat:
                    series = str(event.attrs.get("codeatlas.series", ""))
                    self.stats.setdefault(entity, {}).setdefault(str(stat), {})[series] = (
                        float(event.value or 0),
                        now,
                    )
                else:
                    self.agg.gauge(entity, event)

    def _span(self, event: Event, entity: str | None, now: float) -> None:
        sid = event.span_id
        if sid:
            self.span_entity[sid] = entity
            if len(self.span_entity) > SPAN_MEMORY:
                self.span_entity.popitem(last=False)
        if event.trace_id:
            self.traces.add(
                event.trace_id,
                TraceSpan(
                    sid or "",
                    event.parent_id,
                    entity,
                    event.name,
                    event.time,
                    event.duration_ms or 0.0,
                    event.error,
                    event.service,
                ),
                now,
            )
        if entity:
            parent = event.parent_id
            if not parent:
                self.agg.entry(entity, event, now)
                self._call(None, None, entity, event)
            elif parent in self.span_entity:
                self._arrive(self.span_entity[parent], event, entity, now)
            else:
                self.pending.setdefault(parent, []).append((event, entity, now))
                if sid:
                    self.waiting.add(sid)
        if sid and sid in self.pending:
            for child, child_entity, _ in self.pending.pop(sid):
                self._arrive(entity, child, child_entity, now)

    def _arrive(self, parent: str | None, event: Event, entity: str, now: float) -> None:
        above = event.parent_id or ""
        self.waiting.discard(event.span_id or "")
        # A call between a part and what holds it stays inside one box on the map.
        inside = parent == entity or bool(
            parent
            and (
                parent in self.resolver.ancestors(entity)
                or entity in self.resolver.ancestors(parent)
            )
        )
        if not inside:
            if parent:
                self.agg.edge(parent, entity, event, now)
            self.agg.entry(entity, event, now)
        if above in self.waiting:
            # Spans often arrive children first. The sums above do not wait, but which call
            # this one follows is only known once the span above it has been placed.
            self.held.setdefault(above, []).append((parent, entity, event, now, inside))
            if event.span_id:
                self.waiting.add(event.span_id)
            return
        self._settle(self.span_call.get(above), parent, entity, event, inside)

    def _settle(
        self, before: int | None, a: str | None, b: str, event: Event, inside: bool
    ) -> None:
        if inside:
            # The span rides on the call that brought the one above it there.
            self._remember(event.span_id, before)
        else:
            self._call(before, a, b, event)

    def _call(self, before: int | None, a: str | None, b: str, event: Event) -> None:
        self.calls += 1
        self.agg.call(self.calls, before, a, b, event)
        self._remember(event.span_id, self.calls)

    def _remember(self, span: str | None, call: int | None) -> None:
        if not span:
            return
        self.span_call[span] = call
        if len(self.span_call) > SPAN_MEMORY:
            self.span_call.popitem(last=False)
        self.waiting.discard(span)
        for a, b, event, _, inside in self.held.pop(span, []):
            self._settle(call, a, b, event, inside)

    def _stat_edge(self, event: Event, now: float) -> None:
        ends = []
        for side in ("client", "server"):
            probe = Event(
                "span",
                event.time,
                "",
                {"service.name": event.get(f"{side}.service") or event.get(side)},
                {},
            )
            ends.append(self.resolver.place(probe).entity)
        if ends[0] and ends[1] and ends[0] != ends[1]:
            edge = self.stat_edges.setdefault((ends[0], ends[1]), {})
            edge[str(event.attrs.get("stat", "rate"))] = float(event.value or 0)
            edge["t"] = now

    def _revision(self, event: Event) -> None:
        service = event.service
        if not service or service in self.revisions:
            return
        for key in REVISION_KEYS:
            value = event.resource.get(key)
            if value:
                self.revisions[service] = {"key": key, "value": str(value)}
                return

    def flush(self, now: float) -> None:
        """Children whose parents never came arrived from outside."""
        # Settling one span settles the spans held below it, so a key listed here may be gone
        # by the time the loop reaches it.
        for parent in [p for p, kids in self.pending.items() if now - kids[0][2] > PARENT_WAIT]:
            for child, entity, _ in self.pending.pop(parent, []):
                self._arrive(None, child, entity, now)
        for above in [p for p, kids in self.held.items() if now - kids[0][3] > PARENT_WAIT]:
            self.waiting.discard(above)
            for a, b, event, _, inside in self.held.pop(above, []):
                self._settle(None, a, b, event, inside)

    # -- out -----------------------------------------------------------------------------

    def snapshot(self, now: float) -> dict[str, Any]:
        self.agg.advance(now)
        snap = self.agg.snapshot()
        snap["t"] = round(now, 3)
        for ident, limit in self.config.capacity.items():
            entry = snap["entities"].setdefault(ident, {})
            entry.setdefault("gauges", {})["limit"] = {
                "value": limit,
                "t": round(now, 3),
                "configured": True,
            }
        for entry in snap["entities"].values():
            gauges = entry.get("gauges") or {}
            level = level_of_gauges(gauges)
            if level is not None:
                entry["level"] = level
            entry.update(store_gauges(gauges))
        for ident, stats in self.stats.items():
            out: dict[str, float] = {}
            for stat, series in stats.items():
                fresh = [v for v, t in series.values() if now - t < STAT_FRESH]
                if fresh:
                    out[stat] = round(max(fresh) if stat.startswith("p") else sum(fresh), 4)
            if out:
                snap["entities"].setdefault(ident, {})["stat"] = out
        for (a, b), stat in self.stat_edges.items():
            if now - stat["t"] < 300:
                snap["edges"].append(
                    {"a": a, "b": b, "stat": {k: v for k, v in stat.items() if k != "t"}}
                )
        return snap


def level_of_gauges(gauges: dict[str, Any]) -> float | None:
    """How full something is (0 to 1), from a used and a limit gauge, or a ratio gauge."""
    for used, limit in LEVEL_PAIRS:
        if used in gauges:
            top = gauges.get(limit) or gauges.get("limit")
            if top and top["value"]:
                return round(max(0.0, min(1.5, gauges[used]["value"] / top["value"])), 4)
    for name in ("utilization", "level", "fill"):
        if name in gauges:
            value = float(gauges[name]["value"])
            return round(value / 100 if value > 1.5 else value, 4)
    return None


def _gauge(gauges: dict[str, Any], names: tuple[str, ...]) -> float | None:
    for name in names:
        if name in gauges:
            return float(gauges[name]["value"])
    return None


def store_gauges(gauges: dict[str, Any]) -> dict[str, Any]:
    """What a store's own gauges say beyond how full it is.

    ``pool``: connections in use and the most it may open (in use plus idle when no limit
    is sent). ``backlog``: messages waiting to be read. ``hit_ratio``: the share of cache
    lookups that found something, over the cache's life.
    """
    out: dict[str, Any] = {}
    used = _gauge(gauges, POOL_USED)
    if used is not None:
        top = _gauge(gauges, POOL_MAX)
        if not top:
            idle = _gauge(gauges, POOL_IDLE)
            top = used + idle if idle is not None else None
        if top:
            out["pool"] = [round(used), round(top)]
    backlog = _gauge(gauges, BACKLOG)
    if backlog is not None:
        out["backlog"] = round(backlog)
    hits, misses = _gauge(gauges, HITS), _gauge(gauges, MISSES)
    if hits is not None and misses is not None and hits + misses > 0:
        out["hit_ratio"] = round(hits / (hits + misses), 4)
    return out


class Hub:
    """Runs the sources and keeps every open page up to date."""

    def __init__(
        self,
        atlas: dict[str, Any],
        config: LiveConfig,
        *,
        base: Path | None = None,
        children: dict[str, dict[str, Any]] | None = None,
        tick: float = 0.5,
        state_every: int = 4,
        history_every: float = 5.0,
        history_keep: int = 180,
        mode: str | None = None,
    ) -> None:
        self.atlas = atlas
        self.config = config
        self.base = base or (config.path.parent if config.path else Path.cwd())
        self.resolver = Resolver(atlas, config.rules)
        for under, child in (children or {}).items():
            self.resolver.add_child(child, under)
        self.ingestor = Ingestor(self.resolver, config)
        self.lock = threading.Lock()
        self.stop_event = threading.Event()
        self.tick = tick
        self.state_every = state_every
        self.history_every = history_every
        self.history: deque[dict[str, Any]] = deque(maxlen=history_keep)
        self.subscribers: list[queue.Queue[dict[str, Any] | None]] = []
        self.threads: list[threading.Thread] = []
        self.started = 0.0
        self.related = self._relations()
        self.adapters: list[Adapter] = []
        self.failed: list[dict[str, Any]] = []
        sources = config.sources or [SourceConfig("otlp", "otlp", {})]
        for source in sources:
            try:
                cls = adapter_class(source.adapter)
                self.adapters.append(
                    cls(source, atlas=atlas, base=self.base, resolver=self.resolver)
                )
            except AdapterError as exc:
                self.failed.append(
                    {
                        "id": source.id,
                        "adapter": source.adapter,
                        "status": "error",
                        "message": str(exc),
                    }
                )
        # Real and simulated sources never mix on the map: one mode feeds it at a time.
        self.mode = mode if mode in self.modes() else (self.modes() or ["live"])[0]

    # -- live or simulated ---------------------------------------------------------------

    @staticmethod
    def _simulated(adapter: Adapter) -> bool:
        return bool(getattr(adapter, "simulated", False))

    def modes(self) -> list[str]:
        """``live`` when real sources are configured, ``sim`` when a simulator is."""
        out = []
        if any(not self._simulated(a) for a in self.adapters):
            out.append("live")
        if any(self._simulated(a) for a in self.adapters):
            out.append("sim")
        return out

    def _active(self, adapter: Adapter) -> bool:
        return self._simulated(adapter) == (self.mode == "sim")

    def set_mode(self, mode: str) -> dict[str, Any]:
        """Switch between real and simulated data. The map starts empty again, so the two
        never mix in one number."""
        if mode not in self.modes():
            raise ValueError(f"no {mode} sources: the modes here are {', '.join(self.modes())}")
        with self.lock:
            if mode != self.mode:
                self.mode = mode
                self.ingestor = Ingestor(self.resolver, self.config)
                self.resolver.placed.clear()
                self.resolver.unplaced.clear()
                self.history.clear()
        state = self.state()
        self.publish({"type": "mode", "mode": mode, "state": state})
        return state

    def simulator(self) -> Any | None:
        return next((a for a in self.adapters if self._simulated(a)), None)

    def tune(self, data: dict[str, Any]) -> dict[str, Any]:
        sim = self.simulator()
        if sim is None:
            raise ValueError("no simulator is running")
        return sim.tune(data)  # type: ignore[no-any-return]

    def save_sim(self, path: Path | None = None) -> str:
        sim = self.simulator()
        if sim is None:
            raise ValueError("no simulator is running")
        return str(sim.save(path).name)

    # -- the atlas's own links, for drift ------------------------------------------------

    def _relations(self) -> Any:
        known: set[tuple[str, str]] = set()
        for rel in self.atlas.get("relationships", []):
            known.add((rel["from"], rel["to"]))
        for flow in self.atlas.get("flows", []):
            steps = [s["at"] for s in flow.get("steps", [])]
            known.update(zip(steps, steps[1:], strict=False))
        self.known_links = known
        return self.related_to

    def related_to(self, a: str, b: str | None) -> bool:
        """``a`` is ``b``, or one sits inside the other."""
        if b is None:
            return False
        return a == b or a in self.resolver.ancestors(b) or b in self.resolver.ancestors(a)

    def drawn(self, a: str, b: str) -> bool:
        """Does the atlas draw this link, between these or anything they sit in or hold?"""
        if (a, b) in self.known_links or (b, a) in self.known_links:
            return True
        ups_a = [a, *self.resolver.ancestors(a)]
        ups_b = [b, *self.resolver.ancestors(b)]
        for x, y in self.known_links:
            if (x in ups_a or a in self.resolver.ancestors(x)) and (
                y in ups_b or b in self.resolver.ancestors(y)
            ):
                return True
        return False

    # -- running -------------------------------------------------------------------------

    def start(self) -> None:
        self.started = time.time()
        for adapter in self.adapters:
            thread = threading.Thread(
                target=self._run, args=(adapter,), daemon=True, name=f"live-{adapter.id}"
            )
            thread.start()
            self.threads.append(thread)
        thread = threading.Thread(target=self._ticker, daemon=True, name="live-tick")
        thread.start()
        self.threads.append(thread)

    def _run(self, adapter: Adapter) -> None:
        try:
            adapter.run(lambda events: self._emit_from(adapter, events), self.stop_event)
        except Exception as exc:  # noqa: BLE001 - a source that dies says so and the rest go on
            adapter.status, adapter.message = "error", str(exc)[:300]

    def stop(self) -> None:
        self.stop_event.set()
        for sub in list(self.subscribers):
            sub.put(None)

    def emit(self, events: list[Event]) -> None:
        with self.lock:
            self.ingestor.ingest(events, time.time())

    def _emit_from(self, adapter: Adapter, events: list[Event]) -> None:
        if self._active(adapter):
            self.emit(events)

    def receive_otlp(
        self, path: str, body: bytes, content_type: str, encoding: str | None, auth: str | None
    ) -> tuple[int, dict[str, Any]]:
        """OTLP sent to the viewer's own port: handled by the first OTLP source."""
        for adapter in self.adapters:
            if adapter.name == "otlp":
                receive = adapter.receive  # type: ignore[attr-defined]
                if getattr(adapter, "emit", None) is None:
                    adapter.emit = lambda events, a=adapter: self._emit_from(a, events)  # type: ignore[attr-defined]
                return receive(path, body, content_type, encoding, auth)  # type: ignore[no-any-return]
        return 404, {"error": "no otlp source is configured in the live file"}

    def _ticker(self) -> None:
        n = 0
        last_history = 0.0
        seen: set[str] = set()
        while not self.stop_event.wait(self.tick):
            n += 1
            now = time.time()
            try:
                with self.lock:
                    self.ingestor.flush(now)
                    delta = self.ingestor.agg.take_delta()
                    full = n % self.state_every == 0 or now - last_history >= self.history_every
                    snap = self._state(now) if full else None
            except Exception:  # noqa: BLE001 - one bad tick must not leave the page waiting forever
                report = traceback.format_exc()
                if report not in seen:
                    seen.add(report)
                    print(
                        f"codeatlas live: a tick failed and was skipped\n{report}", file=sys.stderr
                    )
                continue
            message: dict[str, Any] = {
                "type": "tick",
                "t": round(now, 3),
                "delta": delta,
                "sources": self.sources(),
            }
            if snap is not None and n % self.state_every == 0:
                message["state"] = snap
            if snap is not None and now - last_history >= self.history_every:
                self.history.append(snap)
                last_history = now
            self.publish(message)

    def publish(self, message: dict[str, Any]) -> None:
        for sub in list(self.subscribers):
            try:
                sub.put_nowait(message)
            except queue.Full:
                # A page that stopped reading misses ticks, not the server's memory.
                pass

    def subscribe(self) -> queue.Queue[dict[str, Any] | None]:
        sub: queue.Queue[dict[str, Any] | None] = queue.Queue(maxsize=64)
        self.subscribers.append(sub)
        return sub

    def unsubscribe(self, sub: queue.Queue[dict[str, Any] | None]) -> None:
        if sub in self.subscribers:
            self.subscribers.remove(sub)

    # -- what the page asks for ----------------------------------------------------------

    def sources(self) -> list[dict[str, Any]]:
        return [a.describe() for a in self.adapters] + self.failed

    def _state(self, now: float) -> dict[str, Any]:
        snap = self.ingestor.snapshot(now)
        for edge in snap["edges"]:
            edge["drawn"] = self.drawn(edge["a"], edge["b"])
        snap["placed"] = dict(self.resolver.placed)
        snap["unplaced"] = sum(self.resolver.unplaced.values())
        snap["events"] = self.ingestor.events
        snap["revisions"] = self.revision_check()
        snap["error_threshold"] = self.config.error_threshold
        snap["mode"] = self.mode
        snap["modes"] = self.modes()
        sim = self.simulator()
        if sim is not None:
            snap["sim"] = sim.describe_sim()
        return snap

    def state(self) -> dict[str, Any]:
        with self.lock:
            snap = self._state(time.time())
        snap["sources"] = self.sources()
        snap["recent_logs"] = list(self.ingestor.agg.all_logs)[-200:]
        snap["traces"] = [
            t.to_dict() | {"spans": len(t.spans)} for t in self.ingestor.traces.recent()[:30]
        ]
        return snap

    def unplaced(self, limit: int = 100) -> dict[str, Any]:
        with self.lock:
            return {
                "unplaced": self.resolver.unplaced_list(limit),
                "placed": dict(self.resolver.placed),
                "hint": "Add rules to the live file to place these, or runtime hints to the atlas.",
            }

    def trace(self, trace_id: str) -> dict[str, Any] | None:
        with self.lock:
            found = self.ingestor.traces.get(trace_id)
            return found.to_dict() if found else None

    def flow_traces(self, flow_id: str, limit: int = 20) -> dict[str, Any]:
        """Recent traces that walk a flow, with each step's real timing, and how many keep to it."""
        flow = next((f for f in self.atlas.get("flows", []) if f.get("id") == flow_id), None)
        if flow is None:
            return {"error": f"no flow '{flow_id}'"}
        steps = [s["at"] for s in flow.get("steps", [])]
        with self.lock:
            traces = self.ingestor.traces.recent()
            score = conformance(steps, traces, self.related_to)
            found = []
            for trace in traces:
                hits, matched = follow(steps, trace, self.related_to)
                if hits >= max(2, len(steps) // 2) or (hits and len(steps) == 1):
                    found.append(
                        {
                            "id": trace.trace_id,
                            "start": round(trace.start, 3),
                            "duration_ms": trace.duration_ms,
                            "error": trace.error,
                            "hits": hits,
                            "steps": matched,
                        }
                    )
                if len(found) >= limit:
                    break
        return {"flow": flow_id, "steps": steps, "conformance": score, "traces": found}

    def revision_check(self) -> list[dict[str, Any]]:
        """Is the running code the code the atlas was drawn from?"""
        atlas_revs = {
            s["id"]: s.get("revision") for s in self.atlas.get("sources", []) if s.get("revision")
        }
        out = []
        for service, seen in self.ingestor.revisions.items():
            if seen["key"] == "service.version" and not any(
                c in seen["value"] for c in "0123456789abcdef"
            ):
                continue
            entity = self._service_entity(service)
            source = self._source_of(entity) if entity else None
            expected = atlas_revs.get(source) if source else None
            match = None
            if expected and seen["key"] != "service.version":
                a, b = expected.lower(), seen["value"].lower()
                match = a.startswith(b) or b.startswith(a)
            out.append(
                {
                    "service": service,
                    "entity": entity,
                    "running": seen["value"],
                    "key": seen["key"],
                    "atlas": expected,
                    "match": match,
                }
            )
        return out

    def _service_entity(self, service: str) -> str | None:
        probe = Event("span", 0.0, "", {"service.name": service}, {})
        placed = self.resolver._place(probe)
        return placed.entity

    def _source_of(self, entity: str) -> str | None:
        for ident in [entity, *self.resolver.ancestors(entity)]:
            for ref in self.resolver.entities.get(ident, {}).get("source") or []:
                if ref.get("source"):
                    return str(ref["source"])
        return None

    def past(self, at: float, window: int = 60) -> dict[str, Any]:
        """The map as it was at ``at``:

        from the kept history, or read again from sources that can.
        """
        kept = [h for h in self.history if abs(h["t"] - at) <= self.history_every]
        if kept:
            best = min(kept, key=lambda h: abs(h["t"] - at))
            return best | {"from": "history"}
        readers = [a for a in self.adapters if a.can_backfill and self._active(a)]
        if not readers:
            return {"error": "nothing kept that far back, and no source can read the past", "t": at}
        ingestor = Ingestor(self.resolver, self.config, count=False)
        errors = []
        for adapter in readers:
            try:
                events = adapter.backfill(at - max(window, 60), at)
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{adapter.id}: {exc}")
                continue
            for event in events:
                event.source = event.source or adapter.id
            ingestor.ingest(sorted(events, key=lambda e: e.time), at)
        ingestor.flush(at + PARENT_WAIT + 1)
        snap = ingestor.snapshot(at)
        for edge in snap["edges"]:
            edge["drawn"] = self.drawn(edge["a"], edge["b"])
        return snap | {"from": "backfill", "errors": errors}

    def history_times(self) -> list[float]:
        return [h["t"] for h in self.history]
