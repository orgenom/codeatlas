"""just: one entry surface per justfile, and which recipe waits on which.

Reads recipe headers only (``name params: deps``). Assumes just 1.19 or later for ``import``
and ``mod``; older justfiles have neither and read the same.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, SourceFiles
from .. import resolver
from ..shared.script_paths import join

NAMES = ("justfile", ".justfile")
#: How many recipe names an entry candidate spells out.
NAMED = 8

_RECIPE = re.compile(r"^@?([A-Za-z_][\w-]*)\b([^:]*?):(?!=)\s*(.*)$")
_DEP = re.compile(r"\(\s*([\w:-]+)[^)]*\)|([\w:-]+)")
_SETTINGS = {"set", "alias", "import", "mod", "export", "unexport"}


@dataclass
class Recipe:
    name: str
    line: int
    needs: list[str] = field(default_factory=list)
    private: bool = False


def is_justfile(path: str) -> bool:
    return path.rsplit("/", 1)[-1].lower() in NAMES


def read_recipes(lines: list[str]) -> list[Recipe]:
    """Recipes in file order. ``[private]`` and a leading ``_`` mark a helper."""
    out: list[Recipe] = []
    private = False
    for number, line in enumerate(lines, start=1):
        if line.startswith("["):
            private = private or "private" in line
            continue
        match = _RECIPE.match(line)
        if not match or match.group(1) in _SETTINGS:
            if line.strip() and not line[0].isspace() and not line.startswith("#"):
                private = False
            continue
        name, params, rest = match.groups()
        needs: list[str] = []
        if params.count('"') % 2 == 0 and params.count("'") % 2 == 0:  # no colon inside a default
            words = rest.split("#", 1)[0].replace("&&", " ")
            needs = [a or b for a, b in _DEP.findall(words)]
        out.append(
            Recipe(name, number, list(dict.fromkeys(needs)), private or name.startswith("_"))
        )
        private = False
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.files:
        if not (is_justfile(path) or path.lower().endswith(".just")):
            continue
        recipes = read_recipes(files.lines(path))
        for recipe in recipes:
            for needed in recipe.needs:
                found.dependencies.append(
                    Dependency(f"{path}:{recipe.name}", needed, "task", path, recipe.line)
                )
        public = [r.name for r in recipes if not r.private]
        if is_justfile(path) and public:
            listed = ", ".join(public[:NAMED]) + (
                f", +{len(public) - NAMED} more" if len(public) > NAMED else ""
            )
            hidden = len(recipes) - len(public)
            detail = f"default recipe: {recipes[0].name}" + (
                f"; {hidden} private" if hidden else ""
            )
            found.entry_points.append(
                EntryPoint("task-pipeline", listed, path, recipes[0].line,
                           f"Someone or CI runs `just <recipe>`; bare `just` runs `{recipes[0].name}`.",
                           count=len(public), trigger_kind="person", detail=detail)
            )  # fmt: skip
    return found


@resolver("just-import")
def resolve_import(index: RefIndex, origin: str, target: str) -> str | None:
    path = join(origin.rpartition("/")[0], target)
    return path if path and index.exists(path) else None


@resolver("just-mod")
def resolve_mod(index: RefIndex, origin: str, target: str) -> str | None:
    """``mod name``: ``name.just``, ``name/mod.just``, ``name/justfile``. With a path: that file or folder."""
    name, _, written = target.partition(":")
    folder = origin.rpartition("/")[0]
    base = join(folder, written or name)
    if base is None:
        return None
    tries = [base] if written else [f"{base}.just"]
    tries += [f"{base}/mod.just", f"{base}/justfile", f"{base}/.justfile"]
    return next((p for p in tries if index.exists(p)), None)
