"""CodeTour files, read as tours.

A CodeTour (``.tours/*.tour``, or ``.vscode/tours``, ``.github/tours``) is JSON:
a title, a description and steps that each point at a file and line, a folder, or
nothing. Each becomes a stop on the deepest entity that covers its file, so a tour
the team already wrote plays in the Stories dock without being written twice.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

FOLDERS = (".tours", ".vscode/tours", ".github/tours")


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:60] or "tour"


def files_of(paths: list[str], root: Path | None = None) -> list[str]:
    found = {p for p in paths if p.endswith(".tour") and p.rsplit("/", 1)[0] in FOLDERS}
    # Tour folders start with a dot and are often left out of coverage, so look on disk too.
    if root is not None:
        for folder in FOLDERS:
            if (root / folder).is_dir():
                found |= {f"{folder}/{p.name}" for p in (root / folder).glob("*.tour")}
    return sorted(found)


def _caption(text: str) -> str:
    first = next((ln.strip() for ln in text.splitlines() if ln.strip()), "")
    first = re.sub(r"[#*_`>]+", "", first).strip()
    return (first[:117] + "...") if len(first) > 120 else first


def guide(
    data: dict[str, Any],
    file: str,
    source: str,
    place: Callable[[str], str | None],
) -> tuple[dict[str, Any] | None, list[str]]:
    """One tour as a guide, and the steps that had nowhere to stand."""
    title = str(data.get("title") or Path(file).stem)
    beats: list[dict[str, Any]] = []
    lost: list[str] = []
    for i, step in enumerate(data.get("steps", []), 1):
        path = step.get("file") or step.get("directory")
        text = str(step.get("title") or step.get("description") or "")
        caption = _caption(text) or f"Step {i}"
        at = place(path) if path else None
        if at is None:
            if path:
                lost.append(f"{file}: step {i} points at {path}, which no entity covers")
            beats.append({"kind": "moment", "caption": caption})
            continue
        beat: dict[str, Any] = {"kind": "stop", "at": at, "caption": caption}
        if step.get("file"):
            ref: dict[str, Any] = {"source": source, "path": step["file"]}
            line = step.get("line")
            if isinstance(line, int) and line > 0:
                ref["lines"] = [line, line]
            beat["show"] = ref
        beats.append(beat)
    if not beats:
        return None, lost
    out: dict[str, Any] = {
        "id": f"tour/{slug(title)}",
        "kind": "tour",
        "name": title[:60],
        "beats": beats,
        "status": "read",
        "origin": file,
    }
    if data.get("description"):
        out["summary"] = _caption(str(data["description"]))[:160]
    return out, lost


def read(
    root: Path, files: list[str], source: str, place: Callable[[str], str | None]
) -> tuple[list[dict[str, Any]], list[str]]:
    guides: list[dict[str, Any]] = []
    problems: list[str] = []
    for file in files_of(files, root):
        try:
            data = json.loads((root / file).read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            problems.append(f"{file}: {exc}")
            continue
        made, lost = guide(data, file, source, place)
        problems += lost
        if made:
            guides.append(made)
    return guides, problems
