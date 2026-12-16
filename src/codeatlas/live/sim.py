"""A simulated environment: made-up traffic shaped like the real thing, from a profile.

``<name>.sim.json`` sits beside the atlas. It is written from the atlas's own
flows and stories (``codeatlas live sim``, and the exploration skill's last
phase), and then tuned by hand or from the viewer's Traffic controls. Nothing
in it is connected to anything: the simulator makes spans, logs, errors and
gauges that look like what OpenTelemetry would send, and they go through the
same placing and summing as real data, so the map behaves exactly as it will
when a real system is plugged in.

The profile, field by field (every field is optional)::

    load      requests a second arriving at the system's ways in (default 4)
    errors    multiplies every error rate (1 = as the profile says, 0 = none)
    latency   multiplies every time (1 = as the profile says)
    wave      {"period": s, "depth": 0..1}: load rises and falls, like a day squeezed into minutes
    spikes    {"every": s, "length": s, "factor": x}: a burst of load; "every": 0 for none
    flows     {flow id: {"share": weight, "error_rate": 0..1}}: how often each flow runs
    stations  {entity id: {"ms": typical time, "error_rate": 0..1, "bytes": typical payload}}:
              per thing on the map
    stores    {entity id: {"used": 0..1, "limit": bytes, "growth": share of limit an hour,
              "pool": most connections}}: a store's level, and its connection pool
    seed      a number for the same traffic every run

Under a spike, times stretch and errors rise a little, the way a real system
queues under load.

Each call also says what it used, as real instrumentation would: the route a
way in served (from its ``runtime.routes``), whether a call to a store read or
wrote (from the link it came along: ``reads``, ``writes``, ``consumes``), the
host an outside service answers on (its ``runtime.hosts``), and the tokens an
AI service spent. Stores send a connection pool, caches their hits and misses,
brokers the messages waiting to be read.
"""

from __future__ import annotations

import hashlib
import json
import math
import random
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .events import Event, Frame
from .resolve import slug, split_route

SIM_VERSION = "0.1.0"

#: Typical milliseconds for one step at a thing of this kind, before jitter.
KIND_MS = {
    "interface": 3.0,
    "endpoint": 3.0,
    "external_service": 150.0,
    "datastore": 8.0,
    "table": 6.0,
    "collection": 6.0,
    "queue": 2.0,
    "topic": 2.0,
    "actor": 0.5,
}
#: Typical bytes one call to a thing of this kind carries, there and back, before jitter.
KIND_BYTES = {
    "interface": 24_000.0,
    "endpoint": 4_000.0,
    "external_service": 1_500.0,
    "datastore": 6_000.0,
    "table": 6_000.0,
    "collection": 6_000.0,
    "queue": 800.0,
    "topic": 800.0,
    "actor": 400.0,
}
DEFAULT_BYTES = 2_000.0
#: Error rate for one step at a thing of this kind.
KIND_ERRORS = {"external_service": 0.01, "queue": 0.001, "topic": 0.001}
DEFAULT_ERRORS = 0.002
#: Kinds that hold no running code: a flow that starts at one is not runtime traffic.
NOT_RUNNING = {"document", "contract", "artifact", "schema", "test", "tool", "config"}
#: Technologies that build, test or ship the system. A flow that starts at one runs when a
#: person works on the code, whatever its trigger says ("an operator runs make start").
BUILD_TECH = frozenset({
    "make", "cmake", "bazel", "gradle", "maven", "msbuild", "npm scripts", "just", "task",
    "docker compose", "docker", "dockerfile", "helm", "terraform", "ansible", "pulumi",
    "github actions", "gitlab ci", "jenkins", "circleci", "azure pipelines", "buildkite", "ci",
})  # fmt: skip
#: Names of things that make traffic to test a system. Their flow is the load, not a part of it.
LOAD_MAKER = ("load-gen", "loadgen", "load gen", "locust", "k6", "jmeter", "gatling", "artillery")
#: Stores that live in memory get a limit to match; anything else a disk's worth.
MEMORY_STORES = frozenset({"redis", "valkey", "memcached", "keydb", "dragonfly", "hazelcast"})
#: Kinds a call reads from or writes to, and the ones of those that hold messages.
STORE_KINDS = frozenset({"datastore", "table", "collection", "queue", "topic"})
MESSAGE_KINDS = frozenset({"queue", "topic"})
MESSAGE_TECH = frozenset(
    {"kafka", "redpanda", "rabbitmq", "rabbit", "amqp", "nats", "sqs", "pulsar"}
)
#: Link kinds that say a call changes a store, and ones that say it reads.
WRITE_LINKS = frozenset({"writes", "publishes", "produces", "notifies"})
READ_LINKS = frozenset({"reads", "consumes", "subscribes"})
#: Words in an outside service's id, name, technology or tags that say it is an AI model.
AI_WORDS = frozenset({
    "ai", "llm", "gpt", "openai", "anthropic", "claude", "gemini", "bedrock", "ollama", "mistral",
    "vertex", "genai", "model", "inference",
})  # fmt: skip
#: Connections a store's pool may open, when the profile does not say.
DEFAULT_POOL = 20
#: Kinds of group that say a thing runs inside the system the atlas draws.
RUNS_HERE = frozenset({"container", "process", "host", "stack"})
#: Words in a flow's trigger that say a person changes the code, not that the system runs.
DEV_WORDS = ("developer", "edits", "commit", "build", "deploy", " ci ", "release", "migration")


