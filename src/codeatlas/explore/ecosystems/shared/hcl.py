"""A small tolerant reader for HCL (Terraform, OpenTofu, Terragrunt, lock files).

HCL has no parser in the standard library. ``parse`` matches braces after blanking
comments, strings and heredocs, and gives blocks, their labels and their attributes
as raw text. What it misses, on purpose:

- Expressions are not evaluated. A name built with ``${var.env}`` or ``local.x`` is
  not a name here: ``Attr.plain`` answers only for a plain quoted string.
- ``dynamic`` blocks, ``count`` and ``for_each`` are not expanded: one block is one row.
- A value continued on the next line without an open bracket (a ``? :`` split over
  lines) ends at the first line.
- JSON syntax (``.tf.json``) is read with ``json``; its blocks carry line 1.
- JSON inside ``jsonencode(...)`` or a heredoc is opaque text.
"""

from __future__ import annotations

import bisect
import json
import re
from collections.abc import Iterator
from dataclasses import dataclass, field

#: A quoted string with no template in it: the only kind of value taken as a fact.
_PLAIN = re.compile(r'"((?:[^"\\$%]|[$%](?!\{))*)"')
_BARE = re.compile(r"[\w.-]+")
_HEREDOC = re.compile(r"<<-?([A-Za-z_]\w*)[ \t]*\r?\n")


@dataclass
class Attr:
    """``name = value``. ``raw`` is the value as written."""

    raw: str
    line: int
    #: The keys of a ``{ ... }`` value, read the same way.
    items: dict[str, Attr] = field(default_factory=dict)

    @property
    def plain(self) -> str | None:
        """The text of a plain quoted string. None for anything computed."""
        match = _PLAIN.fullmatch(self.raw)
        return match.group(1) if match else None

    @property
    def word(self) -> str | None:
        """A plain string, or a bare word such as ``true``, ``5`` or ``aws.west``."""
        return self.plain if self.plain is not None else (
            self.raw if _BARE.fullmatch(self.raw) else None
        )  # fmt: skip


@dataclass
class Block:
    """``kind "label" "label" { ... }`` with its attributes and nested blocks."""

    kind: str
    labels: list[str] = field(default_factory=list)
    line: int = 1
    attrs: dict[str, Attr] = field(default_factory=dict)
    blocks: list[Block] = field(default_factory=list)

    def all(self, kind: str) -> list[Block]:
        return [b for b in self.blocks if b.kind == kind]

    def first(self, kind: str) -> Block | None:
        return next((b for b in self.blocks if b.kind == kind), None)

    def text(self, name: str) -> str | None:
        attr = self.attrs.get(name)
        return attr.plain if attr else None

    def walk(self) -> Iterator[Block]:
        yield self
        for block in self.blocks:
            yield from block.walk()


def _string_end(text: str, i: int) -> int:
    """The closing quote of the string opening at ``i``, past any ``${ ... }`` inside it."""
    j, n = i + 1, len(text)
    while j < n:
        c = text[j]
        if c == "\\":
            j += 2
        elif c == '"' or c == "\n":
            return j
        elif c in "$%" and text.startswith("{", j + 1):
            j = _template_end(text, j + 2) + 1
        else:
            j += 1
    return n


def _template_end(text: str, j: int) -> int:
    """The ``}`` closing a template that opened just before ``j``. Strings inside may nest."""
    depth, n = 1, len(text)
    while j < n:
        c = text[j]
        if c == '"':
            j = _string_end(text, j)
        elif c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return j
        elif c == "\n":
            return j - 1
        j += 1
    return n - 1


def _heredoc_end(text: str, start: int, marker: str) -> int:
    """Where the closing marker of a heredoc whose body starts at ``start`` begins."""
    while start < len(text):
        stop = text.find("\n", start)
        stop = len(text) if stop < 0 else stop
        if text[start:stop].strip() == marker:
            return stop - len(text[start:stop].lstrip())
        start = stop + 1
    return len(text)


def mask(text: str) -> str:
    """``text`` with comments, string contents and heredoc bodies blanked, same length.

    What is left has braces and quotes only where they are syntax, so they can be matched.
    A heredoc loses its line breaks too, which makes it one value on one line.
    """
    out = list(text)

    def blank(start: int, stop: int, breaks: bool = False) -> None:
        for k in range(start, min(stop, len(out))):
            if breaks or out[k] != "\n":
                out[k] = " "

    i, n = 0, len(text)
    while i < n:
        c = text[i]
        if c == "#" or text.startswith("//", i):
            stop = text.find("\n", i)
            stop = n if stop < 0 else stop
            blank(i, stop)
            i = stop
        elif text.startswith("/*", i):
            stop = text.find("*/", i + 2)
            stop = n if stop < 0 else stop + 2
            blank(i, stop)
            i = stop
        elif c == '"':
            stop = _string_end(text, i)
            blank(i + 1, stop)
            i = stop + 1
        elif c == "<" and (heredoc := _HEREDOC.match(text, i)):
            stop = _heredoc_end(text, heredoc.end(), heredoc.group(1))
            blank(i + 2, stop, breaks=True)  # the closing marker stays, as the end of the value
            i = stop + len(heredoc.group(1))
        else:
            i += 1
    return "".join(out)


