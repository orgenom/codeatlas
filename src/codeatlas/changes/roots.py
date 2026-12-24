"""Where each source of a map is checked out, when nobody said."""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Any

from ..explore.gitinfo import read_git
from ..paths import is_glob
from .git import Repo

#: How many of a source's paths are looked for before a folder is taken to be it.
SAMPLE = 20


def find_roots(
    doc: dict[str, Any], atlas: Path | None = None, given: Mapping[str, Path] | None = None
) -> dict[str, Path]:
    """Each source's folder: as given, else the repository around the atlas or the working folder.

    A repository is taken for a source when it is the same one: its ``origin`` is the source's
    address or, for a source with no address, it has the commit the map was made from. It must
    also still hold most of the paths the map names.
    """
    roots = dict(given or {})
    starts = [Path.cwd(), *([atlas.resolve().parent] if atlas else [])]
    around = list(dict.fromkeys(r for start in starts if (r := repository(start))))
    for source in doc.get("sources", []):
        if source["id"] in roots:
            continue
        paths = _paths(doc, source["id"])
        here = next((r for r in around if _same(source, r) and _holds(r, paths)), None)
        if here:
            roots[source["id"]] = here
    return roots


def repository(start: Path) -> Path | None:
    """The checkout a folder is in."""
    return next((p for p in (start, *start.parents) if (p / ".git").exists()), None)


def _same(source: dict[str, Any], root: Path) -> bool:
    url = _plain(source.get("url"))
    if url:
        return _plain(read_git(root).url) == url
    return Repo(root).commit(source.get("revision")) is not None


def _holds(root: Path, paths: list[str]) -> bool:
    return not paths or sum((root / p).exists() for p in paths) * 2 >= len(paths)


def _paths(doc: dict[str, Any], source: str) -> list[str]:
    every = dict.fromkeys(
        r["path"]
        for e in doc.get("entities", [])
        for r in e.get("source", [])
        if r.get("source") == source and r.get("path") and not is_glob(r["path"])
    )
    paths = list(every)
    return paths[:: max(1, len(paths) // SAMPLE)][:SAMPLE]


def _plain(url: str | None) -> str | None:
    return url.lower().removesuffix("/").removesuffix(".git") if url else None
