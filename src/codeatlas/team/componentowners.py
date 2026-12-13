"""Owner files that name people per part, read as one small team per part.

Some repositories keep, beside or instead of CODEOWNERS, a file that lists the
reviewers of each component: ``.github/component_owners.yml`` (the
component-owners GitHub Action), or a ``MAINTAINERS``/``OWNERS`` list in a
folder. The map shows responsibility, not people (rule 10), so these never
become one owner per person. Each part gets one team named after it, with the
people as its ``handles``: the map then answers "who looks after src/cart"
with "the cart reviewers", and the handles say how to reach them.

The scan prints these as a ready proposal. Nothing is applied until a person
copies it into ``team.toml``.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

#: Where the component-owners action looks, and the common spellings.
LOCATIONS = (
    ".github/component_owners.yml",
    ".github/component_owners.yaml",
    ".github/component-owners.yml",
    ".github/component-owners.yaml",
)
_SLUG = re.compile(r"[^a-z0-9]+")


@dataclass(frozen=True)
class Component:
    path: str
    handles: tuple[str, ...]

    @property
    def team_id(self) -> str:
        leaf = self.path.rstrip("/").rsplit("/", 1)[-1] or "root"
        return _SLUG.sub("-", leaf.lower()).strip("-") + "-reviewers"

    @property
    def team_name(self) -> str:
        return (self.path.rstrip("/").rsplit("/", 1)[-1] or "root") + " reviewers"


def find(root: Path) -> Path | None:
    for name in LOCATIONS:
        if (root / name).is_file():
            return root / name
    return None


def parse(text: str) -> list[Component]:
    """The ``components:`` mapping: a path, then the people under it.

    The file is plain enough to read without a YAML library: a top-level
    ``components:`` key, paths one level in, names as a list (``- name``) or
    inline (``[a, b]``). Anything else is skipped.
    """
    out: list[Component] = []
    inside = False
    path: str | None = None
    names: list[str] = []

    def close() -> None:
        if path is not None and names:
            out.append(Component(path, tuple(dict.fromkeys(names))))

    for raw in text.splitlines():
        line = raw.split(" #", 1)[0].rstrip()
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        indent = len(line) - len(line.lstrip())
        body = line.strip()
        if indent == 0:
            close()
            path, names = None, []
            inside = body.rstrip(":") == "components" and body.endswith(":")
            continue
        if not inside:
            continue
        if body.startswith("- "):
            names.append(_handle(body[2:]))
            continue
        key, sep, rest = body.partition(":")
        if not sep:
            continue
        close()
        path, names = key.strip().strip("\"'"), []
        rest = rest.strip()
        if rest.startswith("[") and rest.endswith("]"):
            names = [_handle(n) for n in rest[1:-1].split(",") if n.strip()]
    close()
    return out


def _handle(name: str) -> str:
    name = name.strip().strip("\"'")
    return name if name.startswith("@") else f"@{name}"


def read(root: Path) -> tuple[str, list[Component]] | None:
    file = find(root)
    if file is None:
        return None
    try:
        components = parse(file.read_text(encoding="utf-8", errors="replace"))
    except OSError:
        return None
    return file.relative_to(root).as_posix(), components


def proposal(file: str, components: list[Component]) -> str:
    """The components as ``[[team]]`` and ``[[owner]]`` tables for a proposed team file."""
    lines = [f"# From {file}: one team per component, the listed people as its handles."]
    seen: dict[str, int] = {}
    for c in components:
        n = seen[c.team_id] = seen.get(c.team_id, 0) + 1
        team = c.team_id if n == 1 else f"{c.team_id}-{n}"
        handles = ", ".join(f'"{h}"' for h in c.handles)
        pattern = (
            c.path
            if c.path.endswith(("/", "*")) or "." in c.path.rsplit("/", 1)[-1]
            else c.path + "/"
        )
        lines += [
            "",
            "[[team]]",
            f'id = "{team}"',
            f'name = "{c.team_name[:40]}"',
            f"handles = [{handles}]",
            "",
            "[[owner]]",
            f'path = "{pattern}"',
            f'team = "{team}"',
        ]
    return "\n".join(lines) + "\n"
