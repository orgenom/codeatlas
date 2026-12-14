"""References: which file names which other file, for any language with a rule.

Manifests give dependencies between build units. Many codebases are one unit,
or have no manifest at all, and then the survey used to know nothing about how
the parts depend on each other. This module reads the lines that every
language has for the purpose (an import, an include, a load) and resolves
each to a file.

Each reference carries its ``basis``:

- ``path``: the line spells out where the target is. Trust it.
- ``name``: matched by a declared name. Usually right. Open it before relying on it.

A reference may also carry a ``kind`` (``import``, ``mount``, ``loads``) and a ``label``
when the pack knows them. One line read by two packs is counted once.

``fold`` then lifts file-to-file references onto the entities an agent chose,
so they become candidate ``depends_on`` links with evidence. What to keep, and
whether a link is really a runtime call, stays the agent's decision.
"""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any

from ..ownership import STAND_INS, Owners
from .ecosystems import Ecosystem, PackError, resolvers, scoped
from .lexical import Span, blank, commented_out, scan, syntax_of
from .survey import Reference, SourceFiles

_TOKEN = re.compile(r"[A-Za-z_]\w*")
#: Stand-ins whose end of a candidate deserves a second look: the file they own is more
#: likely the code that opens the store or builds the artifact than the thing itself.
#: An interface that owns a file (a route table, a CLI) is code, and gets no caution.
CAUTIOUS = STAND_INS - {"interface"}
#: How many example lines a candidate link carries as evidence.
EXAMPLES = 3


@dataclass
class Ref:
    from_path: str
    to_path: str
    line: int
    basis: str
    count: int = 1
    #: What the link is, when the pack knows: ``import``, ``include``, ``mount``, ``loads``.
    kind: str | None = None
    #: A few words for a reader, from the first line that made the link.
    label: str | None = None

    def to_row(self) -> list[Any]:
        row: list[Any] = [self.from_path, self.to_path, self.line, self.basis, self.count]
        if self.kind or self.label:
            row += [self.kind, self.label]
        return row

    @classmethod
    def from_row(cls, row: list[Any]) -> Ref:
        return cls(*row)


class RefIndex:
    """What a resolver may ask about a source. ``cache`` is for a resolver's own lookups."""

    def __init__(self, files: SourceFiles) -> None:
        self.files = files
        self.all: set[str] = set(files.files) | set(files.all_files)
        self.cache: dict[str, Any] = {}

    def exists(self, path: str) -> bool:
        return path in self.all

    def join(self, folder: str, relative: str) -> str:
        """``relative`` seen from ``folder``, with ``.`` and ``..`` worked out."""
        parts: list[str] = []
        for part in f"{folder}/{relative}".replace("\\", "/").split("/"):
            if part in ("", "."):
                continue
            if part == "..":
                if parts:
                    parts.pop()
                continue
            parts.append(part)
        return "/".join(parts)


