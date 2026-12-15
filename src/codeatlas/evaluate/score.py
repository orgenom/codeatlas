"""Scoring an atlas against expectations.

Each category is a function registered with :func:`category`. It takes an
:class:`EvalContext` and returns a :class:`Category`: what was expected, what
was matched, what was missed, and what the atlas has that nobody expected.
Third parties add categories through the ``codeatlas.eval`` entry point group.

Matching is by path and name, never by id: two runs of the same skill choose
different ids for the same thing.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from typing import Any

from ..coverage import percent_text, shown
from ..explore.check import CheckResult
from ..model import Atlas, Entity, Relationship
from ..paths import covers, normalise
from ..registry import Registry
from .expect import Expectations, Thing

#: Kinds that hold everything below them, so they are never "at" a path.
CONTAINERS = frozenset({"system", "repository", "cluster"})


@dataclass
class Category:
    name: str
    expected: int = 0
    matched: int = 0
    #: Of what the atlas shows in this category, how many were expected or allowed.
    #: None when precision means nothing here.
    precision: float | None = None
    #: The category's score, 0 to 1. Recall, or F1 when there is a precision.
    score: float = 0.0
    found: list[str] = field(default_factory=list)
    missed: list[str] = field(default_factory=list)
    unexpected: list[str] = field(default_factory=list)
    #: Anything more, such as recall per trigger kind.
    detail: dict[str, Any] = field(default_factory=dict)

    @property
    def recall(self) -> float | None:
        return None if not self.expected else self.matched / self.expected

    def finish(self) -> Category:
        recall = self.recall
        if recall is None:
            self.score = 1.0 if self.precision is None else self.precision
        elif self.precision is None or recall + self.precision == 0:
            self.score = recall if self.precision is None else 0.0
        else:
            self.score = 2 * recall * self.precision / (recall + self.precision)
        return self

    def to_dict(self) -> dict[str, Any]:
        return {**asdict(self), "recall": self.recall}


@dataclass
class EvalContext:
    atlas: Atlas
    expect: Expectations
    check: CheckResult | None = None
    entities: dict[str, Entity] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.entities = {e.id: e for e in self.atlas.entities}

    # ---------------------------------------------------------------- matching

    def at(self, entity: Entity, path: str, source: str | None = None) -> bool:
        """The entity accounts for ``path``, sits above it, or lies inside it."""
        if entity.kind in CONTAINERS:
            return False
        want = normalise(path)
        for ref in entity.source:
            if source and ref.source != source:
                continue
            have = normalise(ref.path)
            if have in ("", "."):
                continue
            if covers(have, want) or covers(want, have):
                return True
        return False

    def is_thing(self, entity: Entity, thing: Thing) -> bool:
        if thing.kind and entity.kind not in thing.kind:
            return False
        if thing.name and not named(entity, thing.name):
            return False
        return not thing.path or self.at(entity, thing.path, thing.source)

    def entry_points(self) -> list[Entity]:
        return [
            e for e in self.atlas.entities
            if (e.kind == "interface" or "entry-point" in e.tags) and "minor-entry" not in e.tags
        ]  # fmt: skip

    def reaches(self, entry: Entity, path: str, source: str | None = None) -> bool:
        """The entry point is at the path, or hands work straight to something that is.

        An ``interface`` is often drawn apart from the code that serves it, with one
        ``calls`` link to its handler: both are fair ways to map the same entry point.
        Only an interface gets the hop, and only along ``calls``: a ``main`` module that
        imports a package has not mapped that package's routes as an entry point.
        """
        if self.at(entry, path, source):
            return True
        if entry.kind != "interface":
            return False
        targets = [
            self.entities.get(r.to)
            for r in self.atlas.relationships
            if r.from_ == entry.id and r.kind == "calls"
        ]
        return any(t is not None and self.at(t, path, source) for t in targets)

    def flows_from(self, entry: Entity) -> list[str]:
        return [
            f.trigger + " " + f.name
            for f in self.atlas.flows
            if f.steps and f.steps[0].at == entry.id
        ]


def named(entity: Entity, pattern: str) -> bool:
    return bool(re.search(pattern, f"{entity.name} {entity.id}", re.I))


def _label(entity: Entity) -> str:
    paths = ", ".join(r.path for r in entity.source[:2])
    return f"{entity.id} [{entity.kind}]" + (f" ({paths})" if paths else "")


def _rel_label(rel: Relationship) -> str:
    return f"{rel.from_} -{rel.kind}-> {rel.to}"


# ------------------------------------------------------------------ registry

Scorer = Callable[[EvalContext], Category | None]
#: What `codeatlas eval` scores. Plugins: ``codeatlas.eval``.
CATEGORIES: Registry[Scorer] = Registry("eval category", group="codeatlas.eval")


def category(name: str) -> Callable[[Scorer], Scorer]:
    """Register a scoring category. A scorer returns None when it has nothing to score."""
    return CATEGORIES.register(name)


def categories() -> dict[str, Scorer]:
    return CATEGORIES.as_dict()


# ------------------------------------------------------------------ categories


@category("entry_points")
def entry_points(ctx: EvalContext) -> Category | None:
    section = ctx.expect.entry_points
    if not section.expect:
        return None
    out = Category("entry_points", expected=len(section.expect))
    entries = ctx.entry_points()
    used: set[str] = set()
    by_kind: dict[str, list[int]] = {}
    for want in section.expect:
        hits = [e for e in entries if ctx.reaches(e, want.path, want.source)]
        if want.flow:
            hits = [
                e for e in hits if any(re.search(want.flow, t, re.I) for t in ctx.flows_from(e))
            ]
        tally = by_kind.setdefault(want.trigger_kind or "?", [0, 0])
        tally[1] += 1
        label = want.path + (f" ({want.trigger_kind})" if want.trigger_kind else "")
        if hits:
            out.matched += 1
            tally[0] += 1
            used |= {e.id for e in hits}
            out.found.append(f"{label}: {', '.join(e.id for e in hits)}")
        else:
            reason = " with a matching flow" if want.flow else ""
            out.missed.append(f"{label}: no entry point reaches it{reason}")
    allowed = [
        e for e in entries if e.id not in used and any(ctx.reaches(e, p) for p in section.also_ok)
    ]
    extra = [e for e in entries if e.id not in used and e not in allowed]
    out.unexpected = [_label(e) for e in extra]
    if section.exhaustive and entries:
        out.precision = (len(entries) - len(extra)) / len(entries)
    out.detail["by_trigger_kind"] = {k: f"{n}/{t}" for k, (n, t) in sorted(by_kind.items())}
    out.detail["atlas_entry_points"] = len(entries)
    return out.finish()


@category("links")
def links(ctx: EvalContext) -> Category | None:
    section = ctx.expect.links
    if not section.expect:
        return None
    out = Category("links", expected=len(section.expect))
    for want in section.expect:
        hits = [
            r for r in ctx.atlas.relationships
            if (not want.kind or r.kind in want.kind)
            and r.from_ in ctx.entities and r.to in ctx.entities
            and ctx.is_thing(ctx.entities[r.from_], want.from_)
            and ctx.is_thing(ctx.entities[r.to], want.to)
        ]  # fmt: skip
        label = f"{_thing(want.from_)} -> {_thing(want.to)}" + (
            f" [{'|'.join(want.kind)}]" if want.kind else ""
        )
        if hits:
            out.matched += 1
            out.found.append(f"{label}: {_rel_label(hits[0])}")
        else:
            out.missed.append(label)
    return out.finish()


def _thing(thing: Thing) -> str:
    parts = [thing.path or "", f"/{thing.name}/" if thing.name else "", "|".join(thing.kind)]
    return " ".join(p for p in parts if p)


@category("externals")
def externals(ctx: EvalContext) -> Category | None:
    section = ctx.expect.externals
    if not section.expect:
        return None
    out = Category("externals", expected=len(section.expect))
    kinds = {k for want in section.expect for k in want.kind}
    shown = [e for e in ctx.atlas.entities if e.kind in kinds]
    used: set[str] = set()
    for want in section.expect:
        hits = [e for e in shown if e.kind in want.kind and named(e, want.name)]
        if hits:
            out.matched += 1
            used |= {e.id for e in hits}
            out.found.append(f"/{want.name}/: {', '.join(e.id for e in hits)}")
        else:
            out.missed.append(f"/{want.name}/ ({'|'.join(want.kind)})")
    extra = [
        e for e in shown
        if e.id not in used and not any(named(e, p) for p in section.also_ok)
    ]  # fmt: skip
    out.unexpected = [_label(e) for e in extra]
    if section.exhaustive and shown:
        out.precision = (len(shown) - len(extra)) / len(shown)
    return out.finish()


@category("flows")
def flows(ctx: EvalContext) -> Category | None:
    section = ctx.expect.flows
    if not section.expect:
        return None
    out = Category("flows", expected=len(section.expect))
    for want in section.expect:
        hits = []
        for flow in ctx.atlas.flows:
            if not re.search(want.trigger, f"{flow.trigger} {flow.name}", re.I):
                continue
            stops = [ctx.entities[s.at] for s in flow.steps if s.at in ctx.entities]
            if all(any(ctx.at(e, path) for e in stops) for path in want.visits):
                hits.append(flow.id)
        if hits:
            out.matched += 1
            out.found.append(f"/{want.trigger}/: {', '.join(hits)}")
        else:
            visits = f" visiting {', '.join(want.visits)}" if want.visits else ""
            out.missed.append(f"/{want.trigger}/{visits}")
    out.detail["atlas_flows"] = len(ctx.atlas.flows)
    return out.finish()


@category("behaviour")
def behaviour(ctx: EvalContext) -> Category | None:
    section = ctx.expect.behaviour
    wants = len(section.actors) + len(section.tables) + len(section.lifecycles)
    wants += len(section.verifies)
    if not wants:
        return None
    out = Category("behaviour", expected=wants)

    def tally(label: str, hits: list[str]) -> None:
        if hits:
            out.matched += 1
            out.found.append(f"{label}: {', '.join(hits)}")
        else:
            out.missed.append(label)

    for kind, patterns in (("actor", section.actors), ("table", section.tables)):
        for pattern in patterns:
            hits = [e.id for e in ctx.atlas.entities if e.kind == kind and named(e, pattern)]
            tally(f"{kind} /{pattern}/", hits)
    for want in section.lifecycles:
        hits = []
        for entity in ctx.atlas.entities:
            life = entity.lifecycle
            if life is None or not ctx.at(entity, want.path):
                continue
            if want.of and not re.search(want.of, life.of, re.I):
                continue
            names = [f"{s.id} {s.name}" for s in life.states]
            if all(any(re.search(p, n, re.I) for n in names) for p in want.states):
                hits.append(entity.id)
        tally(f"lifecycle at {want.path}" + (f" of /{want.of}/" if want.of else ""), hits)
    for want in section.verifies:
        hits = [
            _rel_label(r) for r in ctx.atlas.relationships
            if r.kind == "verifies" and r.from_ in ctx.entities and r.to in ctx.entities
            and ctx.is_thing(ctx.entities[r.from_], want.from_)
            and ctx.is_thing(ctx.entities[r.to], want.to)
        ]  # fmt: skip
        tally(f"verifies {_thing(want.from_)} -> {_thing(want.to)}", hits[:1])
    return out.finish()


@category("forbidden")
def forbidden(ctx: EvalContext) -> Category | None:
    section = ctx.expect.forbidden
    if not (section.entity_paths or section.entity_names):
        return None
    out = Category("forbidden")
    for entity in ctx.atlas.entities:
        refs = [normalise(r.path) for r in entity.source if normalise(r.path) not in ("", ".")]
        under = [g for g in section.entity_paths if refs and all(covers(g, p) for p in refs)]
        names = [p for p in section.entity_names if named(entity, p)]
        if under or names:
            out.unexpected.append(f"{_label(entity)}: matches {', '.join(under + names)}")
    out.score = 0.0 if out.unexpected else 1.0
    return out


@category("gates")
def gates(ctx: EvalContext) -> Category | None:
    if ctx.check is None:
        return None
    out = Category("gates", expected=len(ctx.check.gates))
    for gate in ctx.check.gates:
        if gate.passed:
            out.matched += 1
            out.found.append(gate.name)
        else:
            out.missed.append(f"{gate.name}: {gate.summary}")
    return out.finish()


@category("coverage")
def coverage(ctx: EvalContext) -> Category | None:
    if ctx.check is None or not ctx.check.coverage:
        return None
    lowest = min(c.percent for c in ctx.check.coverage)
    out = Category("coverage")
    out.found = [f"{c.source} {percent_text(c.percent)}" for c in ctx.check.coverage]
    out.score = min(1.0, lowest / ctx.expect.coverage_target)
    out.detail["lowest_percent"] = shown(lowest)
    return out


DEFAULT_WEIGHTS: dict[str, float] = {"richness": 0.0}


@category("richness")
def richness(ctx: EvalContext) -> Category | None:
    from .richness import score_atlas

    report = score_atlas(ctx.atlas)
    out = Category("richness")
    out.score = round(report.score, 3)
    out.detail = {f.name: round(f.score, 2) for f in report.families}
    out.missed = [f"{f.name}: {', '.join(f.missing[:3])}" for f in report.families if f.missing]
    out.found = [f"{f.name} {f.matched}/{f.total}" for f in report.families]
    return out


# ------------------------------------------------------------------ the whole


@dataclass
class EvalResult:
    name: str
    atlas: str
    categories: list[Category]
    weights: dict[str, float]
    target: dict[str, Any] = field(default_factory=dict)

    @property
    def score(self) -> float:
        total = sum(
            self.weights.get(c.name, DEFAULT_WEIGHTS.get(c.name, 1.0)) for c in self.categories
        )
        if not total:
            return 0.0
        return (
            sum(
                c.score * self.weights.get(c.name, DEFAULT_WEIGHTS.get(c.name, 1.0))
                for c in self.categories
            )
            / total
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "atlas": self.atlas,
            "target": self.target,
            "score": round(self.score, 3),
            "categories": [c.to_dict() for c in self.categories],
        }

    def format(self, *, verbose: bool = False) -> str:
        lines = [f"# {self.name}: score {self.score:.2f}  ({self.atlas})", ""]
        for c in self.categories:
            recall = "" if c.recall is None else f"recall {c.matched}/{c.expected} ({c.recall:.0%})"
            precision = "" if c.precision is None else f"precision {c.precision:.0%}"
            weight = self.weights.get(c.name, DEFAULT_WEIGHTS.get(c.name, 1.0))
            also = f"  weight {weight:g}" if weight != 1.0 else ""
            lines.append(f"{c.name:<13} {c.score:.2f}  {recall:<22} {precision}{also}".rstrip())
            for key, value in c.detail.items():
                lines.append(f"    {key}: {value}")
            lines += [f"    missed: {m}" for m in c.missed]
            lines += [f"    unexpected: {u}" for u in c.unexpected]
            if verbose:
                lines += [f"    found: {f}" for f in c.found]
        return "\n".join(lines) + "\n"


def evaluate(
    atlas: Atlas, expect: Expectations, *, check: CheckResult | None = None, label: str = ""
) -> EvalResult:
    ctx = EvalContext(atlas, expect, check)
    scored = [c for fn in categories().values() if (c := fn(ctx)) is not None]
    return EvalResult(expect.name, label, scored, expect.weights,
                      expect.target.model_dump(exclude_none=True))  # fmt: skip
