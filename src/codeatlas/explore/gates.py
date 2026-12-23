"""Gates: the rules that say an atlas is finished.

An agent does not decide for itself that it is done. It runs ``codeatlas
check`` and works on whatever gate is still closed.

A gate is a function taking a :class:`GateContext` and returning a
:class:`GateResult`. It joins the list with the :func:`gate` decorator. Third
parties add gates through the ``codeatlas.gates`` entry point group.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from ..coverage import SourceCoverage, percent_text
from ..model import Atlas, Note, Relationship
from ..model.story import walk
from ..registry import Registry
from ..validate import Report


@dataclass
class Thresholds:
    min_coverage: float = 90.0
    min_evidence: float = 80.0
    #: How many things to do a gate lists before it says "and N more".
    todo_limit: int = 12
    #: A story plays as scenes, one per top-level beat that is not a moment. More than this
    #: many reads as long (advisory).
    max_scenes: int = 8
    #: A flow's hops from one part of the code to another. More than this many reads as
    #: complicated (advisory).
    max_flow_hops: int = 8


@dataclass
class GateContext:
    atlas: Atlas | None
    report: Report
    coverage: list[SourceCoverage]
    roots: dict[str, Path]
    thresholds: Thresholds
    #: Each source's survey, by source id, when the check was given the work folder.
    surveys: dict[str, dict[str, Any]] = field(default_factory=dict)
    #: Proposal files the Team phase wrote in the work folder, by source id.
    proposed: dict[str, Path] = field(default_factory=dict)
    #: What ``codeatlas scaffold`` proposed, by source id (the work folder's scaffold.json).
    scaffold: dict[str, Any] = field(default_factory=dict)


@dataclass
class GateResult:
    name: str
    passed: bool
    summary: str
    todo: list[str] = field(default_factory=list)
    #: Worth a look, but they do not keep the gate open.
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


Gate = Callable[[GateContext], GateResult]
#: What `codeatlas check` requires before it calls an atlas finished. Plugins: ``codeatlas.gates``.
GATES: Registry[Gate] = Registry("gate", group="codeatlas.gates")


def gate(name: str) -> Callable[[Gate], Gate]:
    return GATES.register(name)


def gates() -> dict[str, Gate]:
    return GATES.as_dict()


def _by_code(ctx: GateContext, *codes: str) -> list[str]:
    found = [d for d in ctx.report.sorted() if d.code in codes]
    return [f"{d.code} {d.path}: {d.message}" for d in found]


def _cut(items: list[str], limit: int) -> list[str]:
    extra = len(items) - limit
    return items if extra <= 0 else items[:limit] + [f"... and {extra} more"]


@gate("valid")
def valid(ctx: GateContext) -> GateResult:
    errors = [d for d in ctx.report.errors if not d.code.startswith("E5")]
    todo = [f"{d.code} {d.path}: {d.message}" for d in errors]
    summary = "No errors." if not errors else f"{len(errors)} error(s)."
    return GateResult("valid", not errors, summary, _cut(todo, ctx.thresholds.todo_limit))


@gate("description")
def description(ctx: GateContext) -> GateResult:
    """The atlas says in a sentence or two what the whole thing is."""
    if ctx.atlas is None:
        return GateResult("description", False, "Not checked: the atlas is not valid yet.")
    if (ctx.atlas.meta.description or "").strip():
        return GateResult("description", True, "The map says what the system is.")
    todo = ['Write {"meta": {"description": "..."}} in 05-system.json: what it is and who for.']
    return GateResult("description", False, "Nothing says what the system is.", todo)


def _moved_quotes(ctx: GateContext) -> list[str]:
    """Citations made by quote whose lines no longer start with that quote."""
    from .cite import quote_still_there

    assert ctx.atlas is not None
    data = ctx.atlas.model_dump(by_alias=True, exclude_none=True)
    texts: dict[Path, str | None] = {}
    out: list[str] = []

    def visit(node: object, pointer: str) -> None:
        if isinstance(node, dict):
            quote, lines = node.get("x-quote"), node.get("lines")
            root = ctx.roots.get(str(node.get("source")))
            if quote and lines and root is not None and node.get("path"):
                file = root / str(node["path"])
                if file not in texts:
                    try:
                        texts[file] = file.read_text(encoding="utf-8", errors="replace")
                    except OSError:
                        texts[file] = None
                text = texts[file]
                if text is not None and not quote_still_there(text, quote, (lines[0], lines[1])):
                    out.append(
                        f"{pointer}: {node['path']} lines {lines[0]}-{lines[1]} no longer start "
                        f"with {quote[:50]!r}. Assemble again to find it."
                    )
            for key, value in node.items():
                visit(value, f"{pointer}/{key}")
        elif isinstance(node, list):
            for i, value in enumerate(node):
                visit(value, f"{pointer}/{i}")

    visit(data, "")
    return out


@gate("sources")
def sources(ctx: GateContext) -> GateResult:
    if ctx.atlas is None:
        return GateResult("sources", False, "Not checked: the atlas is not valid yet.")
    missing = [s.id for s in ctx.atlas.sources if s.id not in ctx.roots]
    if missing:
        todo = [f"Pass --root {name}=<folder>" for name in missing]
        return GateResult("sources", False, "Some sources have no local folder.", todo)
    bad = _by_code(ctx, "E501", "E502") + _moved_quotes(ctx)
    summary = "Every cited path and line exists." if not bad else f"{len(bad)} bad reference(s)."
    return GateResult("sources", not bad, summary, _cut(bad, ctx.thresholds.todo_limit))


@gate("entry-points")
def entry_points(ctx: GateContext) -> GateResult:
    if ctx.atlas is None:
        return GateResult("entry-points", False, "Not checked: the atlas is not valid yet.")
    entries = [e for e in ctx.atlas.entities if e.kind == "interface" or "entry-point" in e.tags]
    if not entries:
        todo = ["Tag the entities where work starts with `entry-point`."]
        return GateResult("entry-points", False, "No entry point is marked.", todo)
    if not ctx.atlas.flows:
        return GateResult(
            "entry-points", False, "There are no flows.", ["Write a flow per trigger."]
        )
    bad = _by_code(ctx, "W409") + _by_code(ctx, "W421")
    minor = sum(1 for e in ctx.atlas.entities if "minor-entry" in e.tags)
    also = f" {minor} minor entries need no flow." if minor else ""
    summary = (
        f"All {len(entries)} entry points appear in a flow.{also}"
        if not bad
        else f"{len(bad)} of {len(entries) + minor} entry points are unfinished."
    )
    return GateResult("entry-points", not bad, summary, _cut(bad, ctx.thresholds.todo_limit))


@gate("flow-starts")
def flow_starts(ctx: GateContext) -> GateResult:
    bad = _by_code(ctx, "W413", "W414")
    summary = "Every flow starts at an entry point." if not bad else f"{len(bad)} flow(s) do not."
    return GateResult("flow-starts", not bad, summary, _cut(bad, ctx.thresholds.todo_limit))


@gate("stories")
def stories(ctx: GateContext) -> GateResult:
    """Flows alone are single paths. Stories say how they add up to what someone does."""
    if ctx.atlas is None:
        return GateResult("stories", False, "Not checked: the atlas is not valid yet.")
    count = len(ctx.atlas.stories)
    if not count:
        if _by_code(ctx, "I403"):
            todo = ["Write a story for each thing a person does end to end, composed from flows."]
            return GateResult("stories", False, "There are flows but no story.", todo)
        return GateResult("stories", True, "Too few flows to need a story.")
    bad = _by_code(ctx, "W415", "W416")
    summary = (
        f"{count} stories, each joining at least two flows."
        if not bad
        else f"{len(bad)} thin story or empty choice."
    )
    return GateResult("stories", not bad, summary, _cut(bad, ctx.thresholds.todo_limit))


@gate("coverage")
def coverage(ctx: GateContext) -> GateResult:
    if ctx.atlas is None or not ctx.coverage:
        return GateResult("coverage", False, "Not measured: no source had a local folder.")
    floor = ctx.thresholds.min_coverage
    low = [c for c in ctx.coverage if c.percent < floor]
    parts = ", ".join(f"{c.source} {percent_text(c.percent)}" for c in ctx.coverage)
    todo: list[str] = []
    for result in low:
        listed = _cut(result.uncovered, ctx.thresholds.todo_limit)
        todo += [f"{result.source}: {path}" for path in listed]
    hint = (
        ["Account for these in an entity's `source`, or add them to the source's `ignore` "
         "if they are not code a reader needs."]
        if todo
        else []
    )  # fmt: skip
    wide = sorted({eid for c in ctx.coverage for eid in c.catch_all})
    if wide and todo:
        hint.append(
            f"A source of `.` ({', '.join(wide[:3])}) is not counted: it covers everything, "
            f"so it shows nothing about what the map misses."
        )
    return GateResult("coverage", not low, f"{parts} (need {floor:.0f}%).", hint + todo)


@gate("evidence")
def evidence(ctx: GateContext) -> GateResult:
    if ctx.atlas is None:
        return GateResult("evidence", False, "Not checked: the atlas is not valid yet.")
    atlas = ctx.atlas
    notes = [(e.id, n) for e in atlas.entities for n in e.notes]
    notes += [(f"{r.from_}>{r.to}", n) for r in atlas.relationships for n in r.notes]
    notes += [(g.id, n) for g in atlas.groups for n in g.notes]
    # Flows, stories and constraints carry notes too, and theirs count the same.
    notes += [(f"{f.id} step {j + 1}", n) for f in atlas.flows
              for j, step in enumerate(f.steps) for n in step.notes]  # fmt: skip
    notes += [(f"{s.id}{pointer}", n) for s in atlas.stories
              for pointer, beat in walk(s.beats, "") for n in beat.notes]  # fmt: skip
    notes += [(c.id, n) for c in atlas.constraints for n in c.notes]
    if not notes:
        return GateResult("evidence", False, "There are no notes.", ["Write notes with evidence."])
    bare = [(owner, n) for owner, n in notes if not n.evidence]
    percent = 100.0 * (len(notes) - len(bare)) / len(notes)
    floor = ctx.thresholds.min_evidence
    todo = [f"{owner}: [{n.aspect}] {n.text[:70]}" for owner, n in bare]
    return GateResult(
        "evidence",
        percent >= floor,
        f"{percent:.0f}% of {len(notes)} notes cite a source (need {floor:.0f}%).",
        _cut(todo, ctx.thresholds.todo_limit) if percent < floor else [],
    )


@gate("joined")
def joined(ctx: GateContext) -> GateResult:
    """With several codebases, none may be an island: each links to something outside itself."""
    if ctx.atlas is None:
        return GateResult("joined", False, "Not checked: the atlas is not valid yet.")
    parents = {e.id: e.parent for e in ctx.atlas.entities}
    repositories = {e.id for e in ctx.atlas.entities if e.kind == "repository"}
    if len(repositories) < 2:
        return GateResult("joined", True, "One codebase, nothing to join.")

    def home(entity_id: str | None) -> str | None:
        seen: set[str] = set()
        while entity_id and entity_id not in seen:
            if entity_id in repositories:
                return entity_id
            seen.add(entity_id)
            entity_id = parents.get(entity_id)
        return None

    reaching_out = set()
    for rel in ctx.atlas.relationships:
        ends = home(rel.from_), home(rel.to)
        if ends[0] != ends[1]:
            reaching_out |= {end for end in ends if end}
    islands = sorted(repositories - reaching_out)
    todo = [f"'{name}' has no link to anything outside itself." for name in islands]
    summary = (
        f"All {len(repositories)} codebases link to something outside themselves."
        if not islands
        else f"{len(islands)} of {len(repositories)} codebases are islands."
    )
    return GateResult("joined", not islands, summary, todo)


@gate("connected")
def connected(ctx: GateContext) -> GateResult:
    """Nothing drawn is an island, unless the atlas says so on purpose."""
    if ctx.atlas is None:
        return GateResult("connected", False, "Not checked: the atlas is not valid yet.")
    bad = _by_code(ctx, "W408", "W420")
    alone = sum(1 for e in ctx.atlas.entities if "standalone" in e.tags)
    also = f" {alone} marked `standalone`." if alone else ""
    summary = (
        f"Every entity is linked or in a flow.{also}"
        if not bad
        else f"{len(bad)} entities are linked to nothing.{also}"
    )
    return GateResult("connected", not bad, summary, _cut(bad, ctx.thresholds.todo_limit))


#: Note aspects that can explain a loop or a link against the layers.
EXPLAINING = ("why", "rule")
#: Note aspects that acknowledge a link that breaks one of the atlas's own rules.
ACKNOWLEDGING = ("risk", "why", "rule")


def _says(notes: list[Note], aspects: tuple[str, ...]) -> bool:
    return any(n.aspect in aspects for n in notes)


def _link(rel: Relationship) -> str:
    """How to find a relationship in the fragments."""
    ends = f"{rel.from_} -{rel.kind}-> {rel.to}"
    return f"link '{rel.id}' ({ends})" if rel.id else f"link {ends}"


@gate("health")
def health(ctx: GateContext) -> GateResult:
    """The atlas keeps its own rules. Loops and links against the layers are worth a look.

    A broken constraint keeps the gate open until the link, the rule (an `except`
    entry allows a link on purpose) or a note on the link says which is true. A
    loop or a link against the layers only warns: real systems have them. Only a
    `why` or `rule` note on a link explains: on one of the loop's own links for a
    loop, on that link for a link against the layers. A note on an entity never
    does, however it is worded. Explained findings are not repeated.
    """
    if ctx.atlas is None:
        return GateResult("health", False, "Not checked: the atlas is not valid yet.")
    from ..health import check

    atlas = ctx.atlas
    found = check(atlas)
    rels = atlas.relationships

    todo: list[str] = []
    known: list[str] = []
    for finding in found.broken:
        rel = rels[finding.relationships[0]]
        if _says(rel.notes, ACKNOWLEDGING):
            known.append(f"Known breach of '{finding.constraint}': {_link(rel)} has a note on it.")
            continue
        todo.append(
            f"{_link(rel)} breaks constraint '{finding.constraint}': {finding.text} "
            f"Open the evidence. If the link is wrong, fix it in its fragment. If the rule is "
            f"wrong or too wide, correct the constraint; if the rule's own source allows this "
            f"link, add it to the constraint's `except` with `why` and evidence. If the code "
            f"really breaks the rule, keep the link and add a `risk` note to it that cites the "
            f"line."
        )  # fmt: skip

    def explained(inside: list[int]) -> bool:
        """A loop is explained by a note on one of its own links, never by an entity's note."""
        return any(_says(rels[i].notes, EXPLAINING) for i in inside)

    warnings: list[str] = []
    quiet = 0
    for finding in found.cycles:
        if explained(finding.relationships):
            quiet += 1
            continue
        links = "; ".join(_link(rels[i]) for i in finding.relationships[:4])
        more = len(finding.relationships) - 4
        links += f"; and {more} more" if more > 0 else ""
        warnings.append(
            f"Loop: {finding.text} Links: {links}. If a link is wrong, fix it. If the loop is "
            f"real and deliberate, add a `why` note to one of these links saying why."
        )
    for finding in found.against_grain:
        rel = rels[finding.relationships[0]]
        if _says(rel.notes, EXPLAINING):
            quiet += 1
            continue
        warnings.append(
            f"Against the layers: {finding.text} Check {_link(rel)}: fix its direction or "
            f"kind if wrong, fix the layer `order` if the layers are wrong, or add a `why` "
            f"note to the link if the code does this on purpose."
        )

    parts = []
    if todo:
        parts.append(f"{len(todo)} link(s) break the atlas's own constraints.")
    else:
        parts.append(f"No unexplained breach of {len(atlas.constraints)} constraint(s).")
    if warnings:
        parts.append(f"{len(warnings)} loop(s) or link(s) against the layers to look at.")
    if quiet or known:
        parts.append(f"{quiet + len(known)} explained by notes.")
    limit = ctx.thresholds.todo_limit
    return GateResult(
        "health", not todo, " ".join(parts), _cut(todo, limit), _cut(warnings + known, limit)
    )