class _Reader:
    """One file being read: the text, its mask, and where the lines start."""

    _IDENT = re.compile(r"[A-Za-z_][\w-]*")

    def __init__(self, text: str) -> None:
        self.text = text
        self.mask = mask(text)
        self.starts = [0] + [i + 1 for i, c in enumerate(text) if c == "\n"]

    def line(self, offset: int) -> int:
        return bisect.bisect_right(self.starts, offset)

    def word(self, i: int, end: int) -> tuple[str | None, int]:
        """An identifier or a quoted label at ``i``, and the offset after it."""
        if i < end and self.mask[i] == '"':
            close = self.mask.find('"', i + 1, end)
            if close > 0:
                return self.text[i + 1 : close], close + 1
            return None, i
        match = self._IDENT.match(self.mask, i, end)
        return (match.group(0), match.end()) if match else (None, i)

    def gap(self, i: int, end: int) -> int:
        while i < end and self.mask[i] in " \t":
            i += 1
        return i

    def eol(self, i: int, end: int) -> int:
        stop = self.mask.find("\n", i, end)
        return end if stop < 0 else stop + 1

    def value_end(self, i: int, end: int) -> int:
        """Where the value starting at ``i`` stops: the end of its line, brackets balanced."""
        depth = 0
        while i < end:
            c = self.mask[i]
            if c in "([{":
                depth += 1
            elif c in ")]}":
                if depth == 0:
                    break
                depth -= 1
            elif c in "\n," and depth == 0:
                break
            i += 1
        return i

    def close(self, i: int, end: int) -> int:
        """The ``}`` matching the ``{`` at ``i``, or ``end`` if the file stops first."""
        depth = 0
        for k in range(i, end):
            c = self.mask[k]
            if c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    return k
        return end

    def attr(self, start: int, end: int) -> tuple[Attr, int]:
        start = self.gap(start, end)
        stop = self.value_end(start, end)
        last = stop  # a trailing comment is blank in the mask: leave it out of the value
        while last > start and self.mask[last - 1] in " \t\r\n":
            last -= 1
        attr = Attr(self.text[start:last], self.line(start))
        if start < stop and self.mask[start] == "{":
            inner = self.close(start, stop)
            attr.items = self.body(start + 1, inner, in_map=True).attrs
        return attr, stop

    def body(self, i: int, end: int, in_map: bool = False) -> Block:
        """Everything between two offsets as one block of attributes and nested blocks."""
        out = Block("")
        while i < end:
            if self.mask[i] in " \t\r\n,":
                i += 1
                continue
            key, after = self.word(i, end)
            if key is None:
                i = self.eol(i, end)
                continue
            k = self.gap(after, end)
            sign = self.mask[k : k + 2]
            if (sign[:1] == "=" and sign != "==") or (in_map and sign[:1] == ":"):
                out.attrs[key], i = self.attr(k + 1, end)
                continue
            labels: list[str] = []
            while True:
                label, after = self.word(k, end)
                if label is None:
                    break
                labels.append(label)
                k = self.gap(after, end)
            if k < end and self.mask[k] == "{":
                stop = self.close(k, end)
                inner = self.body(k + 1, stop)
                out.blocks.append(Block(key, labels, self.line(i), inner.attrs, inner.blocks))
                i = stop + 1
            else:
                i = self.eol(k, end)
        return out


#: How many labels a block type has. JSON syntax nests them as keys, with nothing to tell them apart.
_JSON_LABELS = {"resource": 2, "data": 2, "module": 1, "variable": 1, "output": 1,
                "provider": 1, "backend": 1}  # fmt: skip


def _json_attr(value: object) -> Attr:
    if isinstance(value, dict):
        return Attr("{...}", 1, {str(k): _json_attr(v) for k, v in value.items()})
    return Attr(json.dumps(value), 1)


def _json_blocks(kind: str, labels: list[str], value: object) -> list[Block]:
    if isinstance(value, list):
        return [b for item in value for b in _json_blocks(kind, labels, item)]
    if not isinstance(value, dict):
        return []
    if len(labels) < _JSON_LABELS.get(kind, 0):
        return [b for k, v in value.items() for b in _json_blocks(kind, [*labels, str(k)], v)]
    block = Block(kind, labels)
    for key, inner in value.items():
        # A JSON object may be a nested block or a map value. Keep it as both.
        block.attrs[str(key)] = _json_attr(inner)
        block.blocks += _json_blocks(str(key), [], inner)
    return [block]


def parse(text: str, as_json: bool = False) -> Block:
    """A file as one unnamed block holding its top-level attributes and blocks."""
    if as_json:
        try:
            return (_json_blocks("", [], json.loads(text)) or [Block("")])[0]
        except (ValueError, RecursionError):
            return Block("")
    reader = _Reader(text)
    return reader.body(0, len(text))


def folder_of(path: str) -> str:
    return path.rpartition("/")[0]


def join(folder: str, relative: str) -> str:
    """``relative`` seen from ``folder``. ``""`` is the source root."""
    parts: list[str] = []
    for part in f"{folder}/{relative}".replace("\\", "/").split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            if parts:
                parts.pop()
            continue
        parts.append(part)
    return "/".join(parts)