def _stable(text: str) -> float:
    return int(hashlib.sha1(text.encode()).hexdigest()[:8], 16) / 0xFFFFFFFF


def sim_path(atlas: Path) -> Path:
    name = atlas.name
    for suffix in (".atlas.json", ".json"):
        if name.endswith(suffix):
            name = name[: -len(suffix)]
            break
    return atlas.with_name(f"{name}.sim.json")


@dataclass
class SimProfile:
    load: float = 4.0
    errors: float = 1.0
    latency: float = 1.0
    wave: dict[str, float] = field(default_factory=lambda: {"period": 600.0, "depth": 0.3})
    spikes: dict[str, float] = field(
        default_factory=lambda: {"every": 300.0, "length": 20.0, "factor": 4.0}
    )
    flows: dict[str, dict[str, Any]] = field(default_factory=dict)
    stations: dict[str, dict[str, Any]] = field(default_factory=dict)
    stores: dict[str, dict[str, Any]] = field(default_factory=dict)
    seed: int | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "sim_version": SIM_VERSION,
            "about": (
                "Simulated traffic for the live map. Not connected to anything. "
                "See docs/live.md#simulated-traffic."
            ),
            "load": self.load,
            "errors": self.errors,
            "latency": self.latency,
            "wave": dict(self.wave),
            "spikes": dict(self.spikes),
            "seed": self.seed,
            "flows": {k: dict(v) for k, v in self.flows.items()},
            "stations": {k: dict(v) for k, v in self.stations.items()},
            "stores": {k: dict(v) for k, v in self.stores.items()},
        }

    @classmethod
    def from_dict(cls, data: Any) -> SimProfile:
        if not isinstance(data, dict):
            raise ValueError("a sim profile is a JSON object")
        out = cls()
        out.tune(data)
        return out

    def tune(self, data: dict[str, Any]) -> None:
        """Change what ``data`` names, and keep the rest. Bad values are refused, not guessed."""
        for key in ("load", "errors", "latency"):
            if key in data:
                value = float(data[key])
                if not math.isfinite(value) or value < 0:
                    raise ValueError(f"{key} must be a number of 0 or more")
                setattr(self, key, min(value, 10_000.0))
        for key in ("wave", "spikes"):
            if isinstance(data.get(key), dict):
                merged = dict(getattr(self, key))
                merged.update({k: max(0.0, float(v)) for k, v in data[key].items()})
                setattr(self, key, merged)
        if "seed" in data:
            self.seed = None if data["seed"] is None else int(data["seed"])
        for key in ("flows", "stations", "stores"):
            if isinstance(data.get(key), dict):
                table = getattr(self, key)
                for ident, values in data[key].items():
                    if isinstance(values, dict):
                        table.setdefault(str(ident), {}).update(values)


