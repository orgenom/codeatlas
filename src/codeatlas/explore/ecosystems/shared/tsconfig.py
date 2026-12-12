"""tsconfig ``paths`` and ``baseUrl`` as an alias table, the way the compiler reads them.

A tsconfig is JSON with comments and trailing commas, and it may ``extends`` another.
Both are handled here, so the answer is the one the compiler would give. The ``tsconfig``
pack owns the reference row that uses this. Other packs call :func:`alias_target` only to
ask whether that row already answers for a line, never to count the line again.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ...refs import RefIndex
from .js_paths import resolve_relative
from .jsonc import read_jsonc

_CONFIG = re.compile(r"(?:tsconfig(?:\.[\w.-]+)?|jsconfig)\.json", re.IGNORECASE)


def is_config(path: str) -> bool:
    return bool(_CONFIG.fullmatch(path.rsplit("/", 1)[-1]))


@dataclass
class Aliases:
    """What one config, with everything it extends, says about module names."""

    #: ``(pattern, targets)``. Targets are paths from the source root, ``*`` kept.
    paths: list[tuple[str, list[str]]] = field(default_factory=list)
    #: The folder bare names are looked up in, from the source root. None if not set.
    base: str | None = None


def _package_folders(index: RefIndex) -> dict[str, str]:
    """Package name to folder, for an ``extends`` that names a package of this repository."""
    if "tsconfig-packages" not in index.cache:
        table: dict[str, str] = {}
        for manifest in index.files.named("package.json"):
            data = read_jsonc(index.files.text(manifest))
            if data and isinstance(data.get("name"), str):
                table[data["name"]] = manifest.rpartition("/")[0]
        index.cache["tsconfig-packages"] = table
    return index.cache["tsconfig-packages"]


def _config_at(index: RefIndex, path: str) -> str | None:
    """A written config path as a file: as is, with ``.json``, or the folder's ``tsconfig.json``."""
    for candidate in (path, f"{path}.json", f"{path}/tsconfig.json"):
        if index.exists(candidate):
            return candidate
    return None


def extended(index: RefIndex, origin: str, written: str) -> str | None:
    """The file an ``extends`` value means: relative, or inside a package of this repository."""
    if written.startswith("."):
        return _config_at(index, index.join(origin.rpartition("/")[0], written))
    parts = written.split("/")
    size = 2 if written.startswith("@") else 1
    folder = _package_folders(index).get("/".join(parts[:size]))
    if folder is None:
        return None
    return _config_at(index, index.join(folder, "/".join(parts[size:]) or "tsconfig.json"))


def aliases_of(index: RefIndex, path: str, seen: frozenset[str] = frozenset()) -> Aliases:
    """``paths`` and ``baseUrl`` of a config after ``extends``. The nearest definition wins.

    ``paths`` are relative to ``baseUrl`` when there is one, else to the config that
    wrote them. ``baseUrl`` is relative to the config that wrote it.
    """
    data = read_jsonc(index.files.text(path))
    if data is None or path in seen:
        return Aliases()
    folder = path.rpartition("/")[0]
    out = Aliases()
    parents = data.get("extends")
    for written in [parents] if isinstance(parents, str) else parents or []:
        parent = extended(index, path, written) if isinstance(written, str) else None
        if parent:
            inherited = aliases_of(index, parent, seen | {path})
            base = inherited.base if inherited.base is not None else out.base
            out = Aliases(inherited.paths or out.paths, base)
    options = data.get("compilerOptions")
    options = options if isinstance(options, dict) else {}
    if isinstance(options.get("baseUrl"), str):
        out.base = index.join(folder, options["baseUrl"])
    if isinstance(options.get("paths"), dict):
        start = out.base if out.base is not None else folder
        out.paths = [
            (pattern, [index.join(start, t) for t in targets if isinstance(t, str)])
            for pattern, targets in options["paths"].items()
            if isinstance(targets, list)
        ]
    return out


def _governing(index: RefIndex, origin: str) -> Aliases:
    """The alias table for a file: the configs in the nearest folder above it that has any.

    ``tsconfig.json`` first, then its siblings (``tsconfig.app.json`` holds the aliases
    in projects where ``tsconfig.json`` is only a list of references).
    """
    cache: dict[str, Aliases] = index.cache.setdefault("tsconfig-aliases", {})
    by_folder: dict[str, list[str]] | None = index.cache.get("tsconfig-folders")
    if by_folder is None:
        by_folder = {}
        for path in sorted(index.all):
            if is_config(path):
                by_folder.setdefault(path.rpartition("/")[0], []).append(path)
        index.cache["tsconfig-folders"] = by_folder
    folder = origin.rpartition("/")[0]
    while folder not in by_folder and folder:
        folder = folder.rpartition("/")[0]
    if folder not in cache:
        merged = Aliases()
        ordered = sorted(
            by_folder.get(folder, []),
            key=lambda p: (p.rsplit("/", 1)[-1].lower() != "tsconfig.json", p),
        )
        for path in ordered:
            found = aliases_of(index, path)
            have = {pattern for pattern, _ in merged.paths}
            merged.paths += [(p, t) for p, t in found.paths if p not in have]
            merged.base = merged.base if merged.base is not None else found.base
        cache[folder] = merged
    return cache[folder]


def candidates(aliases: Aliases, name: str) -> list[str]:
    """Where a module name may be, by ``paths`` (exact, else the longest prefix), else ``baseUrl``."""
    best: tuple[int, str, list[str]] | None = None
    for pattern, targets in aliases.paths:
        before, star, after = pattern.partition("*")
        if not star and pattern == name:
            best = (len(name) + 1, "", targets)
            break
        fits = name.startswith(before) and name.endswith(after)
        if star and fits and len(name) >= len(before) + len(after):
            if best is None or len(before) > best[0]:
                best = (len(before), name[len(before) : len(name) - len(after)], targets)
    if best is not None:
        return [target.replace("*", best[1]) for target in best[2]]
    return [f"{aliases.base}/{name}".lstrip("/")] if aliases.base is not None else []


def alias_target(index: RefIndex, origin: str, target: str) -> str | None:
    """An aliased import to the file it loads, as the governing tsconfig says."""
    aliases = _governing(index, origin)
    if not aliases.paths and aliases.base is None:
        return None
    for path in candidates(aliases, target):
        hit = resolve_relative(index, "", path)
        if isinstance(hit, str):
            return hit
    return None


def project_config(index: RefIndex, origin: str, target: str) -> str | None:
    """``{"path": "../core"}`` in ``references``: a config file, or a folder holding one."""
    if not is_config(origin):
        return None
    return _config_at(index, index.join(origin.rpartition("/")[0], target))
