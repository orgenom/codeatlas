"""Experiment configuration: the resolvers behind the reference rows of ``pack.toml``.

Hydra composes a config from the ``defaults`` list of a primary config: each item picks one
option file from a config group (a folder). ``_target_`` names the class a config builds.
"""

from __future__ import annotations

import re

from ...refs import RefIndex
from .. import resolver
from ..shared.contract_files import ITEM, yaml_items
from ..shared.ml_python_paths import ancestors, module_file

_KEYWORD = re.compile(r"^(?:(?:override|optional)\s+)+")
_EXTENSIONS = (".yaml", ".yml")


def _option(group: str, option: str | None) -> str | None:
    """One defaults item as ``group/option`` (or ``name``), without keywords and ``@package``."""
    group = _KEYWORD.sub("", group.strip()).split("@", 1)[0].strip()
    if option is None:
        return group or None
    if not group or option in ("null", "~", "_self_") or "$" in option:
        return None
    return f"{group}/{option}"


def _defaults(index: RefIndex, origin: str) -> set[str]:
    """The items of the top-level ``defaults`` list of one config file."""
    cache: dict[str, set[str]] = index.cache.setdefault("ml_config", {})
    if origin not in cache:
        out: set[str] = set()
        for item in yaml_items(index.files.lines(origin)):
            if item.path[:2] != ("defaults", ITEM) or item.value is None:
                continue
            if len(item.path) == 2:
                found = _option(item.value, None)
            elif len(item.path) == 3:
                found = _option(item.path[2], item.value)
            else:
                continue
            if found:
                out.add(found)
        cache[origin] = out
    return cache[origin]


def _config(index: RefIndex, stem: str) -> str | None:
    for extension in ("", *_EXTENSIONS):
        if index.exists(stem + extension) and (stem + extension).endswith(_EXTENSIONS):
            return stem + extension
    return None


@resolver("hydra-default")
def hydra_default(index: RefIndex, origin: str, target: str) -> str | None:
    """A defaults item as its option file.

    A relative group is looked up beside the citing config first. An absolute one (``/model``)
    starts at the config root, which no file names: the nearest folder above that holds the
    option is taken.
    """
    group, _, option = target.partition(":")
    wanted = _option(group, option or None)
    if not wanted or wanted not in _defaults(index, origin):
        return None
    for base in ancestors(origin):
        found = _config(index, index.join(base, wanted))
        if found and found != origin:
            return found
    return None


@resolver("hydra-main")
def hydra_main(index: RefIndex, origin: str, target: str) -> str | None:
    """``@hydra.main(config_path=..., config_name=...)``: the path is relative to the script."""
    first, _, second = target.partition(":")
    folder = origin.rpartition("/")[0]
    for path, name in ((first, second), (second, first)):
        found = _config(index, index.join(folder, f"{path}/{name}"))
        if found:
            return found
    return None


@resolver("ml-config-file")
def config_file(index: RefIndex, origin: str, target: str) -> str | None:
    """A config path in a string: seen from the script's folder, else from the source root."""
    for base in (origin.rpartition("/")[0], ""):
        path = index.join(base, target)
        if index.exists(path):
            return path
    return None


@resolver("hydra-target")
def hydra_target(index: RefIndex, origin: str, target: str) -> str | None:
    """``_target_: pkg.module.Class``: the module file, when it is part of this source."""
    return module_file(index, origin, target)