def load_profile(path: Path) -> SimProfile:
    return SimProfile.from_dict(json.loads(path.read_text(encoding="utf-8")))


def save_profile(profile: SimProfile, path: Path) -> None:
    path.write_text(json.dumps(profile.to_dict(), indent=2) + "\n", encoding="utf-8")


# -- a first profile, from the atlas ---------------------------------------------------------


def _story_flows(beats: list[Any], weight: float, out: dict[str, float]) -> None:
    """Flows a story plays, weighted: the first branch of a choice is the usual one."""
    for beat in beats or []:
        if not isinstance(beat, dict):
            continue
        if beat.get("kind") == "flow" and beat.get("flow"):
            out[beat["flow"]] = max(out.get(beat["flow"], 0.0), weight)
        for i, branch in enumerate(beat.get("branches") or []):
            _story_flows(branch.get("beats") or [], weight * (1.0 if i == 0 else 0.15), out)
        _story_flows(beat.get("beats") or [], weight, out)


def _runs_here(entity: dict[str, Any], atlas: dict[str, Any]) -> bool:
    """True if the atlas says a thing is started with the system: it has a runtime service
    name, or a container, process or host group holds it."""
    if (entity.get("runtime") or {}).get("service"):
        return True
    return any(
        group.get("kind") in RUNS_HERE and entity.get("id") in (group.get("members") or [])
        for group in atlas.get("groups", [])
    )


def _makes_load(entity: dict[str, Any]) -> bool:
    words = " ".join(
        [
            str(entity.get("id", "")),
            str(entity.get("name", "")),
            *map(str, entity.get("tech") or []),
        ]
    ).lower()
    return any(w in words for w in LOAD_MAKER)


def apply_capacity(profile: SimProfile, capacity: dict[str, Any]) -> bool:
    """Take store limits from the live file's ``capacity``. Returns whether anything changed."""
    changed = False
    for ident, limit in (capacity or {}).items():
        store = profile.stores.get(ident)
        try:
            limit = float(limit)
        except (TypeError, ValueError):
            continue
        if store is not None and str(store.get("why", "")).startswith("a guess") and limit > 0:
            store["limit"] = limit
            store["why"] = "the limit in the live file's capacity"
            changed = True
    return changed


