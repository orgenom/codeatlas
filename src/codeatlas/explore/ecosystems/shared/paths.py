"""Paths and lines inside one source, the way every pack writes them.

A path here is relative to the source root, with ``/`` between parts. Two spellings of the
root are in use and both are kept: ``"."``, as units and the survey write it, and ``""``, which
joins cleanly (``f"{folder}/{name}"`` needs no special case). Each helper says which it returns;
a folder passed in may be either.

Packs used to carry their own copy of each of these (about seventy between them), and the
copies had drifted: some read ``\\`` as a separator and some did not, some let ``..`` climb
out of the source and some did not. Use these instead.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Sequence
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from ...survey import SourceFiles

ROOTS = ("", ".")


def folder_of(path: str) -> str:
    """The folder a file is in. ``"."`` at the source root."""
    return path.rpartition("/")[0] or "."


def parent(path: str) -> str:
    """The folder a file is in. ``""`` at the source root."""
    return path.rpartition("/")[0]


def join_parts(*parts: str) -> str:
    """Parts as one path, empty ones left out: ``join_parts("", "src", "a.py") == "src/a.py"``."""
    return "/".join(p for p in parts if p)


def child(folder: str, relative: str) -> str:
    """``relative`` inside ``folder``, where either spelling of the root is the root."""
    return relative if folder in ROOTS else join_parts(folder, relative)


def resolve(folder: str, relative: str, *, root: str = ".", strict: bool = False) -> str | None:
    """A path written in a file in ``folder``, seen from the source root.

    ``\\`` is read as ``/``; ``.`` and empty parts are dropped; ``..`` goes up a folder. A
    ``..`` above the root stays at the root, or gives None with ``strict``. The root itself
    comes back as ``root``.
    """
    parts: list[str] = []
    for part in f"{folder}/{relative}".replace("\\", "/").split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            if parts:
                parts.pop()
            elif strict:
                return None
            continue
        parts.append(part)
    return "/".join(parts) or root


def join(folder: str, relative: str, *, root: str = ".") -> str:
    """:func:`resolve` that never gives None: a ``..`` above the root stays at the root."""
    return resolve(folder, relative, root=root) or root


def under(folder: str, path: str) -> bool:
    """True when ``path`` is inside ``folder`` (any path is inside the root)."""
    return folder in ROOTS or path.startswith(folder + "/")


def relative_to(folder: str, path: str) -> str | None:
    """``path`` relative to ``folder``, or None when it is not inside."""
    if folder in ROOTS:
        return path
    return path[len(folder) + 1 :] if path.startswith(folder + "/") else None


def nearest(path: str, folders: Iterable[str]) -> str | None:
    """The deepest of ``folders`` that contains ``path``."""
    inside = [f for f in folders if under(f, path)]
    return max(inside, key=len) if inside else None


def line_of(lines: Sequence[str], needle: str) -> int | None:
    """The first line (from 1) holding ``needle``."""
    return next((n for n, line in enumerate(lines, start=1) if needle in line), None)


def key_line(lines: Sequence[str], key: str) -> int | None:
    """The first line naming ``"key"`` in quotes, as a JSON manifest writes a key."""
    return line_of(lines, f'"{key}"')


def match_line(lines: Sequence[str], pattern: str | re.Pattern[str]) -> int | None:
    """The first line (from 1) that ``pattern`` matches at its start."""
    rx = re.compile(pattern) if isinstance(pattern, str) else pattern
    return next((n for n, line in enumerate(lines, start=1) if rx.match(line)), None)


def read_json(files: SourceFiles, path: str) -> dict[str, Any]:
    """A JSON file holding an object, or ``{}``. A byte-order mark is allowed, as some tools
    write one."""
    try:
        data = json.loads((files.text(path) or "").lstrip("﻿"))
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}
