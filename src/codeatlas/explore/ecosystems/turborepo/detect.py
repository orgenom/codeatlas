"""Turborepo: what ``turbo.json`` says runs, in what order, and with which environment.

Reads ``tasks`` (Turborepo 2) and ``pipeline`` (Turborepo 1). A task is the name of a
``package.json`` script that ``turbo run`` starts in every workspace member that has it.
"""

from __future__ import annotations

from typing import Any

from ...survey import Dependency, EntryPoint, Findings, Literal, SourceFiles
from ..shared.jsonc import read_jsonc

#: How many task names an entry candidate spells out.
NAMED = 8


def tasks_of(data: dict[str, Any]) -> dict[str, dict[str, Any]]:
    table = data.get("tasks", data.get("pipeline"))
    table = table if isinstance(table, dict) else {}
    return {name: (spec if isinstance(spec, dict) else {}) for name, spec in table.items()}


def _strings(value: Any) -> list[str]:
    return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []


def env_names(data: dict[str, Any]) -> list[str]:
    """Every environment name the file declares. ``!NAME`` (an exclusion) is left out.

    Turborepo 1 also wrote them as ``$NAME`` inside ``dependsOn``.
    """
    names = _strings(data.get("globalEnv")) + _strings(data.get("globalPassThroughEnv"))
    for spec in tasks_of(data).values():
        names += _strings(spec.get("env")) + _strings(spec.get("passThroughEnv"))
        names += [d[1:] for d in _strings(spec.get("dependsOn")) if d.startswith("$")]
    return list(dict.fromkeys(n for n in names if n and not n.startswith("!")))


def package_links(data: dict[str, Any]) -> list[tuple[str, str, str]]:
    """``(package, other package, written)`` where ``web#build`` waits on ``api#codegen``.

    The only place a turbo.json names two packages. ``^build`` (the packages this one
    depends on) and ``build`` (the same package) add no link the manifests lack.
    """
    out: list[tuple[str, str, str]] = []
    seen: set[tuple[str, str]] = set()
    for name, spec in tasks_of(data).items():
        package, mark, _ = name.partition("#")
        for needed in _strings(spec.get("dependsOn")):
            other, other_mark, _ = needed.partition("#")
            pair = (package, other)
            if mark and other_mark and "//" not in pair and package != other and pair not in seen:
                seen.add(pair)
                out.append((package, other, needed))
    return out


def _line_of(lines: list[str], key: str) -> int | None:
    return next((i for i, text in enumerate(lines, 1) if f'"{key}"' in text), None)


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.named("turbo.json", "turbo.jsonc"):
        data = read_jsonc(files.text(path))
        if data is None:
            continue
        lines = files.lines(path)
        tasks = tasks_of(data)
        if tasks:
            names = list(tasks)
            listed = ", ".join(names[:NAMED]) + (", ..." if len(names) > NAMED else "")
            line = _line_of(lines, "tasks") or _line_of(lines, "pipeline")
            found.entry_points.append(
                EntryPoint("task-pipeline", listed, path, line,
                           "Someone or CI runs `turbo run <task>`: the package script of that name runs "
                           "in each workspace member that has it, dependencies first where `dependsOn` says `^`.",
                           count=len(names), trigger_kind="pipeline")
            )  # fmt: skip
        for package, other, written in package_links(data):
            found.dependencies.append(
                Dependency(package, other, "task", path, _line_of(lines, written))
            )
        for name in env_names(data):
            found.literals.append(Literal("env", name, path, _line_of(lines, name)))
    return found
