"""SQL migration folders by convention: one unit and one entry candidate per folder.

A folder named ``migrations``, ``migration`` or ``migrate`` that holds ``.sql`` files is a
migration set, whatever tool applies it (golang-migrate, dbmate, goose, sqlx, Supabase, a
shell script). Files that a more specific pack owns are left to it: Flyway names, Prisma
and Drizzle folders, Liquibase formatted SQL.
"""

from __future__ import annotations

import re

from ...survey import Findings, SourceFiles
from ..shared.migration_sets import migration_set

_FOLDERS = frozenset({"migrations", "migration", "migrate"})
_FLYWAY = re.compile(r"^(?:[VUB]\d[\d._]*|R)__.+\.sql$")
_DOWN = re.compile(r"(?i)(?:[._-]down\.sql|/down\.sql|[._-]rollback\.sql)$")
_TRIGGER = "A migration tool or a person applies the files in order."


def _root(path: str) -> str | None:
    """The outermost folder with a migration name above this file."""
    parts = path.split("/")[:-1]
    for position, part in enumerate(parts):
        if part.lower() in _FOLDERS:
            return "/".join(parts[: position + 1])
    return None


def _owned_elsewhere(files: SourceFiles, path: str, root: str, listed: set[str]) -> bool:
    base = path.rsplit("/", 1)[-1]
    if _FLYWAY.match(base):
        return True
    if base == "migration.sql" and f"{root}/migration_lock.toml" in listed:
        return True  # Prisma
    if f"{root}/meta/_journal.json" in listed:
        return True  # Drizzle
    lines = files.lines(path)
    return bool(lines) and lines[0].lower().startswith("--liquibase formatted sql")


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    listed = set(files.files)
    sets: dict[str, list[str]] = {}
    for path in files.with_suffix(".sql"):
        root = _root(path)
        if root and not _owned_elsewhere(files, path, root, listed):
            sets.setdefault(root, []).append(path)
    for root, members in sorted(sets.items()):
        down = [m for m in members if _DOWN.search(m)]
        up = [m for m in members if m not in down]
        detail: dict[str, object] = {"down_files": len(down)} if down else {}
        found.extend(
            migration_set(files, "sql-migrations", root, min(up or members), up or members,
                          "sql", _TRIGGER, detail)
        )  # fmt: skip
    return found
