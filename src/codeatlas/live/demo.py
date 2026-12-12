"""Made-up traffic that follows the atlas's own flows.

For trying the live map, tests and screenshots.

Each request walks one flow, step by step, as a chain of spans. Every station
gets a steady typical duration, one station is slow and one is flaky, so the
map has something to show. Spans carry the attributes real instrumentation
would (``code.file.path`` from the atlas's own sources, a service name from the
repository they sit in), so they are placed by the same ladder as real data.
"""

from __future__ import annotations

import hashlib
import random
from typing import Any

from .events import Event, Frame


def _stable(text: str) -> float:
    return int(hashlib.sha1(text.encode()).hexdigest()[:8], 16) / 0xFFFFFFFF


class DemoTraffic:
    def __init__(
        self, atlas: dict[str, Any], *, rate: float = 4.0, seed: int | None = None
    ) -> None:
        self.rate = rate
        self.random = random.Random(seed)
        self.entities = {e["id"]: e for e in atlas.get("entities", [])}
        self.flows = [f for f in atlas.get("flows", []) if f.get("steps")]
        self.callers = {r["id"]: r["from"] for r in atlas.get("relationships", []) if "id" in r}
        ids = sorted(self.entities)
        stations = [i for i in ids if any(i == s["at"] for f in self.flows for s in f["steps"])]
        self.slow = max(stations, key=_stable) if stations else None
        self.flaky = min(stations, key=_stable) if stations else None
        self.datastores = [i for i in ids if self.entities[i].get("kind") == "datastore"]
        self.used = {d: 0.55 + 0.2 * _stable(d) for d in self.datastores}
        self.counter = 0
        if not self.flows:
            # No flows: walk the links instead, one hop per request.
            rels = atlas.get("relationships", [])
            self.flows = [
                {"id": f"link-{i}", "steps": [{"at": r["from"]}, {"at": r["to"]}]}
                for i, r in enumerate(rels)
                if r.get("kind") in ("calls", "depends_on", "reads", "writes", "notifies")
            ][:20]

    def _service(self, ident: str) -> str:
        at: str | None = ident
        while at:
            entity = self.entities.get(at)
            if entity is None:
                break
            if entity.get("kind") in ("repository", "service", "deployable"):
                return at.rsplit("/", 1)[-1]
            at = entity.get("parent")
        return ident.split("/", 1)[0]

    def _file(self, ident: str) -> str | None:
        for ref in self.entities.get(ident, {}).get("source") or []:
            path = str(ref.get("path", ""))
            if "." in path.rsplit("/", 1)[-1] and "*" not in path:
                return f"/srv/{ref.get('source', 'app')}/{path}"
        return None

    def _attrs(self, ident: str) -> dict[str, Any]:
        path = self._file(ident)
        if path:
            return {"code.file.path": path, "code.function.name": ident.rsplit("/", 1)[-1]}
        return {"codeatlas.entity": ident}

    def _duration(self, ident: str) -> float:
        typical = 2 + 60 * _stable(ident) ** 2
        if ident == self.slow:
            typical *= 8
        return round(typical * self.random.lognormvariate(0, 0.45), 2)

    def tick(self, start: float, end: float) -> list[Event]:
        """Requests that started in ``[start, end)``, with their logs, errors and gauges."""
        events: list[Event] = []
        if not self.flows:
            return events
        count = self.random.random() * 2 * self.rate * max(0.0, end - start)
        n = int(count) + (1 if self.random.random() < count - int(count) else 0)
        for _ in range(n):
            events += self.request(start + self.random.random() * (end - start))
        for store in self.datastores:
            self.used[store] = min(0.99, self.used[store] + 0.0004 * (end - start))
            service = self._service(store)
            events.append(
                Event(
                    "metric",
                    end,
                    "db.used",
                    {"service.name": service},
                    {"codeatlas.entity": store, "unit": "By"},
                    value=round(self.used[store] * 50e9),
                )
            )
            events.append(
                Event(
                    "metric",
                    end,
                    "db.limit",
                    {"service.name": service},
                    {"codeatlas.entity": store, "unit": "By"},
                    value=50e9,
                )
            )
        return events

    def request(self, at: float) -> list[Event]:
        self.counter += 1
        flow = self.random.choice(self.flows)
        trace = f"{self.random.getrandbits(128):032x}"
        parent: str | None = None
        spans: dict[str, str] = {}
        t = at
        events: list[Event] = []
        failed = False
        for i, step in enumerate(flow["steps"]):
            ident = step["at"]
            span = f"{self.random.getrandbits(64):016x}"
            # The caller is the step the link comes from when the atlas names one, else the step
            # before.
            caller = self.callers.get(step.get("via", ""))
            if caller:
                inside = [k for k in spans if k == caller or k.startswith(caller + "/")]
                if inside:
                    parent = spans[inside[-1]]
            spans[ident] = span
            duration = self._duration(ident)
            error = (
                ident == self.flaky and self.random.random() < 0.08
            ) or self.random.random() < 0.003
            service = self._service(ident)
            attrs = self._attrs(ident)
            name = f"{flow.get('id', 'flow')} step {i + 1}"
            events.append(
                Event(
                    "span",
                    t,
                    name,
                    {"service.name": service},
                    attrs,
                    duration_ms=duration,
                    error=error,
                    trace_id=trace,
                    span_id=span,
                    parent_id=parent,
                    span_kind="server" if i == 0 else "internal",
                )
            )
            if error:
                file = self._file(ident) or f"/srv/{service}/{ident.rsplit('/', 1)[-1]}.py"
                events.append(
                    Event(
                        "error",
                        t + duration / 1000,
                        "ValueError",
                        {"service.name": service},
                        dict(attrs),
                        error=True,
                        trace_id=trace,
                        span_id=span,
                        body=f"demo failure in {ident}",
                        frames=[
                            Frame(
                                "/usr/lib/python3/site-packages/framework/run.py",
                                "dispatch",
                                None,
                                88,
                                False,
                            ),
                            Frame(
                                file,
                                ident.rsplit("/", 1)[-1],
                                None,
                                10 + int(_stable(ident) * 90),
                                True,
                            ),
                        ],
                    )
                )
                failed = True
            if self.random.random() < 0.05 or error:
                events.append(
                    Event(
                        "log",
                        t,
                        attrs.get("code.function.name") or ident,
                        {"service.name": service},
                        dict(attrs),
                        error=error,
                        trace_id=trace,
                        span_id=span,
                        level="error" if error else "warn",
                        body=(
                            f"{'failed' if error else 'slow'} at "
                            f"{self.entities.get(ident, {}).get('name', ident)} ({duration} ms)"
                        ),
                    )
                )
            parent = span
            t += duration / 1000 + 0.0005
            if failed:
                break
        return events
