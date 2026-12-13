"""``codeatlas edges``: compare the atlas's links with a map the repository keeps itself.

Many systems carry their own picture of who talks to whom: a test that lists
the expected service edges, an architecture diagram in the docs, a service
mesh policy. It was written by people who know the system, so it is the best
check there is on the links an exploration found, and it costs nothing to run.

Reading that map out of whatever form it is in is a model's job. Comparing is
a script's: the agent writes the pairs to a small text file, one per line, and
this module says which pairs the atlas has no link for and which links between
the named things the map does not have. ::

    # test/telemetry/services.py SERVICE_EDGES
    frontend -> checkout
    checkout -> cart
    checkout -> kafka        # anything after a # is a comment

A name is matched to an entity by its runtime service name, then the last part
of its id, then its name, ignoring case and punctuation. A pair is linked when
any relationship runs from the first thing, or anything inside it, to the
second, or anything inside it.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

_ARROW = re.compile(r"\s*(?:->|→|=>|-->)\s*")
_SLUG = re.compile(r"[^a-z0-9]+")
#: Kinds whose links are about building, not about who talks to whom at run time.
BUILD_KINDS = frozenset({"generates", "verifies", "implements", "extends"})


def slug(text: str) -> str:
    return _SLUG.sub("-", text.lower()).strip("-")


def parse(text: str) -> tuple[list[tuple[str, str, int]], list[str]]:
    """``(from, to, line)`` for each pair, and a message for each line that is not one."""
    pairs: list[tuple[str, str, int]] = []
    problems: list[str] = []
    for number, raw in enumerate(text.splitlines(), start=1):
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        parts = _ARROW.split(line)
        if len(parts) < 2 or not all(p.strip() for p in parts):
            problems.append(f"line {number}: expected `from -> to`, got {raw.strip()!r}")
            continue
        # a -> b -> c is two pairs.
        for a, b in zip(parts, parts[1:], strict=False):
            pairs.append((a.strip(), b.strip(), number))
    return pairs, problems


@dataclass
class Report:
    pairs: int = 0
    #: Names in the file that no entity answers to.
    unknown: list[str] = field(default_factory=list)
    #: ``(from, to, line)`` the map has and the atlas does not.
    missing: list[tuple[str, str, int]] = field(default_factory=list)
    #: ``(from, to, relationship ids)`` the atlas has between named things and the map does not.
    extra: list[tuple[str, str, list[str]]] = field(default_factory=list)
    names: dict[str, str] = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        return not (self.unknown or self.missing)

    def text(self) -> str:
        found = self.pairs - len(self.missing)
        lines = [f"{found} of {self.pairs} pairs in the map have a link in the atlas."]
        if self.unknown:
            lines.append("No entity answers to: " + ", ".join(self.unknown))
            lines.append(
                "  Give the entity that name as `runtime.service`, or use its id in the file."
            )
        if self.missing:
            lines.append("In the map, not in the atlas (find the call and add the link):")
            lines += [f"  {a} -> {b}   (line {n})" for a, b, n in self.missing]
        if self.extra:
            lines.append(
                "In the atlas, not in the map (check the evidence; the map may be out of date):"
            )
            lines += [f"  {a} -> {b}   ({', '.join(ids[:3])})" for a, b, ids in self.extra]
        if self.ok and not self.extra:
            lines.append("The atlas and the map agree.")
        return "\n".join(lines)


def compare(atlas: dict[str, Any], pairs: list[tuple[str, str, int]]) -> Report:
    entities = {e["id"]: e for e in atlas.get("entities", [])}
    parent = {i: e.get("parent") for i, e in entities.items()}

    by_name: dict[str, str] = {}
    for rank in ("service", "leaf", "name"):
        for ident, entity in entities.items():
            if rank == "service":
                key = (entity.get("runtime") or {}).get("service")
            elif rank == "leaf":
                key = ident.rsplit("/", 1)[-1]
            else:
                key = entity.get("name")
            if key:
                by_name.setdefault(slug(str(key)), ident)
        for ident in entities:
            by_name.setdefault(slug(ident), ident)

    def top(ident: str, named: set[str]) -> str | None:
        """The named thing an entity is, or is inside."""
        at: str | None = ident
        while at:
            if at in named:
                return at
            at = parent.get(at)
        return None

    report = Report(pairs=len(pairs))
    wanted: list[tuple[str, str, str, str, int]] = []
    for a, b, line in pairs:
        ia, ib = by_name.get(slug(a)), by_name.get(slug(b))
        for name, ident in ((a, ia), (b, ib)):
            if ident is None and name not in report.unknown:
                report.unknown.append(name)
            elif ident:
                report.names[ident] = name
        if ia and ib:
            wanted.append((ia, ib, a, b, line))
        else:
            report.missing.append((a, b, line))
    named = set(report.names)
    linked: dict[tuple[str, str], list[str]] = {}
    for n, rel in enumerate(atlas.get("relationships", [])):
        if rel.get("kind") in BUILD_KINDS:
            continue
        a, b = top(str(rel.get("from")), named), top(str(rel.get("to")), named)
        if a and b and a != b:
            linked.setdefault((a, b), []).append(str(rel.get("id") or f"relationships/{n}"))
    expected = set()
    for ia, ib, a, b, line in wanted:
        expected.add((ia, ib))
        if (ia, ib) not in linked:
            report.missing.append((a, b, line))
    report.missing.sort(key=lambda m: m[2])
    for (ia, ib), ids in sorted(linked.items()):
        if (ia, ib) not in expected:
            report.extra.append((report.names[ia], report.names[ib], ids))
    return report
