"""mise: the tools a ``mise.toml`` pins, and its tasks.

``[tools]`` rows become ``mise-tool`` literals with the version beside them. ``[tasks.x]``
tables become one entry candidate per file. ``[env]`` sets variables, it reads none, so it
is left out. File tasks (scripts under ``mise-tasks/`` or ``.mise/tasks/``) are left out too.
"""

from __future__ import annotations

import re
import tomllib
from typing import Any

from ...survey import Dependency, EntryPoint, Findings, Literal, SourceFiles
from ..shared import script_paths  # noqa: F401  (registers the `script-path` resolver)

#: How many task names an entry candidate spells out.
NAMED = 8


def _version(spec: Any) -> str:
    if isinstance(spec, dict):
        spec = spec.get("version", "")
    if isinstance(spec, list):
        spec = ", ".join(str(v) for v in spec)
    return str(spec)


def _line_of(lines: list[str], pattern: str) -> int | None:
    rx = re.compile(pattern)
    return next((n for n, line in enumerate(lines, start=1) if rx.match(line)), None)


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.named("mise.toml", ".mise.toml"):
        try:
            data = tomllib.loads(files.text(path) or "")
        except tomllib.TOMLDecodeError:
            continue
        lines = files.lines(path)
        tools = data.get("tools", {})
        for tool, spec in tools.items() if isinstance(tools, dict) else []:
            line = _line_of(lines, rf"""^\s*["']?{re.escape(tool)}["']?\s*=""")
            found.literals.append(
                Literal("mise-tool", tool, path, line, detail={"version": _version(spec)})
            )
        tasks = data.get("tasks", {})
        tasks = (
            {k: v for k, v in tasks.items() if isinstance(v, dict | str | list)}
            if isinstance(tasks, dict)
            else {}
        )
        if not tasks:
            continue
        for name, spec in tasks.items():
            depends = spec.get("depends", []) if isinstance(spec, dict) else []
            for needed in [depends] if isinstance(depends, str) else depends:
                if isinstance(needed, str):
                    found.dependencies.append(
                        Dependency(
                            f"{path}:{name}",
                            needed.split()[0],
                            "task",
                            path,
                            _line_of(lines, rf"^\[tasks\.[\"']?{re.escape(name)}[\"']?\]"),
                        )
                    )
        names = list(tasks)
        listed = ", ".join(names[:NAMED]) + (
            f", +{len(names) - NAMED} more" if len(names) > NAMED else ""
        )
        found.entry_points.append(
            EntryPoint("task-pipeline", listed, path, _line_of(lines, r"^\[tasks[.\]]") or 1,
                       "Someone or CI runs `mise run <task>`.", count=len(names), trigger_kind="person")
        )  # fmt: skip
    return found
