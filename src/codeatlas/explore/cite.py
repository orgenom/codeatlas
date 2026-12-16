"""Citing by quote: the agent says what it read, the script finds where that is.

Line numbers are fragile. An agent has to carry them from a read to a
fragment, and one edit to the file shifts every one of them. So a source
reference in a fragment may leave ``lines`` out and say what to find::

    { "source": "api", "path": "app/api.py", "find": "def add_todo(" }
    { "source": "api", "path": "app/api.py", "find": "def add_todo(", "until": "return todo" }

``assemble`` turns that into ``lines`` and keeps the phrase as ``x-quote``.
With the phrase kept, ``check`` can tell that the code moved under a citation,
and a later run can find it again.

Matching ignores differences in whitespace inside the phrase, so a phrase copied
across a line break still matches. Leading spaces are kept: ``"  kafka:"`` matches
only a line indented by exactly two spaces.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

#: Fragment-only keys. They never reach the atlas.
KEYS = ("find", "until", "after", "nth")
_SPACE = re.compile(r"\s+")


class CiteError(Exception):
    """A phrase that was not found, or found more than once."""


@dataclass
class _Flat:
    """A file with every run of whitespace collapsed, and the line of each character."""

    text: str
    line_of: list[int]


def _flatten(text: str) -> _Flat:
    out: list[str] = []
    lines: list[int] = []
    gap = False
    for number, line in enumerate(text.splitlines(), start=1):
        for char in line:
            if char.isspace():
                gap = True
                continue
            if gap and out:
                out.append(" ")
                lines.append(number)
            gap = False
            out.append(char)
            lines.append(number)
        gap = True
    return _Flat("".join(out), lines)


def _norm(phrase: str) -> str:
    return _SPACE.sub(" ", phrase.strip())


def _all(haystack: str, needle: str, start: int = 0) -> list[int]:
    out: list[int] = []
    at = haystack.find(needle, start)
    while at != -1:
        out.append(at)
        at = haystack.find(needle, at + 1)
    return out


def find_lines(
    text: str,
    find: str,
    *,
    until: str | None = None,
    after: str | None = None,
    nth: int | None = None,
) -> tuple[int, int]:
    """The inclusive 1-based line range of a phrase. Raises :class:`CiteError`."""
    flat = _flatten(text)
    needle = _norm(find)
    if not needle:
        raise CiteError("`find` is empty.")
    start = 0
    if after:
        anchor = flat.text.find(_norm(after))
        if anchor == -1:
            raise CiteError(f"`after` phrase not found: {after!r}")
        start = anchor + len(_norm(after))
    hits = _all(flat.text, needle, start)
    indent = find[: len(find) - len(find.lstrip(" \t"))] if "\n" not in find[:1] else ""
    if indent and hits:
        # A phrase written with leading spaces means that indentation: ``"  kafka:"`` is the
        # service at depth 2, not a ``kafka:`` key deeper in. Keep the hits that start a
        # line indented exactly so.
        lines = text.splitlines()
        hits = [
            h for h in hits
            if (row := lines[flat.line_of[h] - 1]).startswith(indent)
            and not row[len(indent) :][:1].isspace()
            and _norm(row).startswith(needle.split(" ", 1)[0])
        ]  # fmt: skip
    if len(hits) > 1 and (needle[-1:].isalnum() or needle[-1:] == "_"):
        # ``container_name: frontend`` is the word, not the start of ``frontend-proxy``.
        whole = [h for h in hits if not re.match(r"[\w-]", flat.text[h + len(needle):][:1])]
        hits = whole or hits
    if not hits:
        where = " after the `after` phrase" if after else ""
        raise CiteError(f"not found{where}: {find!r}")
    if nth is not None:
        if not 1 <= nth <= len(hits):
            raise CiteError(f"`nth` is {nth}, but {find!r} appears {len(hits)} time(s).")
        hits = [hits[nth - 1]]
    if len(hits) > 1:
        lines = ", ".join(str(flat.line_of[h]) for h in hits[:12])
        raise CiteError(
            f"{find!r} appears {len(hits)} times (lines {lines}). Use a longer phrase, "
            "or add `after` (a phrase that comes before it) or `nth`."
        )
    first = hits[0]
    last = first + len(needle) - 1
    if until:
        end = flat.text.find(_norm(until), first)
        if end == -1:
            raise CiteError(f"`until` phrase not found after the match: {until!r}")
        last = end + len(_norm(until)) - 1
    return flat.line_of[first], flat.line_of[last]


def quote_still_there(text: str, quote: str, lines: tuple[int, int]) -> bool:
    """True if the cited lines still begin with the phrase they were cited for."""
    flat = _flatten(text)
    return any(flat.line_of[h] == lines[0] for h in _all(flat.text, _norm(quote)))


def _refs(node: Any, pointer: str = "") -> list[tuple[str, dict[str, Any]]]:
    """Every source reference in a document that asks to be found."""
    out: list[tuple[str, dict[str, Any]]] = []
    if isinstance(node, dict):
        if "find" in node and "path" in node:
            out.append((pointer, node))
        for key, value in node.items():
            out += _refs(value, f"{pointer}/{key}")
    elif isinstance(node, list):
        for i, value in enumerate(node):
            out += _refs(value, f"{pointer}/{i}")
    return out


def resolve_quotes(doc: dict[str, Any], roots: dict[str, Path]) -> list[str]:
    """Turn every ``find`` in a document into ``lines``, in place. Returns the problems."""
    problems: list[str] = []
    cache: dict[Path, str | None] = {}
    for pointer, ref in _refs(doc):
        source, path = ref.get("source"), ref.get("path")
        where = f"{pointer}: {source}:{path}"
        root = roots.get(str(source))
        if root is None:
            problems.append(f"{where}: `find` needs the source's folder, and '{source}' has none.")
            continue
        file = root / str(path)
        if file not in cache:
            try:
                cache[file] = file.read_text(encoding="utf-8", errors="replace")
            except OSError:
                cache[file] = None
        text = cache[file]
        if text is None:
            problems.append(f"{where}: cannot read the file to find the phrase.")
            continue
        try:
            start, end = find_lines(
                text, str(ref["find"]), until=ref.get("until"), after=ref.get("after"),
                nth=ref.get("nth"),
            )  # fmt: skip
        except CiteError as exc:
            problems.append(f"{where}: {exc}")
            continue
        ref["lines"] = [start, end]
        ref["x-quote"] = _norm(str(ref["find"]))
        for key in KEYS:
            ref.pop(key, None)
    return problems
