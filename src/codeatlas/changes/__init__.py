"""Maps of changes: which parts a branch or a pull request touches, and what that reaches.

It is also how a map knows it is out of date: what was committed since it was made is a change
like any other.

* :mod:`.git`: the changed files between two commits, or since one;
* :mod:`.compare`: which two, from a few words (``branch``, ``main``, ``#43``);
* :mod:`.changeset`: changed files as changed parts, and what they reach;
* :mod:`.roots`: where each source of a map is on this machine;
* :mod:`.render`: a change set as text, or as Markdown for a pull request.

:class:`Changes` puts them together for one map. The command line, the viewer's server, a
published page and ``codeatlas mcp`` all ask it.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

from ..team.ask import LIMIT
from ..team.graph import Graph
from .changeset import ChangeSet, build, count
from .compare import COMPARISONS, Checkout, Span, span
from .git import ChangeError, FileChange, Repo
from .roots import find_roots

__all__ = [
    "COMPARISONS", "ChangeError", "ChangeSet", "Changes", "Checkout", "Fresh", "FileChange",
    "Repo", "Span", "build", "find_roots",
]  # fmt: skip

#: Files codeatlas keeps beside a map. Saving a map is not a change to the code.
SIDE_FILES = (".atlas.json", ".layout.json", ".overlay.json", ".runtime.json")


@dataclass(frozen=True)
class Fresh:
    """Whether a source has moved on since the map was made."""

    source: str
    #: The revision the map names, and the checkout's own. None when unknown.
    atlas: str | None = None
    code: str | None = None
    #: ``current``; ``behind`` when code on the map changed; ``older`` when the checkout is older
    #: than the map; ``unknown`` when the two cannot be compared.
    state: str = "unknown"
    commits: int = 0
    #: Changed files on the map, new code files that are not, and the parts changed.
    files: int = 0
    new: int = 0
    parts: int = 0

    @property
    def behind(self) -> bool:
        return self.state == "behind"

    def words(self) -> str:
        """ "12 commits: 30 files in 8 parts changed, 2 new files are not on it"."""
        out = []
        if self.files:
            out.append(f"{count(self.files, 'file')} in {count(self.parts, 'part')} changed")
        if self.new:
            out.append(
                f"{count(self.new, 'new file')} {'is' if self.new == 1 else 'are'} not on it"
            )
        return f"{count(self.commits, 'commit')}: {', '.join(out)}"


class Changes:
    """Every comparison one map can make with the code on this machine."""

    def __init__(
        self,
        doc: dict[str, Any],
        roots: Mapping[str, Path],
        atlas: Path | None = None,
        graph: Graph | None = None,
    ) -> None:
        self.doc = doc
        self.atlas = atlas
        self.graph = graph or Graph(doc)
        self.checkouts = {
            s["id"]: Checkout(s, Repo(roots[s["id"]]), atlas)
            for s in doc.get("sources", [])
            if s["id"] in roots and Repo(roots[s["id"]]).head
        }

    def offers(self) -> list[ChangeSet]:
        """The comparisons that need nothing typed and have something to show."""
        found: list[ChangeSet] = []
        for name in COMPARISONS:
            made = self._make(name, {i: COMPARISONS.get(name)(c) for i, c in self._each()}, LIMIT)
            if made is None or not (made.parts or made.unmapped):
                continue
            # A branch with nothing committed yet is only what is not committed.
            if all((f.parts, f.unmapped) != (made.parts, made.unmapped) for f in found):
                found.append(made)
        return found

    def of(self, spec: str, *, fetch: bool = True, limit: int | None = LIMIT) -> ChangeSet:
        """The comparison a few words name (see :mod:`.compare`). ``shop:main`` is one source's."""
        only, _, rest = spec.partition(":")
        only, asked = (only, rest) if rest and only in self.checkouts else (None, spec)
        if not self.checkouts:
            raise ChangeError(
                "The code of this map was not found in a git checkout. Say where it is with "
                "--root ID=PATH."
            )
        if asked.startswith("#") and len({c.repo.top for i, c in self._each(only)}) > 1:
            ids = ", ".join(f"{i}:{asked}" for i in self.checkouts)
            raise ChangeError(f"Which repository's pull request? Ask for one of: {ids}.")
        spans = {i: span(c, asked, fetch=fetch) for i, c in self._each(only)}
        made = self._make(spec, spans, limit)
        if made is not None:
            return made
        if asked in COMPARISONS:
            made = build(self.doc, [], _NOTHING.get(asked, "Nothing has changed"), graph=self.graph)
            made.spec, made.answer.then = spec, []
            return made
        raise ChangeError(f"There is no branch, tag or commit called {asked} here.")

    def fresh(self) -> list[Fresh]:
        """For each source found here: whether its code moved on since the map was made."""
        return [self._fresh(ident, at) for ident, at in self._each()]

    # -- inside ------------------------------------------------------------------------

    def _each(self, only: str | None = None) -> list[tuple[str, Checkout]]:
        return [(i, c) for i, c in self.checkouts.items() if only in (None, i)]

    def _make(
        self, spec: str, spans: Mapping[str, Span | None], limit: int | None
    ) -> ChangeSet | None:
        known = {i: s for i, s in spans.items() if s}
        if not known:
            return None
        files = [f for i, s in known.items() for f in self._files(i, s)]
        titles = list(dict.fromkeys(s.title for s in known.values()))

        def tree(source: str, before: bool) -> list[str]:
            at = known.get(source)
            return self.checkouts[source].repo.files(at.base if before else at.head) if at else []

        made = build(self.doc, files, "; ".join(titles), tree=tree, limit=limit, graph=self.graph)
        made.spec = spec
        return made

    def _files(self, ident: str, between: Span) -> list[FileChange]:
        at = self.checkouts[ident]
        own = self._own(at)
        found = at.repo.diff(between.base, between.head)
        return [replace(f, source=ident) for f in found if f.path not in own]

    def _own(self, at: Checkout) -> set[str]:
        """The map's own files, when they are kept in this source."""
        if self.atlas is None:
            return set()
        here, root = self.atlas.resolve(), at.repo.root.resolve()
        if not here.is_relative_to(root):
            return set()
        stem = here.name.split(".")[0]
        beside = (p for p in here.parent.glob(f"{stem}.*") if p.name.endswith(SIDE_FILES))
        return {p.relative_to(root).as_posix() for p in (here, *beside)}

    def _fresh(self, ident: str, at: Checkout) -> Fresh:
        from ..explore.ecosystems import language_of

        head, mapped = at.repo.head, at.mapped
        out = Fresh(ident, at.source.get("revision"), head[:7] if head else None)
        if head is None or mapped is None:
            return out
        if at.repo.contains(head, mapped):
            return replace(out, state="current" if head == mapped else "older")
        spanned = Span(mapped, head, "")
        made = build(self.doc, self._files(ident, spanned), "", graph=self.graph, reach=False)
        new = [
            f for f in made.unmapped
            if f.status == "added" and (known := language_of(f.path)) and known.role == "code"
        ]  # fmt: skip
        files = sum(len(p.files) for p in made.parts)
        return replace(
            out,
            state="behind" if files or new else "current",
            commits=at.repo.count(mapped, head),
            files=files,
            new=len(new),
            parts=len(made.parts),
        )


_NOTHING = {
    "branch": "This branch has nothing the default branch does not have",
    "work": "Everything is committed",
    "map": "Nothing was committed since the map was made",
}
