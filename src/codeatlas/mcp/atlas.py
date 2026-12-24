"""The atlas an agent is asking: which file, what is in it now, and whether the code moved on."""

from __future__ import annotations

import json
import os
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import Any

from ..changes import Changes, find_roots
from ..team.graph import Graph

#: How deep below the working folder an atlas is looked for, and what is not looked in.
DEPTH = 3
SKIP = {"node_modules", "venv", "dist", "build", "target", "__pycache__"}


def find_atlas(folder: Path) -> Path:
    """The one atlas in a project. Raises SystemExit when there is none, or a choice to make."""
    found = sorted(_atlases(folder))
    if len(found) == 1:
        return found[0]
    if not found:
        raise SystemExit(
            f"No *.atlas.json in {folder}. Name the file: codeatlas mcp <atlas>.\n"
            "The README says how to make one."
        )
    names = "\n  ".join(p.relative_to(folder).as_posix() for p in found[:10])
    raise SystemExit(f"Several atlases here. Name one: codeatlas mcp <atlas>.\n  {names}")


def _atlases(folder: Path) -> Iterator[Path]:
    for at, folders, files in os.walk(folder):
        here = Path(at)
        deep = len(here.relative_to(folder).parts) >= DEPTH
        folders[:] = [] if deep else [
            f for f in folders if f not in SKIP and (f == ".codeatlas" or not f.startswith("."))
        ]  # fmt: skip
        yield from (here / f for f in files if f.endswith(".atlas.json"))


class AtlasFile:
    """An atlas on disk, read again whenever the file changes."""

    def __init__(self, path: Path, roots: Mapping[str, Path] | None = None) -> None:
        self.path = Path(path)
        self._given = dict(roots or {})
        self._stamp: tuple[int, int] | None = None
        self._graph: Graph | None = None
        self._changes: Changes | None = None

    @property
    def graph(self) -> Graph:
        try:
            stat = self.path.stat()
            stamp = (stat.st_mtime_ns, stat.st_size)
            if self._graph is None or stamp != self._stamp:
                self._graph = Graph(self._read())
                self._stamp = stamp
        except (OSError, ValueError) as exc:
            # Half written, or gone for a moment while it is rebuilt: the last good one still holds.
            if self._graph is None:
                raise SystemExit(f"{self.path}: {exc}") from exc
        return self._graph

    def _read(self) -> dict[str, Any]:
        doc = json.loads(self.path.read_text(encoding="utf-8"))
        if not isinstance(doc, dict) or "entities" not in doc:
            raise ValueError("this is not an atlas: it has no entities")
        return doc

    @property
    def doc(self) -> dict[str, Any]:
        return self.graph.doc

    @property
    def title(self) -> str:
        return self.doc.get("meta", {}).get("title") or self.path.name.split(".")[0]

    def place(self, ident: str) -> str:
        """Where a part is, for an agent to open."""
        return self.graph.place(ident)

    @property
    def changes(self) -> Changes:
        """What the code on this machine says next to the map."""
        graph = self.graph
        if self._changes is None or self._changes.doc is not graph.doc:
            roots = find_roots(graph.doc, self.path, self._given)
            self._changes = Changes(graph.doc, roots, self.path, graph)
        return self._changes

    def behind(self) -> str | None:
        """A line for the reader when the code on the map has changed since it was made."""
        old = [f"{f.source}, {f.words()}" for f in self.changes.fresh() if f.behind]
        if not old:
            return None
        return (
            f"The code has changed since this map was made: {'; '.join(old)}. "
            "Where they differ, the code is right."
        )
