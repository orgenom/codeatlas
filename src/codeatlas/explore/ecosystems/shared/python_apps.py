"""What the Python framework packs (fastapi, flask, celery, discordpy) share.

Importing this module registers the ``python-bound-name`` resolver.
"""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import SourceFiles
from .. import resolver
from .python_imports import resolve_from, resolve_import

_TESTS = re.compile(r"(?:^|/)(?:tests?|conftest\.py)(?:/|$)|(?:^|/)test_[^/]*$")
_FROM = re.compile(r"^[ \t]*from[ \t]+(\.*[\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n]+)", re.M)
_COMMENT = re.compile(r"#[^\n]*")


def is_test(path: str) -> bool:
    """A test module or anything in a ``tests`` folder: apps built there are not deployed."""
    return bool(_TESTS.search(path))


def unit_folder(files: SourceFiles, path: str) -> str:
    """The folder an app in ``path`` is a unit of: its nearest python project, else its own.

    The python pack makes a unit for a ``pyproject.toml`` and for a ``requirements*.txt``.
    An app object inside one is that same unit, so the framework packs report theirs at the
    project's folder with ``refines``, and the survey folds the two into one.
    """
    folders = _project_folders(files)
    parts = path.split("/")[:-1]
    for n in range(len(parts), -1, -1):
        if ("/".join(parts[:n]) or ".") in folders:
            return "/".join(parts[:n]) or "."
    return "/".join(parts) or "."


def _project_folders(files: SourceFiles) -> set[str]:
    out: set[str] = set()
    for manifest in files.files:
        folder, _, base = manifest.rpartition("/")
        base = base.lower()
        if base == "pyproject.toml" or (base.startswith("requirements") and base.endswith(".txt")):
            out.add(folder or ".")
    return out


def label(files: SourceFiles, folder: str) -> str:
    """A unit's name from its folder: the last folder, or the source's name at the root."""
    return folder.rsplit("/", 1)[-1] if folder != "." else files.root.name


def _bindings(index: RefIndex, origin: str) -> dict[str, tuple[str, str]]:
    """Local name to ``(module, imported name)`` for every ``from ... import`` of a file."""
    cache: dict[str, dict[str, tuple[str, str]]] = index.cache.setdefault("python-bindings", {})
    if origin not in cache:
        found: dict[str, tuple[str, str]] = {}
        for module, names in _FROM.findall(index.files.text(origin) or ""):
            for part in _COMMENT.sub("", names).strip("()").split(","):
                name, _, alias = part.strip().partition(" as ")
                if name.strip():
                    found[(alias or name).strip()] = (module, name.strip())
        cache[origin] = found
    return cache[origin]


@resolver("python-bound-name")
def resolve_bound_name(index: RefIndex, origin: str, target: str) -> str | list[str] | None:
    """``users.router`` or ``get_db`` used in a file: the module its import line names.

    A name the file defines itself, or builds at run time, resolves to nothing.
    """
    first = target.split(".", 1)[0]
    bound = _bindings(index, origin).get(first)
    if bound:
        return resolve_from(index, origin, f"{bound[0]}:{bound[1]}")
    text = index.files.text(origin) or ""
    aliased = re.search(rf"^\s*import\s+([\w.]+)\s+as\s+{re.escape(first)}\b", text, re.M)
    if aliased:
        return resolve_import(index, origin, aliased.group(1))
    if re.search(rf"^\s*import\s+[^#\n]*\b{re.escape(first)}\b", text, re.M):
        return resolve_import(index, origin, target)
    return None