#: Survey literal kinds that name a table or collection a line uses. The tables a file
#: defines are the survey's ``tables`` findings (format 0.2 packs); both count.
TABLE_LITERALS = ("table", "collection")


def table_names(survey: dict[str, Any]) -> set[str]:
    """The table and collection names a survey found: defined (``tables``) or used."""
    names = {str(t.get("name")) for t in survey.get("tables", []) if t.get("name")}
    names |= {
        str(x.get("value")) for x in survey.get("literals", []) if x.get("kind") in TABLE_LITERALS
    }
    return names


#: A type or field that names states: ``enum OrderStatus``, ``status = "paid"``.
STATE_HINT = re.compile(
    r"\b(?:enum|class|type)\s+\w*(?:Status|State)\b"
    r"|\b(?:status|state)\s*(?:=|==|:)\s*[\"'][a-z_]{3,}[\"']",
    re.I,
)
#: States of the plumbing, not of anything the system is about: a health check's
#: ``ServingStatus``, a socket's ``ReadyState``, an HTTP ``StatusCode``.
PLUMBING_STATE = re.compile(
    r"(?:Serving|Health|Http|Https|Response|Request|Exit|Ready|Connection|Connectivity|Socket"
    r"|Channel|Rpc|Grpc|Span|Trace|Load|Loading|Fetch|Query|Mutation|Async|Promise|Thread|Task"
    r"|Process|Lifecycle|Component|App|Ui|View|Form|Redux|Store|Root|Initial|Default)"
    r"(?:Status|State)\b|StatusCode\b",
)
#: Configuration and markup say ``status="WARN"`` about themselves, not about a lifecycle.
STATE_SKIP_SUFFIXES = frozenset({
    ".xml", ".yml", ".yaml", ".json", ".toml", ".ini", ".cfg", ".conf", ".properties", ".html",
    ".htm", ".css", ".scss", ".md", ".txt", ".svg", ".lock", ".csv", ".tf", ".tfvars", ".env",
})  # fmt: skip
#: Contracts copied in from elsewhere: the health and reflection protocols, Google's types.
STATE_SKIP_PATHS = re.compile(
    r"(?:^|/)(?:grpc/(?:health|reflection|channelz)|google/(?:protobuf|rpc|api))/"
)
#: Files larger than this are not scanned for state hints.
STATE_SCAN_BYTES = 200_000
#: Entry point trigger kinds where someone or something outside the code acts.
OUTSIDE_TRIGGERS = ("person", "request", "timer", "event")