def profile_from_atlas(
    atlas: dict[str, Any], *, load: float = 4.0, seed: int | None = None, hot_spots: bool = True
) -> SimProfile:
    """A first guess at what this system's traffic looks like, from what the atlas says.

    Flows that a story plays run most; the other branches of a story's choice
    and forks of a flow run less; flows set off by a developer (editing a
    contract, a build) do not run at all. Each step takes a typical time for
    its kind of thing. With ``hot_spots``, one step is slow and one fails now
    and then, so the map has something to show; set them back by hand.
    """
    entities = {e["id"]: e for e in atlas.get("entities", [])}
    flows = [f for f in atlas.get("flows", []) if f.get("steps")]
    profile = SimProfile(load=load, seed=seed)

    in_stories: dict[str, float] = {}
    for story in atlas.get("stories", []):
        _story_flows(story.get("beats") or [], 3.0, in_stories)
    for flow in flows:
        fid = flow["id"]
        first = entities.get(flow["steps"][0]["at"], {})
        trigger = f" {flow.get('trigger', '')} ".lower()
        entry = flow.get("entry") or {}
        if first.get("kind") in NOT_RUNNING or any(w in trigger for w in DEV_WORDS):
            profile.flows[fid] = {"share": 0.0, "why": "set off by a person changing the code"}
            continue
        if {str(t).lower() for t in first.get("tech") or []} & BUILD_TECH:
            profile.flows[fid] = {
                "share": 0.0,
                "why": "starts at a build or deploy tool: runs when a person works on the system",
            }
            continue
        if _makes_load(first):
            profile.flows[fid] = {
                "share": 0.0,
                "why": "this is the load itself: counting it again would double the traffic",
            }
            continue
        share = in_stories.get(fid, 1.0)
        why = "a flow of the atlas"
        if fid in in_stories:
            why = "played by a story" if share >= 3 else "a less usual branch of a story"
        fork = flow.get("forks") or entry.get("forks")
        if isinstance(fork, dict) and fid not in in_stories:
            share *= 0.15
            why = f"a less usual path, forking from {fork.get('flow')}"
        profile.flows[fid] = {"share": round(share, 3), "why": why}

    stations = sorted({s["at"] for f in flows for s in f["steps"]})
    for ident in stations:
        entity = entities.get(ident, {})
        kind = str(entity.get("kind", ""))
        typical = KIND_MS.get(kind, 1.0 + 20.0 * _stable(ident) ** 2)
        station: dict[str, Any] = {
            "ms": round(typical, 2),
            "error_rate": KIND_ERRORS.get(kind, DEFAULT_ERRORS),
        }
        if kind == "external_service" and _runs_here(entity, atlas):
            # Drawn as somebody else's software, but started with the system: a local call.
            station = {
                "ms": KIND_MS["interface"],
                "error_rate": DEFAULT_ERRORS,
                "why": "runs inside the system, so a local call, not an outside one",
            }
        profile.stations[ident] = station
    live_flows = [f for f in flows if profile.flows.get(f["id"], {}).get("share", 1.0) > 0]
    running = sorted(
        {s["at"] for f in live_flows for s in f["steps"]}
        - {i for i in stations if entities.get(i, {}).get("kind") in ("actor", *NOT_RUNNING)}
    )
    if hot_spots and running:
        slow = max(running, key=_stable)
        flaky = min(running, key=_stable)
        profile.stations[slow]["ms"] = round(profile.stations[slow]["ms"] * 8 + 20, 2)
        profile.stations[slow]["why"] = "a hot spot: slow, so the map has something to show"
        profile.stations[flaky]["error_rate"] = 0.08
        profile.stations[flaky]["why"] = "a hot spot: fails now and then"

    for ident, entity in entities.items():
        if entity.get("kind") == "datastore":
            in_memory = {str(t).lower() for t in entity.get("tech") or []} & MEMORY_STORES
            profile.stores[ident] = {
                "used": round(0.45 + 0.3 * _stable(ident), 3),
                "limit": 256e6 if in_memory else 50e9,
                "growth": 0.0 if in_memory else 0.01,
                "why": "a guess: an in-memory store"
                if in_memory
                else "a guess: set the real limit",
            }
    return profile


def refresh_profile(atlas_path: Path, atlas: dict[str, Any]) -> tuple[str, Path]:
    """Write ``<name>.sim.json`` for a new atlas, or bring one up to date with a changed one.

    Tuning is kept: flows, stations and stores already in the profile keep their
    numbers. New ones are added with first guesses, and ones the atlas no longer
    has are dropped. Returns what was done (``wrote``, ``updated``, ``kept``) and where.
    """
    path = sim_path(atlas_path)
    fresh = profile_from_atlas(atlas)
    live_file = atlas_path.with_name(path.name.removesuffix(".sim.json") + ".live.json")
    capacity: dict[str, Any] = {}
    if live_file.is_file():
        try:
            capacity = json.loads(live_file.read_text(encoding="utf-8")).get("capacity") or {}
        except (OSError, ValueError, AttributeError):
            capacity = {}
    apply_capacity(fresh, capacity)
    if not path.is_file():
        save_profile(fresh, path)
        return "wrote", path
    try:
        profile = load_profile(path)
    except (OSError, ValueError):
        return "kept (it could not be read, so it was left alone)", path
    changed = False
    for key in ("flows", "stations", "stores"):
        table: dict[str, dict[str, Any]] = getattr(profile, key)
        new: dict[str, dict[str, Any]] = getattr(fresh, key)
        for ident in [i for i in table if i not in new]:
            del table[ident]
            changed = True
        for ident, values in new.items():
            if ident not in table:
                table[ident] = values
                changed = True
    changed = apply_capacity(profile, capacity) or changed
    if changed:
        save_profile(profile, path)
        return "updated", path
    return "kept (already matches the atlas's flows; your tuning stays)", path


