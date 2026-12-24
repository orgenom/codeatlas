"""Validating an overlay file (``<name>.overlay.json``, or ``<name>.runtime.json``).

Structure is checked against :class:`codeatlas.model.overlay.Overlay`, with the
same codes as an atlas (E001, E100, E101). Then, when the atlas it belongs to
can be read, every entity id the overlay names is looked up in it. An id the
atlas does not have is a warning, not an error: the viewer skips it, and an
overlay often outlives a rename until it is regenerated.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from ..model import Atlas
from ..model.overlay import OVERLAY_VERSION, Overlay
from .report import Diagnostic, Report, error, info, warning
from .versions import left_out

SUFFIX = ".overlay.json"
#: Every name an overlay file goes by: history and the like, and a live snapshot.
SUFFIXES = (SUFFIX, ".runtime.json")


def is_overlay(path: str | Path) -> bool:
    return Path(path).name.endswith(SUFFIXES)


def atlas_beside(path: Path) -> Path:
    """``tiny.overlay.json``, ``tiny.metrics.overlay.json`` and ``tiny.runtime.json`` belong
    to ``tiny.atlas.json``.
    """
    name = path.name
    for suffix in SUFFIXES:
        name = name.removesuffix(suffix)
    plain = path.with_name(f"{name}.atlas.json")
    # `<name>.<kind>.overlay.json`: the kind is the last dotted part, when no atlas has it.
    if not plain.is_file() and "." in name:
        kinded = path.with_name(f"{name.rsplit('.', 1)[0]}.atlas.json")
        if kinded.is_file():
            return kinded
    return plain


#: Pydantic names the branch of a union it tried. Not part of the document.
_BRANCHES = {"int", "float", "str", "bool"}


def _pointer(loc: tuple[Any, ...]) -> str:
    parts = list(loc)
    if len(parts) > 1 and parts[-1] in _BRANCHES:
        parts.pop()
    return "/" + "/".join(str(p).replace("~", "~0").replace("/", "~1") for p in parts)


def _structure(data: Any) -> tuple[Overlay | None, list[Diagnostic]]:
    if not isinstance(data, dict):
        return None, [error("E100", "", "An overlay is a JSON object.")]
    found: list[Diagnostic] = []
    version = data.get("overlay_version")
    if isinstance(version, str) and version.count(".") == 2:
        ours, theirs = OVERLAY_VERSION.split("."), version.split(".")
        if ours[0] != theirs[0] or (ours[0] == "0" and ours[1] != theirs[1]):
            found.append(
                error(
                    "E101",
                    "/overlay_version",
                    f"This validator reads overlay version {OVERLAY_VERSION}, "
                    f"but the file is version {version}.",
                    "Regenerate it with this codeatlas release.",
                )
            )
    try:
        return Overlay.model_validate(data), found
    except ValidationError as exc:
        seen: set[str] = set()
        for item in exc.errors():
            pointer = _pointer(item["loc"])
            if pointer not in seen:  # One finding per value, not one per union branch.
                seen.add(pointer)
                found.append(error("E100", pointer, item["msg"].removeprefix("Value error, ")))
        return None, found


def validate_overlay(data: Any, atlas: Atlas | None = None) -> Report:
    """Validate a parsed overlay, and its entity ids against ``atlas`` when one is given."""
    report = Report()
    overlay, found = _structure(data)
    report.extend(found)
    if overlay is None or not report.ok:
        return report
    if overlay.left_out:
        news = left_out(
            overlay.left_out, "/overlay_version", overlay.overlay_version, OVERLAY_VERSION
        )
        report.extend([news])
    for name in sorted({m for facts in overlay.entities.values() for m in facts.metrics}):
        if name not in overlay.metric_defs:
            message = f"Metric '{name}' has no entry in `metric_defs`."
            report.extend([warning("W702", "/metric_defs", message)])
    if atlas is None:
        return report
    known = {e.id for e in atlas.entities}
    report.extend(
        [
            warning(
                "W701",
                pointer,
                f"'{entity_id}' is not an entity in the atlas. The viewer skips it.",
                "Write the overlay again after the atlas changes (`codeatlas history`, "
                "`codeatlas metrics`, `codeatlas live snapshot`).",
            )
            for pointer, entity_id in overlay.references()
            if entity_id not in known
        ]
    )
    return report


def validate_overlay_file(path: str | Path, atlas: str | Path | None = None) -> Report:
    """Validate an overlay file, against ``atlas`` or else the atlas file beside it."""
    path = Path(path)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except OSError as exc:
        return Report([error("E001", "", f"Cannot read {path}: {exc}")])
    except json.JSONDecodeError as exc:
        message = f"Not valid JSON: {exc.msg} at line {exc.lineno}, column {exc.colno}."
        return Report([error("E001", "", message)])
    atlas_path = Path(atlas) if atlas else atlas_beside(path)
    model: Atlas | None = None
    note: Diagnostic | None = None
    if not atlas_path.is_file():
        note = info(
            "I701",
            "",
            f"No atlas at {atlas_path}, so entity ids were not checked.",
            "Name it with --atlas.",
        )
    else:
        try:
            model = Atlas.model_validate_json(atlas_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            note = info(
                "I701",
                "",
                f"{atlas_path} is not a valid atlas, so entity ids were not checked.",
                f"Run: codeatlas validate {atlas_path}",
            )
    report = validate_overlay(data, model)
    if note and report.ok:
        report.extend([note])
    return report
