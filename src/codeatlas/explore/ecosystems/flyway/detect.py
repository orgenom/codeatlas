"""Flyway: SQL migrations named by version, grouped by the folder Flyway scans."""

from __future__ import annotations

import re

from ...survey import EntryPoint, Findings, SourceFiles, Unit
from ..shared.migration_sets import set_name

_NAME = re.compile(r"^(?:([VUB])(\d+(?:[._]\d+)*)|(R))__(.+)\.sql$")
_TRIGGER = "Flyway runs at deploy, or when the application starts."


def _location(path: str) -> str:
    """The folder Flyway scans: ``db/migration`` if the path has it, else the file's folder."""
    folder = path.rpartition("/")[0]
    marker = f"/{folder}/".find("/db/migration/")
    return folder[: marker + len("db/migration")] if marker >= 0 else folder or "."


def _version(text: str) -> tuple[int, ...]:
    return tuple(int(part) for part in re.split(r"[._]", text))


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    sets: dict[str, list[tuple[str, re.Match[str]]]] = {}
    for path in files.with_suffix(".sql"):
        match = _NAME.match(path.rsplit("/", 1)[-1])
        if match:
            sets.setdefault(_location(path), []).append((path, match))
    for folder, members in sorted(sets.items()):
        versioned = sorted(
            ((_version(m.group(2)), path) for path, m in members if m.group(1) in ("V", "B")),
        )
        first = versioned[0][1] if versioned else min(path for path, _ in members)
        prefix = "" if folder == "." else folder + "/"
        detail: dict[str, object] = {
            "versioned": len(versioned),
            "repeatable": sum(1 for _, m in members if m.group(3)),
            "undo": sum(1 for _, m in members if m.group(1) == "U"),
            "ordering": "version",
        }
        if versioned:
            detail["first"] = first.removeprefix(prefix)
            detail["last"] = versioned[-1][1].removeprefix(prefix)
            detail["latest_version"] = ".".join(str(n) for n in versioned[-1][0])
        found.units.append(
            Unit("flyway-migrations", set_name(folder, files), folder, first, ["flyway", "sql"],
                 detail)
        )  # fmt: skip
        name = f"{len(members)} flyway migrations in {folder}"
        found.entry_points.append(
            EntryPoint("migration", name, first, 1, _TRIGGER, len(members), "pipeline")
        )
    return found
