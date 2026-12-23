"""The atlas an agent is asking: which file, what is in it now, and whether the code moved on."""

from __future__ import annotations

import json
import os
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import Any

from ..explore.gitinfo import read_git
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
        """Where a part is, for an agent to open: its path, else its id.

        With several sources the path says which one it is in.
        """
        path = self.graph.path(ident)
        if not path:
            return ident
        if len(self.doc.get("sources", [])) < 2:
            return path
        at: str | None = ident
        while at:
            entity = self.graph.entities[at]
            if refs := entity.get("source"):
                return f"{refs[0]['source']}:{path}"
            at = next(iter(self.graph.children.get(at, [])), None)
        return path

    def roots(self) -> dict[str, Path]:
        """Where each source is checked out: as given, else the repository around the atlas or
        the working folder, when it is the same one."""
        roots = dict(self._given)
        around = {r for start in (Path.cwd(), self.path.resolve().parent) if (r := _repo(start))}
        for source in self.doc.get("sources", []):
            url = _plain(source.get("url"))
            if source["id"] not in roots and url:
                here = next((r for r in sorted(around) if _plain(read_git(r).url) == url), None)
                if here:
                    roots[source["id"]] = here
        return roots

    def behind(self) -> str | None:
        """A line for the reader when the code has moved on since the atlas was made."""
        from ..publish import freshness

        old = [
            f"{s['id']} was mapped at {s['atlas'][:7]} and is at {s['code']} now"
            for s in freshness(self.doc, self.roots())
            if s.get("behind")
        ]
        if not old:
            return None
        return (
            f"The code has changed since this map: {'; '.join(old)}. "
            "Where they differ, the code is right."
        )


def _repo(start: Path) -> Path | None:
    return next((p for p in (start, *start.parents) if (p / ".git").exists()), None)


def _plain(url: str | None) -> str | None:
    return url.lower().removesuffix("/").removesuffix(".git") if url else None
