"""Changed files as changed parts of the map, and what they reach.

A changed file belongs to the part that claims it most tightly (:mod:`codeatlas.ownership`).
What the changed parts reach is :func:`codeatlas.team.ask.impact_of`, the same answer that
``codeatlas ask "What breaks if I change ..."`` gives. :func:`build` needs no git, only the
files, so anything that can list changed files can show them on a map.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from typing import Any

from ..files import ALWAYS_IGNORE, is_manifest, matching
from ..ownership import Owners
from ..paths import covers
from ..team.ask import GUESS, LIMIT, Answer, Line, impact_of, team_lines
from ..team.graph import Graph
from .git import FileChange

#: With more changed parts than this, what they reach is most of the map, so it is left out.
MOST = 150
#: The sections that name what a change reaches directly.
DIRECT = ("Look at first", "Tests to run")
#: A changed part's status, and its section's title.
TITLES = {"changed": "Changed", "added": "New", "removed": "Gone"}

#: Every file of a source, before (True) or after (False) the change.
Tree = Callable[[str, bool], Iterable[str]]


@dataclass
class PartChange:
    """One part of the map, with its changed files."""

    id: str
    #: ``changed``; ``added`` when none of its files were there before, ``removed`` when none are
    #: left.
    status: str
    files: list[FileChange]

    @property
    def added(self) -> int:
        return sum(f.added for f in self.files)

    @property
    def removed(self) -> int:
        return sum(f.removed for f in self.files)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id, "status": self.status, "added": self.added, "removed": self.removed,
            "files": [_file(f) for f in self.files],
        }  # fmt: skip


@dataclass
class ChangeSet:
    """What changed, as the map sees it."""

    title: str
    parts: list[PartChange] = field(default_factory=list)
    #: Changed files no part accounts for.
    unmapped: list[FileChange] = field(default_factory=list)
    #: Changed files the map leaves out on purpose (its sources' ``ignore``): how many.
    left_out: int = 0
    #: Parts that use, or test, a changed one.
    reached: list[str] = field(default_factory=list)
    #: The same in words, in the shape every answer of the map has.
    answer: Answer = field(default_factory=lambda: Answer("", "changes", False))
    #: What was asked for, such as ``branch``, to ask again.
    spec: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "spec": self.spec,
            "title": self.title,
            "parts": [p.to_dict() for p in self.parts],
            "unmapped": [_file(f) for f in self.unmapped],
            "left_out": self.left_out,
            "reached": self.reached,
            "answer": self.answer.to_dict(),
        }


def _file(f: FileChange) -> dict[str, Any]:
    return {k: v for k, v in f.__dict__.items() if v not in (None, 0, "")}


def build(
    doc: dict[str, Any],
    files: Iterable[FileChange],
    title: str,
    *,
    tree: Tree | None = None,
    limit: int | None = LIMIT,
    graph: Graph | None = None,
    reach: bool = True,
) -> ChangeSet:
    """The change set for these files. Without ``tree``, a part is never called new or gone.

    ``reach`` False leaves out the words and what the change reaches, which take the longest.
    """
    graph = graph or Graph(doc)
    out = ChangeSet(title)
    owned: dict[str, list[FileChange]] = {}
    owners = {s["id"]: Owners(doc["entities"], s["id"], catch_all=False) for s in doc["sources"]}
    ignore = {s["id"]: [*ALWAYS_IGNORE, *s.get("ignore", [])] for s in doc["sources"]}
    include = {s["id"]: s.get("x-include", []) for s in doc["sources"]}

    def owner(source: str, path: str | None) -> str | None:
        ident = owners[source].of(path) if path else None
        # A frame such as a region or a repository says nothing about one file.
        return None if ident is None or graph.grouping(ident) else ident

    def put(ident: str | None, f: FileChange) -> None:
        if ident:
            owned.setdefault(ident, []).append(f)
        else:
            out.unmapped.append(f)

    for f in files:
        kept = is_manifest(f.path) or matching(include[f.source], f.path)
        if not kept and matching(ignore[f.source], f.path):
            out.left_out += 1
            continue
        now, before = owner(f.source, f.path), owner(f.source, f.was)
        if before and before != now:
            # It left one part for another: both changed.
            put(before, FileChange(f.was or "", "removed", source=f.source))
        put(now, f)

    for ident, changed in owned.items():
        out.parts.append(PartChange(ident, _status(ident, changed, owners, tree), changed))
    out.parts.sort(key=lambda p: (-(p.added + p.removed), p.id))
    if reach:
        out.answer = _tell(graph, out, limit)
    return out


def _status(
    ident: str, files: list[FileChange], owners: dict[str, Owners], tree: Tree | None
) -> str:
    """Whether a part is new or gone, which only a look at all its files can say."""
    kinds = {f.status for f in files}
    if tree is None or kinds not in ({"added"}, {"removed"}):
        return "changed"
    before = kinds == {"added"}
    claims = {s: [p for _, e, p in o.claims if e == ident] for s, o in owners.items()}
    for source, paths in claims.items():
        # A file in its folder counts even when a part inside it owns the file.
        if paths and any(covers(p, file) for file in tree(source, before) for p in paths):
            return "changed"
    return "added" if before else "removed"


def _tell(graph: Graph, changes: ChangeSet, limit: int | None) -> Answer:
    """The change set in words: what changed, what that reaches, and who to ask."""
    out = Answer(changes.title, "changes", True)
    out.then = [summary(changes)]
    ids = [p.id for p in changes.parts]
    names = labels(graph, ids)
    for status, name in TITLES.items():
        lines = [
            Line(f"{names[p.id]}: {count(len(p.files), 'file')}{_lines(p)}", entity=p.id)
            for p in changes.parts
            if p.status == status
        ]
        out.add(name, lines, limit)
    out.add("Not on the map", [Line(f.path) for f in changes.unmapped], limit)
    # A part inside another changed one is already counted with it.
    tops = [i for i in ids if not set(graph.ancestors(i)) & set(ids)]
    if len(tops) > MOST:
        out.more.append(f"{len(tops)} parts changed, so what they reach is most of the map")
    elif tops:
        reach = impact_of(graph, tops, lost=False, limit=None)
        out.checked = GUESS
        out.more += reach.more
        out.then += reach.then
        for section in reach.sections:
            out.add(section.title, section.lines, limit, inline=section.inline)
        direct = [x.entity for s in reach.sections if s.title in DIRECT for x in s.lines]
        changes.reached = [i for i in dict.fromkeys(direct) if i and i not in ids]
    held = [o for i in ids for o in graph.entities[i].get("owners", [])]
    teams = {o["team"]: {"team": o["team"]} for o in held if o.get("team")}
    out.ask = team_lines(graph.doc, list(teams.values()))
    return out


def labels(graph: Graph, ids: Iterable[str]) -> dict[str, str]:
    """A name for each part. Parts that share one (every package has its ``src``) say where."""
    names = {i: graph.label(i) for i in ids}
    many = Counter(names.values())
    return {i: f"{n} ({graph.place(i)})" if many[n] > 1 else n for i, n in names.items()}


def summary(changes: ChangeSet) -> str:
    """ "14 files in 5 parts, +812 -40; 2 files not on the map"."""
    if not changes.parts and not changes.unmapped:
        if changes.left_out:
            return f"Only {count(changes.left_out, 'file')} the map leaves out changed"
        return "Nothing has changed"
    mapped = [f for p in changes.parts for f in p.files]
    total = PartChange("", "", mapped + changes.unmapped)
    out = f"{count(len(mapped), 'file')} in {count(len(changes.parts), 'part')}"
    if changes.unmapped:
        out += f", {count(len(changes.unmapped), 'file')} not on the map"
    return out + _lines(total)


def _lines(part: PartChange) -> str:
    return f", +{part.added} -{part.removed}" if part.added or part.removed else ""


def count(n: int, what: str) -> str:
    return f"{n:,} {what}{'' if n == 1 else 's'}"