def scan_references(
    files: SourceFiles, packs: list[Ecosystem], extra: list[Reference] | None = None
) -> list[Ref]:
    """Every resolvable reference between two files of one source.

    ``extra`` are the references the packs' ``detect`` functions found. A pair of files is one
    reference per ``kind``; the same line found by two packs or two rules counts once.
    """
    index = RefIndex(files)
    known = resolvers()
    found: dict[tuple[str, str, str], Ref] = {}
    #: Which rule counted a line first. Another rule reading the same line adds nothing.
    lines_seen: dict[tuple[str, str, int, str], object] = {}

    def add(
        origin: str,
        target: str,
        line: int,
        basis: str,
        kind: str | None = None,
        label: str | None = None,
        rule: object = None,
    ) -> None:
        if target == origin:
            return
        if lines_seen.setdefault((origin, target, line, kind or ""), rule) is not rule:
            return
        key = (origin, target, kind or "")
        ref = found.get(key)
        if ref is None:
            found[key] = Ref(origin, target, line, basis, 1, kind, label)
            return
        ref.count += 1
        if basis == "path" and ref.basis != "path":
            ref.basis = basis
        if line < ref.line:
            ref.line, ref.label = line, label or ref.label

    for item in extra or []:
        if index.exists(item.to_path):
            add(item.from_path, item.to_path, item.line, item.basis, item.kind, item.label, item)

    spans_of: dict[str, list[list[Span]]] = {}

    def spans(path: str) -> list[list[Span]]:
        """Each line's comments and strings, worked out once per file."""
        if path not in spans_of:
            spans_of[path] = scan(files.lines(path), syntax_of(path))
        return spans_of[path]

    for pack in packs:
        for rule in pack.references:
            resolve = known.get(rule.resolve)
            if resolve is None:
                # The loader checks this for every installed pack; one added later is checked here.
                raise PackError(f"Pack '{pack.name}': no resolver called '{rule.resolve}'.")
            pattern = re.compile(rule.pattern)
            label_at = pattern.groupindex.get("label")
            for path in scoped(files, rule):
                for number, line in enumerate(files.lines(path), start=1):
                    for match in pattern.finditer(line):
                        # An import in a comment, or a line inside a docstring, is no reference.
                        if commented_out(spans(path)[number - 1], match.start()):
                            continue
                        groups = [
                            g
                            for i, g in enumerate(match.groups(), start=1)
                            if g is not None and i != label_at
                        ]
                        result = resolve(
                            index, path, ":".join(groups) if groups else match.group(0)
                        )
                        targets = [result] if isinstance(result, str) else (result or [])
                        label = match.group("label") if label_at else None
                        for target in targets:
                            add(path, target, number, rule.basis, rule.kind, label, rule)
        for position, declaration in enumerate(pack.declarations):
            paths = scoped(files, declaration)
            pattern = re.compile(declaration.declare)
            owners: dict[str, list[str]] = defaultdict(list)
            for path in paths:
                for line in files.lines(path):
                    match = pattern.search(line)
                    if match:
                        owners[match.group(1)].append(path)
            unique = {name: where[0] for name, where in owners.items() if len(where) == 1}
            if position == 0 and pack.global_names:
                unique.update(pack.global_names(files))
            if not unique:
                continue
            for path in paths:
                pairs = zip(files.lines(path), spans(path), strict=True)
                for number, (line, parts) in enumerate(pairs, start=1):
                    if declaration.comment and line.lstrip().startswith(declaration.comment):
                        continue
                    # A name in a string or a comment is text about the thing, not a use of it.
                    for token in _TOKEN.findall(blank(line, parts)):
                        target = unique.get(token)
                        if target:
                            add(path, target, number, "name", rule=declaration)
    return sorted(found.values(), key=lambda r: (r.from_path, r.to_path))


def by_folder(refs: list[Ref], depth: int) -> list[tuple[str, str, int]]:
    """References summed between folders ``depth`` levels deep, most first."""

    def folder(path: str) -> str:
        parts = path.split("/")[:-1]
        return "/".join(parts[:depth]) or "."

    totals: dict[tuple[str, str], int] = defaultdict(int)
    for ref in refs:
        a, b = folder(ref.from_path), folder(ref.to_path)
        if a != b:
            totals[(a, b)] += ref.count
    return sorted(((a, b, n) for (a, b), n in totals.items()), key=lambda x: (-x[2], x[0], x[1]))


@dataclass
class Candidate:
    """A link between two entities that the references support."""

    from_: str
    to: str
    count: int = 0
    bases: set[str] = field(default_factory=set)
    examples: list[Ref] = field(default_factory=list)
    #: A relationship between the two already exists in the fragments.
    have: bool = False
    #: Why the agent should look twice before keeping it, if there is a reason.
    caution: str = ""
    #: ``depends_on``, or ``notifies`` for signals and events.
    kind: str = "depends_on"
    #: The signal or event names, for a ``notifies`` link.
    names: set[str] = field(default_factory=set)

    def to_relationship(self, source_id: str) -> dict[str, Any]:
        basis = "path" if "path" in self.bases else "name"
        extra: dict[str, Any] = {"x-check": self.caution} if self.caution else {}
        if self.have:
            extra["x-linked"] = True
        label = {"label": _label(sorted(self.names))} if self.names else {}
        return {
            "id": candidate_id(self.from_, self.to, self.kind),
            "kind": self.kind,
            "from": self.from_,
            "to": self.to,
            **label,
            "weight": self.count,
            "x-basis": basis,
            "evidence": [
                {"source": source_id, "path": r.from_path, "lines": [r.line, r.line],
                 "note": _note(r)}
                for r in self.examples
            ],
            **extra,
        }  # fmt: skip


