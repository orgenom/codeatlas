"""Which entity a file belongs to.

An entity's ``source`` lists what it accounts for. Several entities may name
the same file: a package names its folder, a module inside it names the file.
The file belongs to the **claim that fits it most tightly**: the longest path
(counting only its literal characters, so a glob is looser than the folder it
names), then a plain path before a glob, then code before a stand-in such as a
datastore, then the deeper entity, then the id, so the answer never depends on
the order entities were written in.

Two kinds of reference are not claims:

- A reference with ``lines`` (or, in a fragment, a ``find`` quote that will become
  lines) is a **citation**. A datastore that cites the
  three lines that open it does not own the file those lines are in.
- A reference to the whole source (``.``) is a **catch-all**. A repository or
  system entity that names ``.`` accounts for everything, which says nothing
  about any one file. Callers choose whether a catch-all may own what nothing
  else claims.

``refs``, ``history`` and ``assemble`` (line counts) all ask this module.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

from .paths import covers, is_glob, normalise

#: Kinds that stand for something other than the code in the files they name: a datastore,
#: an interface, an actor. On an otherwise equal claim, code owns the file.
STAND_INS = frozenset({"datastore", "external_service", "interface", "actor", "artifact"})
#: Paths that name the whole source.
CATCH_ALL = frozenset({"", ".", "*", "**", "**/*"})
_WILD = re.compile(r"\*+|\?|\[[^\]]*\]")


def is_catch_all(path: str) -> bool:
    return normalise(path) in CATCH_ALL


def specificity(path: str) -> int:
    """How tightly a path fits: its length, not counting wildcards."""
    return len(_WILD.sub("", normalise(path)))


@dataclass(frozen=True)
class Entry:
    """What ownership needs to know about one entity."""

    id: str
    parent: str | None
    kind: str | None
    #: ``(source, path, lines)`` for each source reference.
    refs: tuple[tuple[str, str, Any], ...]

    @classmethod
    def of(cls, entity: Any) -> Entry:
        """From a model :class:`~codeatlas.model.Entity` or a plain dict."""
        if isinstance(entity, dict):
            refs = tuple(
                (
                    str(r.get("source", "")),
                    str(r.get("path", "")),
                    # A quote not yet turned into lines (a fragment) is a citation all the same.
                    r.get("lines") or (r.get("find") and [0, 0]) or None,
                )
                for r in entity.get("source", []) or []
            )
            return cls(str(entity.get("id")), entity.get("parent"), entity.get("kind"), refs)
        refs = tuple((r.source, r.path, r.lines) for r in entity.source)
        return cls(entity.id, entity.parent, entity.kind, refs)


class Owners:
    """The owner of each file of one source."""

    def __init__(self, entities: Iterable[Any], source: str, *, catch_all: bool = True) -> None:
        entries = [Entry.of(e) for e in entities]
        parents = {e.id: e.parent for e in entries}
        claims: list[tuple[tuple[int, bool, bool, int], str, str]] = []
        #: Entities that cite lines in a file, by file: citations, not claims.
        self.citations: dict[str, list[str]] = {}
        for entry in entries:
            for ref_source, path, lines in entry.refs:
                if ref_source != source or not path:
                    continue
                path = normalise(path)
                if lines is not None:
                    self.citations.setdefault(path, []).append(entry.id)
                    continue
                if is_catch_all(path) and not catch_all:
                    continue
                rank = (
                    -1 if is_catch_all(path) else specificity(path),
                    not is_glob(path),
                    entry.kind not in STAND_INS,
                    _depth(entry.id, parents),
                )
                claims.append((rank, entry.id, path))
        # Tightest first; among equals the smaller id, so the order written never matters.
        claims.sort(key=lambda c: (tuple(-int(x) for x in c[0]), c[1]))
        self.claims = claims
        self._cache: dict[str, str | None] = {}

    def of(self, file: str) -> str | None:
        """The entity that owns the file, or None when nothing claims it."""
        if file not in self._cache:
            self._cache[file] = next(
                (eid for _, eid, path in self.claims if covers(path, file)), None
            )
        return self._cache[file]

    def cited_by(self, file: str) -> list[str]:
        """Entities that cite lines in the file without claiming it."""
        return sorted(set(self.citations.get(normalise(file), [])))


def _depth(entity_id: str, parents: dict[str, str | None]) -> int:
    depth, at, seen = 0, parents.get(entity_id), {entity_id}
    while at and at not in seen:
        seen.add(at)
        depth, at = depth + 1, parents.get(at)
    return depth