@gate("behaviour")
def behaviour(ctx: GateContext) -> GateResult:
    """Phase 6b is optional, so it is easy to skip. Say when the code suggests it was.

    Never keeps the gate open: each signal is a warning that names what the
    survey or the atlas shows, and what to add if the code really has it.
    """
    if ctx.atlas is None:
        return GateResult("behaviour", False, "Not checked: the atlas is not valid yet.")
    from .surveytext import place_of

    atlas = ctx.atlas
    kinds = {e.kind for e in atlas.entities}
    warnings: list[str] = []

    tests = sorted(
        path for survey in ctx.surveys.values()
        for path in (survey.get("files") or {}) if place_of(path) == "tests"
    )  # fmt: skip
    if tests and not any(r.kind == "verifies" for r in atlas.relationships):
        warnings.append(
            f"Tests: the survey counts {len(tests)} test file(s) ({', '.join(tests[:3])}) and "
            f"no link is `verifies`. Add one `verifies` link from each test module to what it "
            f"checks, and tag the test package `tests` (phase 6b, Tests)."
        )

    tables = sorted(set().union(*(table_names(s) for s in ctx.surveys.values())))
    if len(tables) >= 2 and "table" not in kinds:
        warnings.append(
            f"Tables: the survey found {len(tables)} table or collection names "
            f"({', '.join(tables[:4])}) and the atlas has no `table`. If two or more entities "
            f"use different ones, add the tables and point `reads`/`writes` at them "
            f"(phase 6b, Tables)."
        )

    outside = sorted({
        f"{item.get('path')} ({item.get('trigger_kind')})" for survey in ctx.surveys.values()
        for item in survey.get("entry_points", [])
        if item.get("trigger_kind") in OUTSIDE_TRIGGERS
    })  # fmt: skip
    entities = {e.id: e for e in atlas.entities}
    at_interface = [
        f.id for f in atlas.flows
        if f.steps and getattr(entities.get(f.steps[0].at), "kind", None) == "interface"
    ]  # fmt: skip
    if (outside or at_interface) and "actor" not in kinds:
        seen = ", ".join(at_interface[:3]) or ", ".join(outside[:3])
        what = "flow(s) start at an interface" if at_interface else "entry point(s) wait on "
        what += "" if at_interface else "someone or a timer"
        count = len(at_interface) or len(outside)
        warnings.append(
            f"Actors: {count} {what} ({seen}) and the atlas has no `actor`. Add one per role "
            f"that starts them (a client, an admin, a cron service), linked to where it acts, "
            f"and give the first step `via` that link (phase 6b, Actors)."
        )

    states = [] if any(e.lifecycle for e in atlas.entities) else _state_hints(ctx)
    if states:
        warnings.append(
            f"Lifecycles: no entity has a `lifecycle`, and these lines look like named states: "
            f"{', '.join(states)}. Open them. If something moves through those states, add "
            f"the lifecycle to the entity whose code decides the moves (phase 6b, Lifecycles)."
        )

    summary = (
        f"{len(warnings)} sign(s) that phase 6b has more to record."
        if warnings
        else "Nothing suggests phase 6b was skipped."
    )
    return GateResult("behaviour", True, summary, warnings=warnings)