#: Reference kinds that are signals or events rather than imports, and whether the reference
#: runs from the listener to the emitter (``signal``: a line that connects to it) or from the
#: emitter to the listener (``signal-emit``: the line that raises it, toward each listener).
SIGNALS = {"signal": True, "signal-emit": False}


def _note(ref: Ref) -> str:
    if ref.kind == "signal":
        return f"connects to {ref.label or 'a signal'} in {ref.to_path}"
    if ref.kind == "signal-emit":
        return f"emits {ref.label or 'a signal'}"
    return f"names {ref.to_path}"


def _label(names: list[str]) -> str:
    joined = ", ".join(names)
    return joined if len(joined) <= 40 else f"{names[0][:30]} +{len(names) - 1}"


def candidate_id(from_: str, to: str, kind: str = "depends_on") -> str:
    """``<from>-uses-<to>`` (``-notifies-`` for signals), with both ids whole, so two
    candidates never share one."""
    verb = "notifies" if kind == "notifies" else "uses"
    return f"{from_}-{verb}-{to}"


def fold(refs: list[Ref], doc: dict[str, Any], source_id: str) -> tuple[list[Candidate], list[str]]:
    """Lift file references onto entities. Returns candidates and files no entity owns.

    A file belongs to the entity whose claim fits it most tightly (see
    :mod:`codeatlas.ownership`). Line citations own nothing, and neither does a
    claim on the whole source (``.``): a file only such a claim covers is listed
    as unowned, since a reference to it lands on no part of the map. Candidates
    come most used first, then by ids, whether or not they are linked already.
    """
    entities = doc.get("entities", [])
    parents = {e.get("id"): e.get("parent") for e in entities}
    kinds = {e.get("id"): e.get("kind") for e in entities}
    owners = Owners(entities, source_id, catch_all=False)

    def lineage(entity_id: str) -> list[str]:
        out: list[str] = []
        current = parents.get(entity_id)
        while current and current not in out:
            out.append(current)
            current = parents.get(current)
        return out

    existing = {(r.get("from"), r.get("to")) for r in doc.get("relationships", [])}
    notifying = {
        (r.get("from"), r.get("to"))
        for r in doc.get("relationships", [])
        if r.get("kind") == "notifies"
    }
    out: dict[tuple[str, str, str], Candidate] = {}
    orphans: set[str] = set()
    for ref in refs:
        a, b = owners.of(ref.from_path), owners.of(ref.to_path)
        for path, who in ((ref.from_path, a), (ref.to_path, b)):
            if who is None:
                orphans.add(path)
        kind = "notifies" if ref.kind in SIGNALS else "depends_on"
        if SIGNALS.get(ref.kind or ""):
            a, b = b, a  # The line connects a listener to the emitter's signal.
        if not a or not b or a == b or a in lineage(b) or b in lineage(a):
            continue
        key = (a, b, kind)
        if key not in out:
            have = (a, b) in (notifying if kind == "notifies" else existing)
            out[key] = Candidate(a, b, have=have, caution=_caution(a, b, kinds), kind=kind)
        candidate = out[key]
        candidate.count += ref.count
        candidate.bases.add(ref.basis)
        candidate.examples.append(ref)
        if kind == "notifies" and ref.label:
            candidate.names.add(ref.label)
    for candidate in out.values():
        # Exact references first, then the lines that repeat most. One example per file.
        ranked = sorted(
            candidate.examples,
            key=lambda r: (r.basis != "path", -r.count, r.from_path, r.line, r.to_path),
        )
        seen: set[str] = set()
        candidate.examples = [
            r for r in ranked if not (r.from_path in seen or seen.add(r.from_path))
        ][:EXAMPLES]
    ordered = sorted(out.values(), key=lambda c: (-c.count, c.from_, c.to, c.kind))
    return ordered, sorted(orphans)


def _caution(a: str, b: str, kinds: dict[str, Any]) -> str:
    """What to check when an end of a candidate is a stand-in rather than code."""
    for end, who in (("from", a), ("to", b)):
        kind = kinds.get(who)
        if kind in CAUTIOUS:
            return (
                f"{who} is a {kind} that claims the file as its own, so the {end} end landed "
                f"on it. If the line imports code rather than using the {kind}, give that code "
                "an entity and point the link there, or re-kind the link (reads, writes, calls) "
                "if the line really uses it."
            )
    return ""
