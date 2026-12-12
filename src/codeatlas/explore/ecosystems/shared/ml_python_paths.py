"""A dotted Python module name as a file, for callers that are not themselves in a package.

A notebook, a YAML ``_target_`` and a ``python -m`` in a pipeline file all name modules the way
the working directory sees them. The python pack names a module by its package chain, so a
folder without ``__init__.py`` has no name there. ``module_file`` asks the python pack first
and then tries the name as a path under each base folder. Used by the notebooks, ml_config and
dvc packs.
"""

from __future__ import annotations

from ...refs import RefIndex
from .python_imports import resolve_import


def ancestors(origin: str) -> list[str]:
    """The folder of ``origin``, then each folder above it, ending with the source root (``""``)."""
    parts = origin.split("/")[:-1]
    return ["/".join(parts[:n]) for n in range(len(parts), -1, -1)]


def by_path(index: RefIndex, bases: list[str], module: str) -> str | None:
    """The longest prefix of ``module`` that is a file under one of ``bases`` (nearest first)."""
    parts = module.split(".")
    for n in range(len(parts), 0, -1):
        stem = "/".join(parts[:n])
        for base in bases:
            for candidate in (f"{stem}.py", f"{stem}/__init__.py"):
                path = f"{base}/{candidate}" if base else candidate
                if index.exists(path):
                    return path
    return None


def module_file(index: RefIndex, origin: str, module: str) -> str | None:
    """``pkg.mod`` or ``pkg.mod.Name`` as a file of this source, seen from ``origin`` or above."""
    found = resolve_import(index, origin, module)
    if isinstance(found, list):  # a registered resolver is typed as returning either shape
        found = found[0] if found else None
    return found or by_path(index, ancestors(origin), module)
