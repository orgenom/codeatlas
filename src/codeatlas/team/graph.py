"""What an atlas knows about how parts lean on each other: links, flows, tests, stories.

A part counts for everything inside it. A link to ``checkout/main.go`` is a link to checkout,
and a flow that stops at a table stops at its database. The viewer's copy is
``viewer/src/team/graph.ts``.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass, field
from typing import Any

from .grammar import grammar


@dataclass
class Tie:
    """One part on the other end of links, seen from the part asked about."""

    id: str
    #: The kinds of link, or what a feed makes of the part ("made from it").
    kinds: list[str] = field(default_factory=list)
    #: The parts inside the subject the links touch, when they are not the subject itself.
    inner: list[str] = field(default_factory=list)
    labels: list[str] = field(default_factory=list)

    def add(self, kind: str, inner: str | None, label: str | None) -> None:
        for value, into in ((kind, self.kinds), (inner, self.inner), (label, self.labels)):
            if value and value not in into:
                into.append(value)


@dataclass
class Visit:
    """A flow and the steps (from 1) at which it is in the part asked about."""

    flow: dict[str, Any]
    steps: list[int]


class Graph:
    def __init__(self, doc: dict[str, Any]) -> None:
        self.doc = doc
        self.entities: dict[str, dict[str, Any]] = {e["id"]: e for e in doc.get("entities", [])}
        self.links: list[dict[str, Any]] = doc.get("relationships", [])
        self.flows: list[dict[str, Any]] = doc.get("flows", [])
        self.children: dict[str, list[str]] = defaultdict(list)
        for e in self.entities.values():
            if e.get("parent"):
                self.children[e["parent"]].append(e["id"])
        self.into: dict[str, list[dict[str, Any]]] = defaultdict(list)
        self.out: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for r in self.links:
            self.into[r["to"]].append(r)
            self.out[r["from"]].append(r)
        words = grammar()
        self.groupings = set(words["groupings"])
        self.test_kinds = set(words["tests"])
        self.still_kinds = set(words["still"])
        self.feeds: dict[str, str] = words["feeds"]

    # -- structure ---------------------------------------------------------------------

    def ancestors(self, ident: str) -> list[str]:
        """What holds a part, nearest first."""
        out: list[str] = []
        at = self.entities.get(ident, {}).get("parent")
        while at and at not in out:
            out.append(at)
            at = self.entities.get(at, {}).get("parent")
        return out

    def inside(self, ident: str) -> list[str]:
        """A part and everything in it."""
        out = [ident]
        for at in out:
            out.extend(self.children.get(at, []))
        return out

    def grouping(self, ident: str) -> bool:
        """A cluster, a repository or a system: a frame around parts, not a part that breaks."""
        return self.entities.get(ident, {}).get("kind") in self.groupings

    def name(self, ident: str) -> str:
        return self.entities.get(ident, {}).get("name") or ident

    def path(self, ident: str) -> str | None:
        """Where a part's code is. A part with none of its own answers with what its parts share."""
        refs = self.entities.get(ident, {}).get("source", [])
        if refs:
            return refs[0].get("path")
        paths = [
            r["path"]
            for child in self.children.get(ident, [])
            for r in self.entities[child].get("source", [])[:1]
        ]
        if len(paths) < 2:
            return paths[0] if paths else None
        shared = []
        for column in zip(*(p.split("/")[:-1] for p in paths), strict=False):
            if len(set(column)) > 1:
                break
            shared.append(column[0])
        return "/".join(shared) + "/" if shared else None

    def place(self, ident: str) -> str:
        """Where a part is, for a reader to open: its path, else its id.

        With several sources the path says which one it is in.
        """
        path = self.path(ident)
        if not path:
            return ident
        if len(self.doc.get("sources", [])) < 2:
            return path
        at: str | None = ident
        while at:
            if refs := self.entities[at].get("source"):
                return f"{refs[0]['source']}:{path}"
            at = next(iter(self.children.get(at, [])), None)
        return path

    def label(self, ident: str, seen_from: str | None = None) -> str:
        """A name that can be told apart: "main.go in checkout".

        The holder is left out when it only groups, or when the reader is already in it.
        """
        parent = self.entities.get(ident, {}).get("parent")
        if not parent or self.grouping(parent):
            return self.name(ident)
        if seen_from is not None and (parent == seen_from or parent in self.ancestors(seen_from)):
            return self.name(ident)
        return f"{self.name(ident)} in {self.name(parent)}"

    # -- links -------------------------------------------------------------------------

    def users(self, ident: str) -> list[Tie]:
        """Parts outside that use a part, or anything in it."""
        return self._from(ident, lambda kind: kind not in self.test_kinds | self.feeds.keys())

    def tests(self, ident: str) -> list[Tie]:
        """Tests that check a part, or anything in it. They often live inside it."""
        return self._ties(
            (r["from"], r["kind"], r["to"], r.get("label"))
            for at in self.inside(ident)
            for r in self.into.get(at, [])
            if r["kind"] in self.test_kinds and r["from"] != ident
        ).ordered(self, ident)

    def makers(self, ident: str) -> list[Tie]:
        """Parts outside that make a part, or tell it something, without using it."""
        return self._from(ident, lambda kind: kind in self.feeds)

    def _from(self, ident: str, takes: Callable[[str], bool]) -> list[Tie]:
        inside = set(self.inside(ident))
        return self._ties(
            (r["from"], r["kind"], r["to"], r.get("label"))
            for at in self.inside(ident)
            for r in self.into.get(at, [])
            if r["from"] not in inside and takes(r["kind"])
        ).ordered(self, ident)

    def needs(self, ident: str) -> list[Tie]:
        """Parts outside that a part, or anything in it, has a link to."""
        inside = set(self.inside(ident))
        return self._ties(
            (r["to"], r["kind"], r["from"], r.get("label"))
            for at in self.inside(ident)
            for r in self.out.get(at, [])
            if r["to"] not in inside and r["kind"] not in self.feeds
        ).ordered(self, ident)

    def leaning(self, ident: str, *, lost: bool) -> list[Tie]:
        """Parts hit first when a part changes, or when it is ``lost`` at run time.

        They are its users, and what it makes or tells. When it is lost, links that only matter
        while building or changing the code do not count.
        """
        skip = self.test_kinds | (self.still_kinds if lost else set())
        inside = set(self.inside(ident))
        found: list[tuple[str, str, str, str | None]] = []
        for at in self.inside(ident):
            for r in self.into.get(at, []):
                if r["from"] not in inside and r["kind"] not in skip | self.feeds.keys():
                    found.append((r["from"], r["kind"], r["to"], r.get("label")))
            for r in self.out.get(at, []):
                if r["to"] not in inside and r["kind"] in self.feeds.keys() - skip:
                    found.append((r["to"], self.feeds[r["kind"]], r["from"], None))
        return self._ties(found).ordered(self, ident)

    def further(self, ident: str, first: Iterable[str], *, lost: bool) -> list[str]:
        """Parts that lean on the first ones hit, and so on, nearest first.

        Frames (a cluster, a repository) neither pass a break on nor take one in: a link drawn
        from a whole region says nothing about one part of it.
        """
        skip = self.test_kinds | self.feeds.keys() | (self.still_kinds if lost else set())
        own = set(self.inside(ident))
        ring = [i for i in first if not self.grouping(i)]
        # What holds the subject is hit too: a call to the package is a call to its module.
        ring += [a for a in self.ancestors(ident) if not self.grouping(a)]
        seen = own | set(ring) | set(first)
        out: list[str] = []
        while ring:
            after: list[str] = []
            for at in ring:
                own_parts = set(self.inside(at))
                for target in [at, *(a for a in self.ancestors(at) if not self.grouping(a))]:
                    for r in self.into.get(target, []):
                        who = r["from"]
                        if who in own_parts or who in seen or r["kind"] in skip:
                            continue
                        if self.grouping(who):
                            continue
                        seen.add(who)
                        after.append(who)
            after.sort()
            out += after
            ring = after
        return out

    def starved(self, ident: str) -> list[tuple[str, str]]:
        """Readers of data only this part writes, with the store: they go quiet when it is lost."""
        inside = set(self.inside(ident))
        out: list[tuple[str, str]] = []
        stores = [r["to"] for at in inside for r in self.out.get(at, []) if r["kind"] == "writes"]
        for store in sorted(set(stores) - inside):
            links = [r for at in self.inside(store) for r in self.into.get(at, [])]
            if any(r["kind"] == "writes" and r["from"] not in inside for r in links):
                continue
            readers = {
                r["from"]
                for r in links
                if r["kind"] in ("reads", "consumes") and r["from"] not in inside
            }
            out += [(reader, store) for reader in sorted(readers) if not self.grouping(reader)]
        return out

    def _ties(self, found: Iterable[tuple[str, str, str, str | None]]) -> _Ties:
        ties = _Ties()
        for other, kind, inner, label in found:
            ties.setdefault(other, Tie(other)).add(kind, inner, label)
        return ties

    def leaned(self) -> dict[str, int]:
        """How many links from outside end on each part, or on anything in it."""
        count: dict[str, int] = defaultdict(int)
        for r in self.links:
            if r["kind"] in self.test_kinds or r["from"] not in self.entities:
                continue
            own = {r["from"], *self.ancestors(r["from"])}
            for at in (r["to"], *self.ancestors(r["to"])):
                if at not in own:
                    count[at] += 1
        return count

    def code(self) -> list[str]:
        """The packages and modules that do the work: no tests, tools or generated code."""
        aside = set(grammar()["aside"])
        skip = {r["from"] for r in self.links if r["kind"] in self.test_kinds}
        skip |= {r["to"] for r in self.links if r["kind"] == "generates"}
        off = {i for i, e in self.entities.items() if i in skip or aside & {*e.get("tags", [])}}
        return [
            i
            for i, e in self.entities.items()
            if e["kind"] in grammar()["code"][:2] and not off & {i, *self.ancestors(i)}
        ]

    def untested(self) -> list[str] | None:
        """Code no test checks, itself or through what is in it or holds it. The outermost parts
        only, the most leaned on first. None when the atlas has no tests at all."""
        checked = {r["to"] for r in self.links if r["kind"] in self.test_kinds}
        if not checked:
            return None
        around = {a for i in checked for a in self.ancestors(i)}

        def tested(ident: str) -> bool:
            held = {ident, *(a for a in self.ancestors(ident) if not self.grouping(a))}
            return ident in around or bool(held & checked)

        bare = {i for i in self.code() if not tested(i)}
        leaned = self.leaned()
        outer = [i for i in bare if not bare & set(self.ancestors(i))]
        return sorted(outer, key=lambda i: (-leaned.get(i, 0), i))

    # -- behaviour ---------------------------------------------------------------------

    def visits(self, ident: str, *, running: bool = False) -> list[Visit]:
        """Flows with a step in a part or in anything in it.

        ``running``: leave out steps that reach it while building or checking the code.
        """
        inside = set(self.inside(ident))
        still = {r["id"] for r in self.links if r.get("id") and r["kind"] in self.still_kinds}
        out = []
        for flow in self.flows:
            steps = [
                n
                for n, s in enumerate(flow["steps"], 1)
                if s["at"] in inside and not (running and s.get("via") in still)
            ]
            if steps:
                out.append(Visit(flow, steps))
        return out

    def stories(self, flows: Iterable[str]) -> list[dict[str, Any]]:
        """Stories that play any of these flows."""
        want = set(flows)
        return [
            s
            for s in self.doc.get("stories", [])
            if any(b.get("flow") in want for b in _beats(s.get("beats", [])))
        ]


class _Ties(dict[str, Tie]):
    def ordered(self, graph: Graph, ident: str) -> list[Tie]:
        """By name, without the subject itself among the parts touched. Same order every time."""
        for tie in self.values():
            tie.kinds.sort()
            tie.labels.sort()
            tie.inner = sorted(
                (i for i in tie.inner if i != ident), key=lambda i: (graph.name(i).lower(), i)
            )
        return sorted(self.values(), key=lambda t: (graph.label(t.id, ident).lower(), t.id))


def _beats(beats: list[dict[str, Any]]) -> Iterator[dict[str, Any]]:
    """Every beat of a story, those inside repeats, choices and tracks too."""
    for beat in beats:
        yield beat
        yield from _beats(beat.get("beats", []))
        for branch in [*beat.get("branches", []), *beat.get("tracks", [])]:
            yield from _beats(branch.get("beats", []))
