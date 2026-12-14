"""Resolvers any pack can name from its ``pack.toml``, so a reference row needs no Python.

    [[references]]
    suffixes = [".ex", ".exs"]
    pattern = 'Code\\.require_file\\("([^"]+)"'
    resolve = "relative"

| Name | The captured text is |
|---|---|
| ``relative`` | a path from the citing file's folder (``../lib/a.ex``) |
| ``root`` | a path from the source root |
| ``relative-or-root`` | either: the file's folder is tried first |
| ``dotted`` | a dotted module name (``app.models.user``), from the source root or any folder above the citing file |

Each tries the path as written, then with the citing file's extension added, then as a folder
holding ``index`` or ``__init__`` with that extension. A target that is not a file of the
source gives nothing.
"""

from __future__ import annotations

from ...refs import RefIndex
from .. import resolver
from .paths import join, parent

GENERIC = ("relative", "root", "relative-or-root", "dotted")


def _extension(path: str) -> str:
    name = path.rpartition("/")[2]
    return "." + name.rpartition(".")[2] if "." in name.lstrip(".") else ""


def _first(index: RefIndex, origin: str, path: str) -> str | None:
    ext = _extension(origin)
    for candidate in (path, path + ext, f"{path}/index{ext}", f"{path}/__init__{ext}"):
        if candidate and index.exists(candidate):
            return candidate
    return None


def relative(index: RefIndex, origin: str, target: str) -> str | None:
    return _first(index, origin, join(parent(origin), target, root=""))


def root(index: RefIndex, origin: str, target: str) -> str | None:
    return _first(index, origin, join("", target.lstrip("/"), root=""))


def relative_or_root(index: RefIndex, origin: str, target: str) -> str | None:
    return relative(index, origin, target) or root(index, origin, target)


def dotted(index: RefIndex, origin: str, target: str) -> str | None:
    path = target.strip(".").replace(".", "/")
    folder = parent(origin)
    while True:
        found = _first(index, origin, join(folder, path, root=""))
        if found or not folder:
            return found
        folder = parent(folder)


for _name, _fn in zip(GENERIC, (relative, root, relative_or_root, dotted), strict=True):
    resolver(_name)(_fn)