def _state_hints(ctx: GateContext, most: int = 3) -> list[str]:
    """A few ``path:line`` places in main code that look like named states."""
    from .surveytext import place_of

    found: list[str] = []
    for source, survey in ctx.surveys.items():
        root = ctx.roots.get(source)
        if root is None:
            continue
        for path in survey.get("files") or {}:
            if place_of(path) != "main":
                continue
            if Path(path).suffix.lower() in STATE_SKIP_SUFFIXES or STATE_SKIP_PATHS.search(path):
                continue
            file = root / path
            try:
                if file.stat().st_size > STATE_SCAN_BYTES:
                    continue
                text = file.read_text(encoding="utf-8")
            except (OSError, UnicodeDecodeError):
                continue
            match = next(
                (m for m in STATE_HINT.finditer(text) if not PLUMBING_STATE.search(m.group(0))),
                None,
            )
            if match:
                found.append(f"{path}:{text.count(chr(10), 0, match.start()) + 1}")
                if len(found) >= most:
                    return found
    return found


@gate("team")
def team(ctx: GateContext) -> GateResult:
    """Every source says how to run it, and who looks after it is written down or proposed."""
    from ..team import teamfile
    from ..team.codeowners import find as find_codeowners

    if ctx.atlas is None:
        return GateResult("team", False, "Not checked: the atlas is not valid yet.")
    todo = _by_code(ctx, "W430")
    for source in ctx.atlas.sources:
        root = ctx.roots.get(source.id)
        if root is None:
            continue
        has = [
            root / name for name in (teamfile.PATH, teamfile.PROPOSED) if (root / name).is_file()
        ]
        if source.id in ctx.proposed and ctx.proposed[source.id].is_file():
            has.append(ctx.proposed[source.id])
        if not has and find_codeowners(root) is None:
            todo.append(
                f"{source.id}: nothing says who looks after it. Run the Team phase: "
                "`codeatlas team scan <work>`, then write <work>/team/<source>.proposed.toml."
            )
        for path in has:
            try:
                teamfile.read_file(path)
            except teamfile.TeamFileError as exc:
                todo.append(f"{source.id}: {exc}")
    summary = (
        "Every source has run-it commands, and ownership is written down or proposed."
        if not todo
        else f"{len(todo)} thing(s) a team needs are missing."
    )
    return GateResult("team", not todo, summary, _cut(todo, ctx.thresholds.todo_limit))


