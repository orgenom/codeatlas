"""Folders of ordered schema migrations: one unit and one entry candidate for each.

Shared by the packs that find migration sets (sql, flyway, liquibase, alembic and the
JavaScript ORM packs).
"""

from __future__ import annotations

import re

from ...survey import EntryPoint, Findings, SourceFiles, Unit

_NUMBER = re.compile(r"[A-Za-z]?(\d+)")
#: Scripts that a JavaScript migration tool runs in file-name order.
JS_SUFFIXES = (".js", ".ts", ".cjs", ".mjs")


def in_order(names: list[str]) -> tuple[list[str], str]:
    """Names in the order a migration tool applies them, and how that order is written.

    ``timestamp`` and ``sequence`` sort by the leading number, so ``2_x`` comes before
    ``10_x``. ``lexical`` is plain name order, when not every name starts with a number.
    """
    numbers = [_NUMBER.match(name) for name in names]
    if not names or not all(numbers):
        return sorted(names), "lexical"
    keyed = sorted((int(m.group(1)), name) for m, name in zip(numbers, names, strict=True) if m)
    digits = min(len(m.group(1)) for m in numbers if m)
    return [name for _, name in keyed], "timestamp" if digits >= 10 else "sequence"


def set_name(folder: str, files: SourceFiles) -> str:
    """A name that tells two migration folders apart: the last two folders of the path."""
    return "/".join(folder.split("/")[-2:]) if folder != "." else files.root.name


def migration_set(
    files: SourceFiles,
    kind: str,
    folder: str,
    manifest: str,
    members: list[str],
    tool: str,
    trigger: str | None,
    detail: dict[str, object] | None = None,
) -> Findings:
    """One unit for a folder of ordered migrations, and one entry candidate for all of them.

    ``members`` are paths inside ``folder``. ``trigger`` None means another pack already
    names the entry point.
    """
    found = Findings()
    if not members:
        return found
    prefix = "" if folder == "." else folder + "/"
    ordered, ordering = in_order([m.removeprefix(prefix) for m in members])
    facts: dict[str, object] = {
        "files": len(ordered),
        "ordering": ordering,
        "first": ordered[0],
        "last": ordered[-1],
    }
    facts.update(detail or {})
    found.units.append(Unit(kind, set_name(folder, files), folder, manifest, [tool], facts))
    if trigger:
        name = f"{len(ordered)} {tool} migrations in {folder}"
        found.entry_points.append(
            EntryPoint("migration", name, prefix + ordered[0], 1, trigger, len(ordered), "pipeline")
        )
    return found


def under(files: SourceFiles, folder: str, suffixes: tuple[str, ...]) -> list[str]:
    """Files directly in ``folder`` with one of ``suffixes``. Type stubs are left out."""
    prefix = "" if folder == "." else folder + "/"
    return [
        f for f in files.files
        if f.startswith(prefix) and "/" not in f[len(prefix):]
        and f.lower().endswith(suffixes) and not f.lower().endswith(".d.ts")
    ]  # fmt: skip


def join(folder: str, relative: str) -> str:
    """``relative`` seen from ``folder``, with ``.`` and ``..`` worked out. ``.`` is the root."""
    parts: list[str] = []
    for part in f"{folder}/{relative}".replace("\\", "/").split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            if parts:
                parts.pop()
            continue
        parts.append(part)
    return "/".join(parts) or "."
