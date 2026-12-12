"""Liquibase: which files are changelogs, which one is the root, and what they create."""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, SourceFiles, Table, Unit
from .. import resolver
from ..shared.migration_sets import join, set_name

_SUFFIXES = (".xml", ".yaml", ".yml", ".json", ".sql")
_FORMAT = {".xml": "xml", ".yaml": "yaml", ".yml": "yaml", ".json": "json", ".sql": "sql"}
_CHANGESET = {
    "xml": re.compile(r"<changeSet\b"),
    "yaml": re.compile(r"^\s*-\s*changeSet\s*:"),
    "json": re.compile(r'"changeSet"\s*:'),
    "sql": re.compile(r"(?i)^--\s*changeset\s"),
}
#: A file or folder another changelog pulls in: ``file=`` on include, ``path=`` on includeAll.
_TARGET = re.compile(
    r'''<include(?:All)?\b[^>]*\b(?:file|path)="([^"]+)"'''
    r"""|^\s*(?:-\s*)?"?(?:file|path)"?\s*:\s*['"]?([^'"\s,]+)"""
)
_CREATE = re.compile(r'"?createTable"?\s*:')
_TABLE = re.compile(r'"?tableName"?\s*:\s*[\'"]?([\w.]+)')
_TRIGGER = "Liquibase applies the change sets, at deploy or when the application starts."


def _format(files: SourceFiles, path: str) -> str | None:
    """``xml``, ``yaml``, ``json`` or ``sql`` if the file is a changelog, else None."""
    head = (files.text(path) or "")[:4000]
    kind = _FORMAT[path[path.rfind(".") :].lower()]
    if kind == "sql":
        return kind if head.lstrip().lower().startswith("--liquibase formatted sql") else None
    return kind if "databaseChangeLog" in head else None


def _changelogs(files: SourceFiles) -> dict[str, str]:
    paths = files.with_suffix(*_SUFFIXES)
    return {p: kind for p in paths if (kind := _format(files, p)) is not None}


def _find(listed: set[str], origin: str, target: str) -> str | None:
    """The file an include names: beside the citing file, from the root, or by its tail."""
    target = target.removeprefix("classpath:").lstrip("/")
    for candidate in (join(origin.rpartition("/")[0] or ".", target), join(".", target)):
        if candidate in listed:
            return candidate
    tails = [f for f in listed if f.endswith("/" + target)]
    return tails[0] if len(tails) == 1 else None


def _included(files: SourceFiles, logs: dict[str, str], path: str) -> list[str]:
    """The changelogs this one pulls in, in the order they are applied.

    ``include`` names a file. ``includeAll`` names a folder, taken in file-name order.
    """
    listed = set(files.files)
    out: list[str] = []
    for line in files.lines(path):
        match = _TARGET.search(line)
        if not match:
            continue
        target = match.group(1) or match.group(2)
        found = _find(listed, path, target)
        if found in logs:
            out.append(found)
            continue
        tail = "/" + target.strip("/") + "/"
        out += sorted(p for p in logs if tail in "/" + p and p != path)
    return list(dict.fromkeys(out))


def _reach(start: str, edges: dict[str, list[str]]) -> list[str]:
    """``start`` and everything it includes, depth first, which is the order of application."""
    seen: list[str] = []
    todo = [start]
    while todo:
        path = todo.pop()
        if path not in seen:
            seen.append(path)
            todo += reversed(edges[path])
    return seen


def _tables(files: SourceFiles, path: str) -> list[Table]:
    """YAML and JSON: ``tableName`` on one of the lines after ``createTable``."""
    out: list[Table] = []
    window = 0
    for number, line in enumerate(files.lines(path), start=1):
        if _CREATE.search(line):
            window = 6
        if window:
            window -= 1
            name = _TABLE.search(line)
            if name:
                out.append(Table("table", name.group(1), path, number))
                window = 0
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    logs = _changelogs(files)
    edges = {path: _included(files, logs, path) for path in logs}
    pulled = {target for targets in edges.values() for target in targets}
    counts = {
        path: sum(1 for line in files.lines(path) if _CHANGESET[kind].search(line))
        for path, kind in logs.items()
    }
    for path, kind in logs.items():
        if kind in ("yaml", "json"):
            found.tables += _tables(files, path)
    for root in sorted(p for p in logs if p not in pulled):
        reach = _reach(root, edges)
        folder = root.rpartition("/")[0] or "."
        total = sum(counts[p] for p in reach)
        detail = {"changelogs": len(reach), "change_sets": total, "format": logs[root],
                  "order": [p.removeprefix(folder + "/") for p in reach[1:41]]}  # fmt: skip
        found.units.append(
            Unit("liquibase-changelog", set_name(folder, files), folder, root, ["liquibase"],
                 detail)
        )  # fmt: skip
        found.entry_points.append(
            EntryPoint("migration", root, root, 1, _TRIGGER, max(total, 1), "pipeline")
        )
    return found


@resolver("liquibase-include")
def resolve_include(index: RefIndex, origin: str, target: str) -> str | None:
    """An included file, when the citing file is a changelog. Other YAML has ``file:`` too."""
    if origin.lower().endswith(_SUFFIXES) and _format(index.files, origin):
        return _find(index.all, origin, target)
    return None