@gate("richness")
def richness(ctx: GateContext) -> GateResult:
    """Closed once the atlas explains anything at all: some notes, flows and, with three flows
    or more, stories. The gaps in each family, and in roles, triggers, stores, protocols and
    regions, are advice.
    """
    if ctx.atlas is None:
        return GateResult("richness", False, "Not checked: the atlas is not valid yet.")
    from ..evaluate.richness import score_atlas

    report = score_atlas(ctx.atlas)
    warnings = [
        f"{fam.name}: {item}" for fam in report.families for item in fam.missing[:4]
    ]
    summary = (
        f"richness {report.score:.0%}; all families populated."
        if not warnings
        else f"richness {report.score:.0%} ({len(warnings)} gap(s); advisory)."
    )
    if report.silent:
        summary = f"richness {report.score:.0%}; the atlas has no {' and no '.join(report.silent)}."
    return GateResult(
        "richness",
        not report.silent,
        summary,
        [f"write {name}" for name in report.silent],
        warnings=_cut(warnings, ctx.thresholds.todo_limit),
    )


def _component(atlas: Atlas, entity_id: str) -> str:
    """The part of the code a place is in: the first thing under its repository that is
    not just a grouping. The viewer's story scenes count a hop between two of these."""
    by_id = {e.id: e for e in atlas.entities}
    chain: list[str] = []
    at: str | None = entity_id
    while at is not None and at in by_id and at not in chain:
        chain.append(at)
        at = by_id[at].parent
    chain.reverse()
    repo = next((i for i, a in enumerate(chain) if by_id[a].kind == "repository"), -1)
    for a in chain[repo + 1 :]:
        if by_id[a].kind not in ("cluster", "system"):
            return a
    return entity_id