# -- the traffic -----------------------------------------------------------------------------


class Simulator:
    """Requests along the profile's flows, as the spans, logs, errors and gauges they would make.

    Spans carry the attributes real instrumentation would (``code.file.path``
    from the atlas's own sources, a service name from the repository they sit
    in), so they are placed by the same ladder as real data.
    """

    def __init__(
        self,
        atlas: dict[str, Any],
        profile: SimProfile | None = None,
        *,
        rate: float | None = None,
        seed: int | None = None,
    ) -> None:
        self.profile = profile or profile_from_atlas(
            atlas, load=4.0 if rate is None else rate, seed=seed
        )
        if profile is not None and rate is not None:
            self.profile.load = rate
        self.random = random.Random(self.profile.seed if seed is None else seed)
        self.entities = {e["id"]: e for e in atlas.get("entities", [])}
        self.flows = {f["id"]: f for f in atlas.get("flows", []) if f.get("steps") and "id" in f}
        self.callers = {r["id"]: r["from"] for r in atlas.get("relationships", []) if "id" in r}
        self.links = {r["id"]: r for r in atlas.get("relationships", []) if "id" in r}
        self.counter = 0
        #: What stores carry between ticks that is not tuning: backlog, hit and miss totals.
        self.store_state: dict[str, dict[str, float]] = {}
        self.spike_until = 0.0
        self.started = time.time()
        if not self.flows:
            # No flows: walk the links instead, one hop per request.
            rels = atlas.get("relationships", [])
            self.flows = {
                f"link-{i}": {"id": f"link-{i}", "steps": [{"at": r["from"]}, {"at": r["to"]}]}
                for i, r in enumerate(rels)
                if r.get("kind") in ("calls", "depends_on", "reads", "writes", "notifies")
            }
            for fid in list(self.flows)[20:]:
                del self.flows[fid]
        for store in self.profile.stores.values():
            store.setdefault("used", 0.5)

    # -- tuning, from the viewer ---------------------------------------------------------

    def tune(self, data: dict[str, Any]) -> None:
        """Change the profile while running. ``{"spike_now": seconds}`` starts a burst now."""
        if "spike_now" in data:
            self.spike_until = time.time() + max(0.0, min(600.0, float(data["spike_now"])))
        self.profile.tune({k: v for k, v in data.items() if k != "spike_now"})

    def describe(self) -> dict[str, Any]:
        """The profile and what the simulator is doing now, for the Traffic controls."""
        now = time.time()
        return self.profile.to_dict() | {
            "now": {"load": round(self.load_at(now), 3), "spiking": self._spike(now) > 1.0},
            "flow_names": {fid: f.get("name", fid) for fid, f in self.flows.items()},
        }

    # -- the shape of the load -----------------------------------------------------------

    def _spike(self, t: float) -> float:
        s = self.profile.spikes
        factor = max(1.0, float(s.get("factor", 4.0)))
        if t < self.spike_until:
            return factor
        every, length = float(s.get("every", 0)), float(s.get("length", 0))
        # Each spike comes at the end of its period, so a run starts calm.
        if every > 0 and length > 0 and (t - self.started) % every >= every - length:
            return factor
        return 1.0

    def load_at(self, t: float) -> float:
        w = self.profile.wave
        period, depth = float(w.get("period", 0)), min(1.0, float(w.get("depth", 0)))
        wave = 1.0 + depth * math.sin(2 * math.pi * (t - self.started) / period) if period else 1.0
        return max(0.0, self.profile.load * wave * self._spike(t))

    # -- the parts of a span -------------------------------------------------------------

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
        # A call to a store or an outside service is seen from the client: its code is not
        # running there, and the file it cites (a compose file, a schema) belongs to others.
        if self.entities.get(ident, {}).get("kind") in STORE_KINDS | {"external_service"}:
            return {"codeatlas.entity": ident}
        path = self._file(ident)
        if path:
            return {"code.file.path": path, "code.function.name": ident.rsplit("/", 1)[-1]}
        return {"codeatlas.entity": ident}

    def _words(self, ident: str) -> set[str]:
        entity = self.entities.get(ident, {})
        words = [ident.rsplit("/", 1)[-1], str(entity.get("name", ""))]
        words += [str(t) for t in entity.get("tech") or []] + [
            str(t) for t in entity.get("tags") or []
        ]
        out = {t for w in words for t in slug(w).split("-") if t}
        parent = entity.get("parent")
        if entity.get("kind") in STORE_KINDS - {"datastore"} and parent in self.entities:
            out |= self._words(parent)  # A topic in Kafka is a Kafka thing.
        return out

    def _detail(self, ident: str, step: dict[str, Any]) -> dict[str, Any]:
        """What the call at this step used, in the attributes real instrumentation sends."""
        entity = self.entities.get(ident, {})
        kind = str(entity.get("kind", ""))
        runtime = entity.get("runtime") or {}
        link = self.links.get(step.get("via", "")) or {}
        out: dict[str, Any] = {}
        routes = [str(r) for r in runtime.get("routes") or []]
        if routes and kind != "external_service":
            # Earlier routes are called more often, as the first listed usually are.
            route = self.random.choices(routes, [1 / (i + 1) for i in range(len(routes))])[0]
            method, template = split_route(route)
            out["http.route"] = template
            out["http.request.method"] = (method or "GET").upper()
        if kind in STORE_KINDS:
            linked = str(link.get("kind", ""))
            write = linked in WRITE_LINKS or (
                linked not in READ_LINKS and self.random.random() < 0.3
            )
            name = str(entity.get("name") or ident.rsplit("/", 1)[-1])
            if kind in MESSAGE_KINDS or self._words(ident) & MESSAGE_TECH:
                out["messaging.operation.type"] = "publish" if write else "receive"
                out["messaging.destination.name"] = name
            else:
                out["db.operation.name"] = (
                    self.random.choice(("INSERT", "UPDATE")) if write else "SELECT"
                )
                if kind != "datastore":
                    out["db.collection.name"] = name
        if kind == "external_service":
            hosts = [str(h) for h in runtime.get("hosts") or []]
            host = (
                hosts[0].replace("*.", "api.")
                if hosts
                else f"{slug(ident.rsplit('/', 1)[-1])}.example.com"
            )
            out["server.address"] = host
            if self._words(ident) & AI_WORDS:
                out["gen_ai.operation.name"] = "chat"
                out["gen_ai.usage.input_tokens"] = round(600 * self.random.lognormvariate(0, 0.6))
                out["gen_ai.usage.output_tokens"] = round(220 * self.random.lognormvariate(0, 0.6))
            elif routes:
                out["url.template"] = split_route(self.random.choice(routes))[1]
            else:
                # One endpoint per link into it: what each caller asks for.
                what = (
                    link.get("label")
                    or link.get("verb")
                    or str(link.get("from", "")).rsplit("/", 1)[-1]
                )
                out["url.template"] = f"/{slug(str(what)) or 'v1'}"
        return out

    def _station(self, ident: str) -> dict[str, Any]:
        found = self.profile.stations.get(ident)
        if found is None:
            kind = str(self.entities.get(ident, {}).get("kind", ""))
            found = {
                "ms": KIND_MS.get(kind, 1.0 + 20.0 * _stable(ident) ** 2),
                "error_rate": KIND_ERRORS.get(kind, DEFAULT_ERRORS),
            }
            self.profile.stations[ident] = found
        return found

    def _duration(self, ident: str, strain: float) -> float:
        typical = float(self._station(ident).get("ms", 5.0)) * self.profile.latency * strain
        return round(max(0.05, typical * self.random.lognormvariate(0, 0.45)), 2)

    def _bytes(self, ident: str) -> int:
        """How much one call here carries: the station's own figure, else a guess from its kind."""
        typical = self._station(ident).get("bytes")
        if typical is None:
            kind = str(self.entities.get(ident, {}).get("kind", ""))
            typical = KIND_BYTES.get(kind, DEFAULT_BYTES * (0.4 + 1.2 * _stable(ident + "#bytes")))
        return max(1, round(float(typical) * self.random.lognormvariate(0, 0.7)))

    def _pick_flow(self) -> dict[str, Any] | None:
        weights = []
        ids = []
        for fid in self.flows:
            share = float(self.profile.flows.get(fid, {}).get("share", 1.0))
            if share > 0:
                ids.append(fid)
                weights.append(share)
        if not ids:
            return None
        return self.flows[self.random.choices(ids, weights)[0]]

    # -- traffic -------------------------------------------------------------------------

    def tick(self, start: float, end: float) -> list[Event]:
        """Requests that started in ``[start, end)``, with their logs, errors and gauges."""
        events: list[Event] = []
        span = max(0.0, end - start)
        if self.flows and span:
            mean = self.load_at((start + end) / 2) * span
            # Poisson arrivals: the count in a short window varies the way real traffic does.
            n = self._poisson(mean)
            for _ in range(n):
                events += self.request(start + self.random.random() * span)
        for store, s in self.profile.stores.items():
            limit = float(s.get("limit", 50e9))
            s["used"] = min(
                0.995, float(s.get("used", 0.5)) + float(s.get("growth", 0)) * span / 3600
            )
            service = self._service(store)
            for name, value in (("db.used", round(float(s["used"]) * limit)), ("db.limit", limit)):
                events.append(
                    Event(
                        "metric",
                        end,
                        name,
                        {"service.name": service},
                        {"codeatlas.entity": store, "unit": "By"},
                        value=value,
                    )
                )
            events += self._store_gauges(store, s, service, span, end)
        return events

    def _store_gauges(
        self, store: str, s: dict[str, Any], service: str, span: float, at: float
    ) -> list[Event]:
        """A store's pool, and a cache's hits and misses or a broker's backlog, as the
        OpenTelemetry Collector's receivers name them."""
        busy = min(1.0, self.load_at(at) / max(0.5, self.profile.load * 2.5))
        words = self._words(store)
        state = self.store_state.setdefault(store, {})
        out: list[tuple[str, float, dict[str, Any]]] = []
        if words & MESSAGE_TECH or self.entities.get(store, {}).get("kind") in MESSAGE_KINDS:
            # Messages pile up under load and drain when it falls.
            lag = state.get("lag", 0.0)
            lag = max(0.0, lag + (busy - 0.45) * 40 * span + self.random.gauss(0, 3))
            state["lag"] = lag
            out.append(("kafka.consumer_group.lag_sum", round(lag), {}))
        else:
            top = int(s.get("pool", DEFAULT_POOL))
            used = max(0, min(top, round(top * (0.1 + 0.8 * busy) + self.random.gauss(0, 1))))
            out += [
                ("db.client.connection.count", used, {"db.client.connection.state": "used"}),
                ("db.client.connection.count", top - used, {"db.client.connection.state": "idle"}),
                ("db.client.connection.max", top, {}),
            ]
        if words & {slug(m) for m in MEMORY_STORES}:
            lookups = self.load_at(at) * span * 3
            state["hits"] = state.get("hits", 0.0) + lookups * 0.9
            state["misses"] = state.get("misses", 0.0) + lookups * 0.1
            out += [
                ("redis.keyspace.hits", round(state["hits"]), {}),
                ("redis.keyspace.misses", round(state["misses"]), {}),
            ]
        return [
            Event(
                "metric",
                at,
                name,
                {"service.name": service},
                {"codeatlas.entity": store, **extra},
                value=value,
            )
            for name, value, extra in out
        ]

    def _poisson(self, mean: float) -> int:
        if mean <= 0:
            return 0
        if mean > 50:
            return max(0, round(self.random.gauss(mean, math.sqrt(mean))))
        limit, k, p = math.exp(-mean), 0, 1.0
        while True:
            p *= self.random.random()
            if p <= limit:
                return k
            k += 1

    def request(self, at: float) -> list[Event]:
        flow = self._pick_flow()
        if flow is None:
            return []
        self.counter += 1
        fid = flow.get("id", "flow")
        trace = f"{self.random.getrandbits(128):032x}"
        # Under a spike things queue: times stretch and a few more calls fail.
        spike = self._spike(at)
        strain = 1.0 + 0.15 * (spike - 1.0)
        flow_errors = float(self.profile.flows.get(fid, {}).get("error_rate", 0.0))
        fail_at = (
            self.random.randrange(len(flow["steps"]))
            if self.random.random() < flow_errors * self.profile.errors
            else -1
        )
        parent: str | None = None
        spans: dict[str, str] = {}
        t = at
        events: list[Event] = []
        for i, step in enumerate(flow["steps"]):
            ident = step["at"]
            span = f"{self.random.getrandbits(64):016x}"
            # The caller is the step the link comes from when the atlas names one, else the
            # step before.
            caller = self.callers.get(step.get("via", ""))
            if caller:
                inside = [k for k in spans if k == caller or k.startswith(caller + "/")]
                if inside:
                    parent = spans[inside[-1]]
            spans[ident] = span
            duration = self._duration(ident, strain)
            rate = float(self._station(ident).get("error_rate", DEFAULT_ERRORS))
            error = i == fail_at or self.random.random() < rate * self.profile.errors * strain
            service = self._service(ident)
            attrs = self._attrs(ident)
            attrs["http.response.body.size"] = self._bytes(ident)
            attrs.update(self._detail(ident, step))
            events.append(
                Event(
                    "span",
                    t,
                    f"{fid} step {i + 1}",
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
                events.append(self._error(ident, service, attrs, trace, span, t + duration / 1000))
            slow = duration > 4 * float(self._station(ident).get("ms", 5.0)) * self.profile.latency
            if error or slow or self.random.random() < 0.02:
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
                        level="error" if error else "warn" if slow else "info",
                        body=(
                            f"{'failed' if error else 'slow' if slow else 'done'} at "
                            f"{self.entities.get(ident, {}).get('name', ident)} ({duration} ms)"
                        ),
                    )
                )
            parent = span
            t += duration / 1000 + 0.0005
            if error:
                break
        return events

    def _error(
        self, ident: str, service: str, attrs: dict[str, Any], trace: str, span: str, at: float
    ) -> Event:
        file = self._file(ident) or f"/srv/{service}/{ident.rsplit('/', 1)[-1]}.py"
        return Event(
            "error",
            at,
            "ValueError",
            {"service.name": service},
            dict(attrs),
            error=True,
            trace_id=trace,
            span_id=span,
            body=f"simulated failure in {ident}",
            frames=[
                Frame(
                    "/usr/lib/python3/site-packages/framework/run.py", "dispatch", None, 88, False
                ),
                Frame(file, ident.rsplit("/", 1)[-1], None, 10 + int(_stable(ident) * 90), True),
            ],
        )
