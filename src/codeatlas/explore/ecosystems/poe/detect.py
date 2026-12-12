"""Poe the Poet: one entry surface per ``pyproject.toml`` with ``[tool.poe.tasks]``.

A task is a string (a command), a list (a sequence) or a table with one of ``cmd``,
``script``, ``shell``, ``sequence``, ``ref``, ``expr``, ``switch``. ``deps`` and the task
names inside a sequence are what one task needs from another.
"""

from __future__ import annotations

import re
import tomllib
from typing import Any

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, SourceFiles
from .. import resolver
from ..shared.script_paths import find_script

#: How many task names an entry candidate spells out.
NAMED = 8


def poe_tasks(text: str | None) -> dict[str, Any]:
    """The ``[tool.poe.tasks]`` table, or nothing when the file has none or does not parse."""
    try:
        data = tomllib.loads(text or "")
    except tomllib.TOMLDecodeError:
        return {}
    tasks = data.get("tool", {}).get("poe", {}).get("tasks", {})
    return tasks if isinstance(tasks, dict) else {}


def needs(spec: Any, names: set[str]) -> list[str]:
    """Other tasks this one names: ``deps``, ``ref``, and task names in a sequence."""
    out: list[str] = []
    if isinstance(spec, list):
        for step in spec:
            out += (
                [step]
                if isinstance(step, str) and step in names
                else needs(step, names)
                if isinstance(step, dict)
                else []
            )
    elif isinstance(spec, dict):
        for dep in spec.get("deps", []) if isinstance(spec.get("deps"), list) else []:
            if isinstance(dep, str) and dep.split()[0] in names:
                out.append(dep.split()[0])
        if isinstance(spec.get("ref"), str) and spec["ref"].split()[0] in names:
            out.append(spec["ref"].split()[0])
        if isinstance(spec.get("sequence"), list):
            out += needs(spec["sequence"], names)
    return list(dict.fromkeys(out))


def _line_of(lines: list[str], name: str) -> int | None:
    key = re.escape(name)
    pattern = re.compile(rf"""^\s*(?:["']?{key}["']?\s*=|\[tool\.poe\.tasks\.["']?{key}["']?\])""")
    return next((n for n, line in enumerate(lines, start=1) if pattern.match(line)), None)


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.named("pyproject.toml"):
        tasks = poe_tasks(files.text(path))
        if not tasks:
            continue
        lines = files.lines(path)
        names = set(tasks)
        public = [n for n in tasks if not n.startswith("_")]
        for name, spec in tasks.items():
            for needed in needs(spec, names):
                found.dependencies.append(
                    Dependency(f"{path}:{name}", needed, "task", path, _line_of(lines, name))
                )
        top = next(
            (n for n, line in enumerate(lines, start=1) if line.startswith("[tool.poe.tasks")), 1
        )
        listed = ", ".join(public[:NAMED]) + (
            f", +{len(public) - NAMED} more" if len(public) > NAMED else ""
        )
        if public:
            found.entry_points.append(
                EntryPoint("task-pipeline", listed, path, top, "Someone or CI runs `poe <task>`.",
                           count=len(public), trigger_kind="person")
            )  # fmt: skip
    return found


def _has_poe(index: RefIndex, origin: str) -> bool:
    cache = index.cache.setdefault("poe", {})
    if origin not in cache:
        cache[origin] = bool(poe_tasks(index.files.text(origin)))
    return cache[origin]


@resolver("poe-module")
def resolve_module(index: RefIndex, origin: str, target: str) -> str | None:
    """``pkg.mod`` as a file beside the manifest, or under its ``src`` folder."""
    if not _has_poe(index, origin):
        return None
    folder = origin.rpartition("/")[0]
    rel = target.replace(".", "/")
    for base in (folder, f"{folder}/src" if folder else "src"):
        for tail in (f"{rel}.py", f"{rel}/__init__.py"):
            path = f"{base}/{tail}" if base else tail
            if index.exists(path):
                return path
    return None


@resolver("poe-script")
def resolve_script(index: RefIndex, origin: str, target: str) -> str | None:
    """A script file a task runs. Only for a pyproject.toml that has poe tasks."""
    return find_script(index.exists, origin, target) if _has_poe(index, origin) else None