@gate("scenes")
def scenes(ctx: GateContext) -> GateResult:
    """Non-blocking: stories short enough to watch, and steps that say what they are for.

    The viewer plays a story as scenes: one per top-level beat, with the moments before it
    folded in. Each step that has `asks` and `gives` is a question and an answer at its part;
    a step with neither only passes the work along.
    """
    if ctx.atlas is None:
        return GateResult("scenes", False, "Not checked: the atlas is not valid yet.")
    atlas = ctx.atlas
    limits = ctx.thresholds
    warnings: list[str] = []
    for story in atlas.stories:
        count = sum(1 for beat in story.beats if beat.kind != "moment") or 1
        if count > limits.max_scenes:
            warnings.append(
                f"{story.id}: {count} scenes. Aim for {limits.max_scenes} or fewer: put flows "
                f"that belong together in one `repeat`, `together` or `choice` beat, or split "
                f"the story."
            )
    for flow in atlas.flows:
        parts = [_component(atlas, step.at) for step in flow.steps]
        hops = sum(1 for a, b in zip(parts, parts[1:], strict=False) if a != b)
        if hops > limits.max_flow_hops:
            warnings.append(
                f"{flow.id}: {hops} hops between parts. Aim for {limits.max_flow_hops} or "
                f"fewer: end the flow where the person has their answer and trace the rest "
                f"as its own flow."
            )
        if len(flow.steps) >= 3 and not any(step.asks or step.gives for step in flow.steps):
            warnings.append(
                f"{flow.id}: no step says what it `asks` and `gives`, so playback cannot show "
                f"what each stop is for."
            )
    summary = (
        "Every story fits in a handful of scenes and every flow says what its stops are for."
        if not warnings
        else f"{len(warnings)} story or flow reads long or unexplained (advisory)."
    )
    return GateResult(
        "scenes", True, summary, warnings=_cut(warnings, ctx.thresholds.todo_limit)
    )


