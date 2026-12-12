"""Line-based readers for contract files (OpenAPI, AsyncAPI, JSON Schema, buf, codegen configs).

YAML has no parser in the standard library, so ``yaml_items`` reads block-style
YAML by indentation. It is enough to find ``paths``, ``servers`` or ``channels``
in a contract. It does not understand flow style (``{a: b}`` and ``[a, b]`` are
left as text), anchors, aliases and merge keys, keys that span lines, or a
plain scalar continued over several lines. JSON goes through ``json``.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any

from ...survey import SourceFiles

#: The segment that stands for "one item of a list" in an item's path.
ITEM = "-"

_YAML_LINE = re.compile(
    r"""^(?P<indent>\s*)(?P<dash>-\s+)?
        (?:"(?P<dq>[^"]+)"|'(?P<sq>[^']+)'|(?P<bare>[^\s#'"\[{&*!|>-].*?))
        \s*:(?:\s+(?P<value>.*)|\s*)$""",
    re.VERBOSE,
)
_YAML_SCALAR_ITEM = re.compile(r"^(\s*)-\s+(.+)$")
_JSON_KEY = re.compile(r'"((?:[^"\\]|\\.)*)"\s*:')
_URL = re.compile(r"^[a-z][a-z0-9+.-]*://", re.IGNORECASE)


@dataclass(frozen=True)
class Item:
    """One key or list entry of a document: where it is, and its value if it is a scalar."""

    path: tuple[str, ...]
    value: str | None
    line: int


def scalar(text: str | None) -> str | None:
    """A YAML scalar without quotes or a trailing comment. None for a block, anchor or nothing."""
    text = (text or "").strip()
    if not text or text[0] in "|>&*":
        return None
    if text[0] in "'\"" and text[0] in text[1:]:
        return text[1 : text.index(text[0], 1)]
    return text.split(" #", 1)[0].strip() or None


def flow_list(text: str | None) -> list[str]:
    """The items of an inline ``[a, "b"]`` list, or the one scalar as a list."""
    text = (text or "").strip()
    if text.startswith("[") and text.endswith("]"):
        return [v for part in text[1:-1].split(",") if (v := scalar(part))]
    value = scalar(text)
    return [value] if value else []


def yaml_items(lines: list[str]) -> list[Item]:
    """Keys and list entries of block-style YAML, each with its path from the top."""
    out: list[Item] = []
    stack: list[tuple[int, str]] = []
    block: int | None = None  # indent of a key whose value is a `|` or `>` text block
    for number, raw in enumerate(lines, start=1):
        text = raw.rstrip()
        stripped = text.lstrip()
        if not stripped or stripped.startswith("#"):
            continue
        depth = len(text) - len(stripped)
        if block is not None:
            if depth > block:
                continue
            block = None
        if stripped in ("---", "..."):
            stack.clear()
            continue
        match = _YAML_LINE.match(text)
        plain = None if match else _YAML_SCALAR_ITEM.match(text)
        if plain or (match and match.group("dash")):
            while stack and (stack[-1][0] > depth or stack[-1] == (depth, ITEM)):
                stack.pop()
            stack.append((depth, ITEM))
        if plain:
            out.append(Item(tuple(s for _, s in stack), scalar(plain.group(2)), number))
        if not match:
            continue
        dash = match.group("dash") or ""
        key = match.group("dq") or match.group("sq") or match.group("bare")
        at = depth + len(dash)
        while not dash and stack and stack[-1][0] >= at:
            stack.pop()
        value = (match.group("value") or "").strip()
        if value[:1] in ("|", ">"):
            block = at
        stack.append((at, key))
        out.append(Item(tuple(s for _, s in stack), scalar(value), number))
    return out


def json_items(text: str) -> list[Item]:
    """The same view of a JSON document. Lines come from where each key is written."""
    try:
        data = json.loads(text)
    except ValueError:
        return []
    written: dict[str, list[int]] = {}
    for number, line in enumerate(text.splitlines(), start=1):
        for match in _JSON_KEY.finditer(line):
            written.setdefault(match.group(1), []).append(number)
    seen: dict[str, int] = {}
    out: list[Item] = []

    def line_of(key: str) -> int:
        lines = written.get(key) or [1]
        seen[key] = seen.get(key, 0) + 1
        return lines[min(seen[key], len(lines)) - 1]

    def walk(node: Any, path: tuple[str, ...], line: int) -> None:
        if isinstance(node, dict):
            for key, child in node.items():
                here = line_of(str(key))
                out.append(Item((*path, str(key)), _json_scalar(child), here))
                walk(child, (*path, str(key)), here)
        elif isinstance(node, list):
            for child in node:
                if not isinstance(child, dict | list):
                    out.append(Item((*path, ITEM), _json_scalar(child), line))
                walk(child, (*path, ITEM), line)

    walk(data, (), 1)
    return out


def _json_scalar(value: Any) -> str | None:
    if isinstance(value, dict | list):
        return None
    return value if isinstance(value, str) else json.dumps(value)


def read_items(files: SourceFiles, path: str) -> list[Item]:
    """A JSON or YAML file as items. Empty when it cannot be read or parsed."""
    if path.lower().endswith(".json"):
        return json_items(files.text(path) or "")
    return yaml_items(files.lines(path))


def head(files: SourceFiles, path: str, size: int = 4096) -> str:
    """The start of a file: enough to tell what kind of document it is, cheaply."""
    return (files.text(path) or "")[:size]


def folder_of(path: str) -> str:
    """The folder of a file, with ``.`` for the source root (as units write it)."""
    return path.rpartition("/")[0] or "."


def is_url(value: str) -> bool:
    return bool(_URL.match(value))


def join_path(folder: str, relative: str) -> str:
    """``relative`` seen from ``folder``, with ``.`` and ``..`` worked out."""
    parts: list[str] = []
    for part in f"{'' if folder == '.' else folder}/{relative}".replace("\\", "/").split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            if parts:
                parts.pop()
            continue
        parts.append(part)
    return "/".join(parts)


def local_path(files: SourceFiles, folder: str, written: str) -> str:
    """A path a config names, as a file of this source if it is one, else as written.

    "As written" is the useful answer for a URL or a path that leaves the
    source: it is the evidence that the contract lives in another codebase.
    """
    written = written.strip().strip("'\"`")
    if not written or is_url(written):
        return written
    path = join_path(folder, written)
    known = set(files.files) | set(files.all_files)
    return path if path in known or path in files.folders else written
