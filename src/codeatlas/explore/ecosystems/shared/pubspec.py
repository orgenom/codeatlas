"""Reading ``pubspec.yaml`` (and ``melos.yaml``) by lines, for the dart and flutter packs.

YAML has no parser in the standard library. A pubspec is block-style YAML with short scalar
values, so indentation is enough: every key and list entry becomes an :class:`Item` with its
path from the top. Not understood: anchors and aliases, multi-line scalars, and flow style
beyond one inline ``{path: ../x}`` or ``[a, b]`` value, which is kept as text for the caller.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ...survey import SourceFiles

#: The path segment that stands for "one entry of a list".
ITEM = "-"
#: Pubspec sections that name other packages.
SECTIONS = ("dependencies", "dev_dependencies", "dependency_overrides")

_KEY = re.compile(r"""^(?P<dash>-\s+)?["']?(?P<key>[\w.$/@-]+)["']?\s*:(?:\s+(?P<value>.*))?$""")
_ENTRY = re.compile(r"^-\s+(.+)$")
_FLOW_PATH = re.compile(r"\bpath\s*:\s*['\"]?([^,}'\"]+)")
_FLOW_SDK = re.compile(r"\bsdk\s*:\s*['\"]?(\w+)")


@dataclass(frozen=True)
class Item:
    """One key or list entry: where it is, and its value when that is a scalar on the same line."""

    path: tuple[str, ...]
    value: str | None
    line: int


def scalar(text: str | None) -> str | None:
    """A value without its quotes or trailing comment. None for nothing or a text block."""
    text = (text or "").strip()
    if not text or text[0] in "|>&*#":
        return None
    if text[0] in "'\"" and text[0] in text[1:]:
        return text[1 : text.index(text[0], 1)]
    return text.split(" #", 1)[0].strip() or None


def flow_list(text: str | None) -> list[str]:
    """The entries of an inline ``[a, "b"]`` list. Empty for anything else."""
    text = (text or "").strip()
    if not (text.startswith("[") and text.endswith("]")):
        return []
    return [v for part in text[1:-1].split(",") if (v := scalar(part))]


def yaml_items(lines: list[str]) -> list[Item]:
    """Keys and list entries of block-style YAML, each with its path from the top."""
    out: list[Item] = []
    stack: list[tuple[int, str]] = []  # (indent, key) of every open parent
    for number, raw in enumerate(lines, start=1):
        text = raw.rstrip()
        body = text.lstrip()
        if not body or body.startswith("#") or body in ("---", "..."):
            continue
        depth = len(text) - len(body)
        key = _KEY.match(body)
        entry = None if key else _ENTRY.match(body)
        if entry or (key and key.group("dash")):
            while stack and (stack[-1][0] > depth or stack[-1] == (depth, ITEM)):
                stack.pop()
            stack.append((depth, ITEM))
            if entry:
                out.append(Item(tuple(k for _, k in stack), scalar(entry.group(1)), number))
        if not key:
            continue
        at = depth + len(key.group("dash") or "")
        while not key.group("dash") and stack and stack[-1][0] >= at:
            stack.pop()
        stack.append((at, key.group("key")))
        out.append(Item(tuple(k for _, k in stack), scalar(key.group("value")), number))
    return out


def folder_of(path: str) -> str:
    """The folder of a file, with ``.`` for the source root (as units write it)."""
    return path.rpartition("/")[0] or "."


def join_path(folder: str, relative: str) -> str:
    """``relative`` seen from ``folder``, with ``.`` and ``..`` worked out. ``.`` is the root."""
    parts: list[str] = []
    for part in f"{'' if folder == '.' else folder}/{relative}".replace("\\", "/").split("/"):
        if part == "..":
            if parts:
                parts.pop()
        elif part not in ("", "."):
            parts.append(part)
    return "/".join(parts) or "."


@dataclass
class Dep:
    """One line of a dependency section, as written."""

    name: str
    section: str
    line: int
    #: The folder a ``path:`` dependency points at, seen from the source root.
    path: str | None = None
    #: ``flutter`` for ``sdk: flutter``.
    sdk: str | None = None


@dataclass
class Pubspec:
    """One ``pubspec.yaml``."""

    manifest: str
    folder: str
    name: str
    items: list[Item]
    deps: list[Dep] = field(default_factory=list)

    def value(self, *path: str) -> str | None:
        return next((i.value for i in self.items if i.path == path), None)

    def has(self, *path: str) -> bool:
        return any(i.path[: len(path)] == path for i in self.items)

    def listed(self, *path: str) -> list[str]:
        """A block list (``- a``) or an inline one (``[a, b]``) under a key."""
        block = [i.value for i in self.items if i.path == (*path, ITEM) and i.value]
        return block or flow_list(self.value(*path))

    @property
    def sdks(self) -> list[str]:
        return sorted({d.sdk for d in self.deps if d.sdk})


def _deps(items: list[Item], folder: str) -> list[Dep]:
    out: dict[tuple[str, str], Dep] = {}
    for item in items:
        if len(item.path) < 2 or item.path[0] not in SECTIONS:
            continue
        section, name = item.path[0], item.path[1]
        dep = out.setdefault((section, name), Dep(name, section, item.line))
        written = item.value or ""
        if len(item.path) == 2 and written.startswith("{"):  # `core: {path: ../core}`
            if match := _FLOW_PATH.search(written):
                dep.path = join_path(folder, match.group(1).strip())
            if match := _FLOW_SDK.search(written):
                dep.sdk = match.group(1)
        elif len(item.path) == 3 and item.path[2] == "path" and item.value:
            dep.path = join_path(folder, item.value)
        elif len(item.path) == 3 and item.path[2] == "sdk" and item.value:
            dep.sdk = item.value
    return list(out.values())


def read_pubspec(files: SourceFiles, manifest: str) -> Pubspec:
    items = yaml_items(files.lines(manifest))
    folder = folder_of(manifest)
    fallback = files.root.name if folder == "." else folder.rsplit("/", 1)[-1]
    name = next((i.value for i in items if i.path == ("name",) and i.value), None) or fallback
    return Pubspec(manifest, folder, name, items, _deps(items, folder))


def pubspecs(files: SourceFiles) -> list[Pubspec]:
    """Every pubspec of the source."""
    return [read_pubspec(files, manifest) for manifest in files.named("pubspec.yaml")]