@gate("scaffold")
def scaffold(ctx: GateContext) -> GateResult:
    """Non-blocking: what the run changed from the scaffold, and whether it said why.

    Two runs agree where both keep the scaffold. Every part dropped, part moved to
    another region, flow start left untraced or landmark taken away is listed; one
    with a note that names the part (on it, its region or the repository) counts as
    explained.
    """
    if not ctx.scaffold:
        return GateResult("scaffold", True, "No scaffold in the work folder (codeatlas scaffold).")
    if ctx.atlas is None:
        return GateResult("scaffold", False, "Not checked: the atlas is not valid yet.")
    from .scaffold import compare_to_scaffold

    doc = ctx.atlas.model_dump(mode="json", by_alias=True, exclude_none=True)
    explained: list[str] = []
    unexplained: list[str] = []
    total = {"parts": 0, "kept": 0, "moved": 0, "starts": 0, "traced": 0, "off_starts": 0,
             "finer_links": 0, "inner_links": 0}  # fmt: skip
    for report in ctx.scaffold.values():
        ok, todo, counts = compare_to_scaffold(doc, report)
        explained += ok
        unexplained += todo
        for key in total:
            total[key] += counts.get(key, 0)
    summary = (
        f"kept {total['kept']} of {total['parts']} scaffold parts, {total['moved']} moved region, "
        f"{total['traced']} of {total['starts']} flow starts traced, "
        f"{total['off_starts']} flow(s) from elsewhere, "
        f"{total['finer_links'] + total['inner_links']} link(s) the scaffold already makes; "
        f"{len(explained)} change(s) explained, {len(unexplained)} without a reason."
    )
    return GateResult("scaffold", True, summary,
                      warnings=_cut(unexplained, ctx.thresholds.todo_limit))  # fmt: skip
