"""Mounts: a router, plugin or sub-app handed to ``use``, ``register`` or ``route``."""

from __future__ import annotations

import re

from ...refs import RefIndex
from .. import resolver
from ..shared.js_paths import resolve_relative
from ..shared.node_packages import code_using

#: Frameworks whose apps take a router, plugin or sub-app by `use`, `register` or `route`.
MOUNTING = ("express", "fastify", "hono")

_IMPORT = re.compile(
    r"""(?:\bimport\s+(?:type\s+)?(.+?)\s+from\s+|\b(?:const|let|var)\s+(.+?)\s*=\s*(?:await\s+import|require)\s*\(\s*)['"](\.{1,2}/[^'"]+)['"]"""
)
_NAME = re.compile(r"[A-Za-z_$][\w$]*")
_QUOTED = re.compile(r"""'[^']*'|"[^"]*"|`[^`]*`""")


def _bindings(index: RefIndex, origin: str) -> dict[str, str]:
    """Name to relative module, for the single-line imports and requires of one file."""
    key = f"node-bindings:{origin}"
    if key not in index.cache:
        table: dict[str, str] = {}
        for line in index.files.lines(origin):
            for match in _IMPORT.finditer(line):
                for name in _NAME.findall(match.group(1) or match.group(2)):
                    table[name] = match.group(3)
        index.cache[key] = table
    return index.cache[key]


@resolver("node-binding")
def resolve_binding(index: RefIndex, origin: str, target: str) -> list[str]:
    """Every name in ``target`` that the file imported from a relative path, as that file."""
    if "node-server-code" not in index.cache:
        index.cache["node-server-code"] = set(code_using(index.files, MOUNTING))
    if origin not in index.cache["node-server-code"]:
        return []  # `use` and `register` mean other things in a browser bundle
    table = _bindings(index, origin)
    paths: list[str] = []
    for name in _NAME.findall(_QUOTED.sub("", target)):
        module = table.get(name)
        path = resolve_relative(index, origin, module) if module else None
        if isinstance(path, str) and path not in paths:
            paths.append(path)
    return paths
