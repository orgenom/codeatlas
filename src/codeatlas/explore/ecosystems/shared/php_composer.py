"""Composer manifests and the PSR-4 map: what the php pack and the PHP framework packs share.

A class name becomes a file through ``autoload.psr-4`` in ``composer.json``: the longest
namespace prefix names a folder, the rest of the name is the path.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

from ...refs import RefIndex
from ...survey import SourceFiles


@dataclass
class Composer:
    """One ``composer.json``, with the parts of it the survey uses."""

    manifest: str
    folder: str
    data: dict[str, Any]
    name: str
    #: ``(namespace prefix, folder from the source root)``, from autoload and autoload-dev.
    psr4: list[tuple[str, str]] = field(default_factory=list)

    @property
    def require(self) -> dict[str, Any]:
        value = self.data.get("require")
        return value if isinstance(value, dict) else {}


def join(folder: str, relative: str) -> str:
    """``relative`` seen from ``folder``. The source root is the empty string."""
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


def _psr4(data: dict[str, Any], folder: str) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for section in ("autoload", "autoload-dev"):
        table = data.get(section)
        mapping = table.get("psr-4") if isinstance(table, dict) else None
        if not isinstance(mapping, dict):
            continue
        for prefix, folders in mapping.items():
            for target in folders if isinstance(folders, list) else [folders]:
                if isinstance(target, str):
                    out.append((prefix.lstrip("\\"), join("" if folder == "." else folder, target)))
    return out


def composers(files: SourceFiles) -> list[Composer]:
    """Every readable ``composer.json`` of the source."""
    out: list[Composer] = []
    for manifest in files.named("composer.json"):
        try:
            data = json.loads(files.text(manifest) or "")
        except json.JSONDecodeError:
            continue
        if not isinstance(data, dict):
            continue
        folder = manifest.rpartition("/")[0] or "."
        fallback = folder.rsplit("/", 1)[-1] if folder != "." else files.root.name
        name = data.get("name") if isinstance(data.get("name"), str) else None
        out.append(Composer(manifest, folder, data, name or fallback, _psr4(data, folder)))
    return out


def requiring(files: SourceFiles, package: str) -> list[Composer]:
    """The Composer packages that list ``package`` under ``require``. For framework packs."""
    return [c for c in composers(files) if package in c.require]


def line_of(lines: list[str], key: str) -> int | None:
    return next((i for i, text in enumerate(lines, 1) if f'"{key}"' in text), None)


def _map(index: RefIndex) -> list[tuple[str, str]]:
    """Every PSR-4 prefix of the source, longest first."""
    if "php-psr4" not in index.cache:
        pairs = [pair for composer in composers(index.files) for pair in composer.psr4]
        index.cache["php-psr4"] = sorted(set(pairs), key=lambda p: -len(p[0]))
    return index.cache["php-psr4"]


def class_file(index: RefIndex, name: str) -> str | None:
    """The file PSR-4 says holds the class ``Vendor\\Pkg\\Name``, if it is in this source."""
    name = name.lstrip("\\")
    for prefix, folder in _map(index):
        if name.startswith(prefix) and len(name) > len(prefix):
            path = join(folder, name[len(prefix) :].replace("\\", "/") + ".php")
            if index.exists(path):
                return path
    return None


def unit_root(index: RefIndex, origin: str) -> str:
    """The nearest folder above ``origin`` that holds a composer.json. ``""`` is the source root."""
    folder = origin.rpartition("/")[0]
    while folder and not index.exists(f"{folder}/composer.json"):
        folder = folder.rpartition("/")[0]
    return folder
