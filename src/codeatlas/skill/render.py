"""Loading the core instructions and filling templates.

Templates use a very small subset of Mustache, so no dependency is needed:

- ``{{name}}`` is replaced by a value.
- ``{{#name}}...{{/name}}`` is kept only if the value is truthy.
- ``{{^name}}...{{/name}}`` is kept only if the value is falsy.

An unknown name is an error, so a typo in a template cannot ship.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

CORE_DIR = Path(__file__).parent / "core"
#: The file that is always loaded. The others are read when their phase starts.
ENTRY = "procedure.md"

_BLOCK = re.compile(r"\{\{([#^])([\w.]+)\}\}(.*?)\{\{/\2\}\}\n?", re.S)
_VALUE = re.compile(r"\{\{([\w.]+)\}\}")


class TemplateError(Exception):
    pass


def _lookup(values: dict[str, Any], name: str) -> Any:
    node: Any = values
    for part in name.split("."):
        if not isinstance(node, dict) or part not in node:
            raise TemplateError(
                f"Template uses '{{{{{name}}}}}', which the profile does not define."
            )
        node = node[part]
    return node


def render_template(text: str, values: dict[str, Any]) -> str:
    def block(match: re.Match[str]) -> str:
        sign, name, body = match.groups()
        truthy = bool(_lookup(values, name))
        return body if truthy == (sign == "#") else ""

    previous = None
    while previous != text:  # blocks may nest
        previous, text = text, _BLOCK.sub(block, text)
    text = _VALUE.sub(lambda m: str(_lookup(values, m.group(1))), text)
    return re.sub(r"\n{3,}", "\n\n", text)  # a dropped block leaves no gap behind


@dataclass(frozen=True)
class Document:
    """One instruction file: its name, its first heading and its text."""

    name: str
    title: str
    text: str


@dataclass(frozen=True)
class CoreInstructions:
    """The model-neutral instructions, still holding their placeholders."""

    entry: Document
    phases: tuple[Document, ...]

    def documents(self) -> tuple[Document, ...]:
        return (self.entry, *self.phases)


def _document(path: Path) -> Document:
    text = path.read_text(encoding="utf-8")
    heading = next((ln[2:].strip() for ln in text.splitlines() if ln.startswith("# ")), path.stem)
    return Document(path.name, heading, text)


def load_core(folder: Path = CORE_DIR) -> CoreInstructions:
    """Read the instruction files. Phases are ordered by file name."""
    files = sorted(p for p in folder.glob("*.md") if p.name != ENTRY)
    return CoreInstructions(_document(folder / ENTRY), tuple(_document(p) for p in files))


def vocabulary_values() -> dict[str, str]:
    """Tables of the loaded vocabulary, so the instructions cannot drift from it."""
    from ..explore.stylesheet import TAGS
    from ..vocab import load_registry

    registry = load_registry()

    def table(section: str, head: str) -> str:
        rows = [f"| {head} | Meaning |", "|---|---|"]
        for pack in registry.packs.values():
            prefix = "" if pack.name == "core" else f"{pack.name}:"
            rows += [f"| `{prefix}{n}` | {d.meaning} |" for n, d in getattr(pack, section).items()]
        return "\n".join(rows)

    tags = ["| Tag | Meaning |", "|---|---|"] + [f"| `{t}` | {m} |" for t, m in TAGS.items()]
    return {
        "entity_kinds": table("entity_kinds", "Kind"),
        "relationship_kinds": table("relationship_kinds", "Kind"),
        "group_kinds": table("group_kinds", "Kind"),
        "aspects": table("aspects", "Aspect"),
        "tags": "\n".join(tags),
    }
