"""Validating an atlas.

Checks run in passes: structure, references, vocabulary, lint, then the
optional source checks. A pass only runs if every earlier pass found no errors,
so one mistake is not reported five different ways.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from .. import ATLAS_VERSION
from ..model import Atlas
from ..model.formats import is_later_patch
from ..vocab import Registry, load_registry
from .context import Context, Options
from .overlay import is_overlay, validate_overlay_file
from .registry import PASSES, check, checks_for
from .report import Diagnostic, Report, Severity, error, info, warning
from .versions import RELEASES, diagnose, readable

__all__ = [
    "Context",
    "Diagnostic",
    "Options",
    "Report",
    "Severity",
    "check",
    "error",
    "info",
    "validate",
    "validate_file",
    "warning",
]


def _pointer(loc: tuple[Any, ...]) -> str:
    parts = ["from" if p == "from_" else "$schema" if p == "schema_" else str(p) for p in loc]
    # Drop pydantic's union branch markers, which are not part of the document.
    parts = [p for p in parts if not (p.startswith("function-") or p[:1].isupper() or "[" in p)]
    return "/" + "/".join(parts) if parts else ""


def _minors() -> str:
    return ", ".join(release.rsplit(".", 1)[0] + ".x" for release in RELEASES)


def _structure(data: Any) -> tuple[Atlas | None, list[Diagnostic]]:
    if not isinstance(data, dict):
        return None, [error("E100", "", "An atlas is a JSON object.")]
    found: list[Diagnostic] = []
    version = data.get("atlas_version")
    if isinstance(version, str) and version.count(".") == 2 and not readable(version):
        # The one thing worth saying: whatever else does not fit follows from it.
        unreadable = error(
            "E101",
            "/atlas_version",
            f"This validator reads atlas versions {_minors()}, but the file is version {version}.",
            "Update CodeAtlas, or make the map again with this release.",
        )
        return None, [unreadable]
    try:
        return Atlas.model_validate(data), found
    except ValidationError as exc:
        missing: dict[tuple[str, int], list[str]] = {}
        for item in exc.errors():
            loc = item["loc"]
            partial = _partial_entry(data, loc) if item["type"] == "missing" else None
            if partial is not None:
                missing.setdefault(partial, []).append(str(loc[2]))
                continue
            message = item["msg"].removeprefix("Value error, ")
            found.append(error("E100", _pointer(loc), message))
        for (section, index), fields in missing.items():
            found.append(_no_such_entry(data, section, index, fields))
        return None, found


#: Sections whose entries are merged by id, with what one entry is called.
_KEYED = {
    "sources": "source", "entities": "entity", "groups": "group", "flows": "flow",
    "stories": "story", "constraints": "constraint", "teams": "team",
}  # fmt: skip


def _partial_entry(data: dict[str, Any], loc: tuple[Any, ...]) -> tuple[str, int] | None:
    """The (section, index) of a keyed entry that has an id but lacks a required field."""
    if len(loc) != 3 or loc[0] not in _KEYED or not isinstance(loc[1], int):
        return None
    entries = data.get(loc[0])
    if not isinstance(entries, list) or loc[1] >= len(entries):
        return None
    entry = entries[loc[1]]
    if not isinstance(entry, dict) or not isinstance(entry.get("id"), str):
        return None
    return loc[0], loc[1]


def _no_such_entry(data: dict[str, Any], section: str, index: int, fields: list[str]) -> Diagnostic:
    """One E100 for an entry that only adds to another, when nothing defines that id."""
    entry_id = data[section][index]["id"]
    what = _KEYED[section]
    names = ", ".join(fields)
    return error(
        "E100",
        f"/{section}/{index}",
        f"No {what} with id '{entry_id}' gives its {names}. An entry that only adds to "
        f"another (notes, tags, links) needs an entry with the same id somewhere else.",
        f"Check '{entry_id}' for a typo against the ids that exist (`codeatlas outline`), "
        f"or give this entry its {names}.",
    )


def validate(
    data: Any, *, registry: Registry | None = None, options: Options | None = None
) -> Report:
    """Validate an already-parsed atlas document."""
    report = Report()
    atlas, found = _structure(data)
    report.extend(found)
    if atlas is None or not report.ok:
        return report
    report.extend(diagnose(atlas))
    ctx = Context(atlas=atlas, registry=registry or load_registry(), options=options or Options())
    for pass_name in PASSES:
        for fn in checks_for(pass_name):
            report.extend(_news(atlas, list(fn(ctx))))
        if not report.ok:
            return report
    if ctx.options.follow and ctx.options.base_dir is not None:
        report.extend(_follow(ctx))
    return report


#: Words the vocabulary does not have: a kind, tag or aspect, a shape, a shape's param.
_UNKNOWN_WORD = {"E301", "E302", "E303"}


def _news(atlas: Atlas, found: list[Diagnostic]) -> list[Diagnostic]:
    """In a file from a later patch of the format, a word this release lacks is not a mistake."""
    if not is_later_patch(atlas.atlas_version, ATLAS_VERSION):
        return found
    return [
        warning(
            "W104",
            d.path,
            f"{d.message} The file is format {atlas.atlas_version}, newer than this release, "
            f"which may be why.",
            "Update CodeAtlas to see it as it was meant.",
        )
        if d.code in _UNKNOWN_WORD
        else d
        for d in found
    ]


def _follow(ctx: Context) -> list[Diagnostic]:
    found: list[Diagnostic] = []
    assert ctx.options.base_dir is not None
    for i, entity in enumerate(ctx.atlas.entities):
        if entity.child_atlas is None or "://" in entity.child_atlas.href:
            continue
        pointer = f"/entities/{i}/child_atlas/href"
        child = ctx.options.base_dir / entity.child_atlas.href
        if not child.is_file():
            found.append(
                error("E601", pointer, f"Child atlas '{entity.child_atlas.href}' was not found.")
            )
            continue
        sub = validate_file(child, registry=ctx.registry, options=ctx.options)
        found.extend(
            Diagnostic(d.code, d.severity, f"{pointer} -> {d.path}", d.message, d.hint)
            for d in sub.diagnostics
        )
    return found


def validate_file(
    path: str | Path, *, registry: Registry | None = None, options: Options | None = None
) -> Report:
    """Validate an atlas file on disk. An overlay file (``*.overlay.json``) is validated as one."""
    path = Path(path)
    if is_overlay(path):
        return validate_overlay_file(path)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except OSError as exc:
        return Report([error("E001", "", f"Cannot read {path}: {exc}")])
    except json.JSONDecodeError as exc:
        return Report(
            [
                error(
                    "E001",
                    "",
                    f"Not valid JSON: {exc.msg} at line {exc.lineno}, column {exc.colno}.",
                )
            ]
        )
    options = options or Options()
    if options.base_dir is None or options.follow:
        options = Options(**{**options.__dict__, "base_dir": path.parent})
    return validate(data, registry=registry, options=options)
