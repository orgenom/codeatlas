"""Nx: projects, what kind each is, and what its files say it needs.

Read: every ``project.json``, and ``package.json`` files with an ``nx`` field.
Not read: targets that Nx plugins infer from tool configs at run time, and the links
Nx works out from imports. Those are not written in any file.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from typing import Any

from ...survey import Dependency, EntryPoint, Findings, SourceFiles, Unit
from ..shared.jsonc import read_jsonc

KINDS = {"application": "nx-application", "library": "nx-library"}
#: How many target names the entry candidate spells out.
NAMED = 8


@dataclass
class Project:
    name: str
    folder: str
    manifest: str
    config: dict[str, Any]

    @property
    def targets(self) -> dict[str, Any]:
        targets = self.config.get("targets")
        return targets if isinstance(targets, dict) else {}


def _strings(value: Any) -> list[str]:
    return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []


def projects(files: SourceFiles) -> list[Project]:
    """``project.json`` files, then ``package.json`` files that carry an ``nx`` field."""
    out: dict[str, Project] = {}
    for manifest in files.named("project.json"):
        config = read_jsonc(files.text(manifest))
        if config is None:
            continue
        folder = manifest.rpartition("/")[0]
        name = config.get("name")
        fallback = folder.rsplit("/", 1)[-1] or files.root.name
        out[folder] = Project(name if isinstance(name, str) else fallback, folder, manifest, config)
    for manifest in files.named("package.json"):
        folder = manifest.rpartition("/")[0]
        data = read_jsonc(files.text(manifest)) or {}
        config = data.get("nx")
        if folder in out or not isinstance(config, dict):
            continue
        name = config.get("name") or data.get("name")
        fallback = folder.rsplit("/", 1)[-1] or files.root.name
        out[folder] = Project(name if isinstance(name, str) else fallback, folder, manifest, config)
    return [out[folder] for folder in sorted(out)]


def plugins_of(project: Project) -> list[str]:
    """The tools a project's executors come from: ``@nx/next:build`` gives ``next``."""
    found: set[str] = set()
    for target in project.targets.values():
        executor = target.get("executor") if isinstance(target, dict) else None
        if isinstance(executor, str) and ":" in executor:
            plugin = executor.partition(":")[0].rsplit("/", 1)[-1]
            if plugin != "nx":
                found.add(plugin)
    return sorted(found)


def _unit(project: Project) -> Unit | None:
    """A unit per project. A bare ``nx`` field in package.json that says nothing is skipped."""
    config = project.config
    detail: dict[str, Any] = {}
    if _strings(config.get("tags")):
        detail["tags"] = _strings(config.get("tags"))
    if isinstance(config.get("sourceRoot"), str):
        detail["source_root"] = config["sourceRoot"]
    if project.targets:
        detail["targets"] = list(project.targets)
    kind = KINDS.get(str(config.get("projectType")), "nx-project")
    if kind == "nx-project" and not detail and project.manifest.endswith("package.json"):
        return None
    tech = ["nx", *plugins_of(project)]
    return Unit(
        kind, project.name, project.folder or ".", project.manifest, tech, detail, refines=True
    )


def _line_of(lines: list[str], key: str) -> int | None:
    return next((i for i, text in enumerate(lines, 1) if f'"{key}"' in text), None)


def _needs(project: Project, names: set[str]) -> list[tuple[str, str]]:
    """``(other project, kind)``: ``implicitDependencies``, and targets that wait on a named project.

    ``!name`` removes a link Nx inferred, so it is not one. ``^build`` and the old
    ``"projects": "dependencies"`` name no project.
    """
    out = [
        (name, "implicit")
        for name in _strings(project.config.get("implicitDependencies"))
        if not name.startswith("!")
    ]
    for target in project.targets.values():
        waits = target.get("dependsOn") if isinstance(target, dict) else None
        for row in waits if isinstance(waits, list) else []:
            listed = row.get("projects") if isinstance(row, dict) else None
            for name in [listed] if isinstance(listed, str) else _strings(listed):
                if name in names and name != project.name:
                    out.append((name, "task"))
    return list(dict.fromkeys(out))


def _pipeline(files: SourceFiles, found: list[Project]) -> EntryPoint | None:
    """One candidate for all targets of the workspace, at the nearest-to-root ``nx.json``."""
    roots = sorted(files.named("nx.json"), key=lambda p: (p.count("/"), p))
    if not roots:
        return None
    counts = Counter(target for project in found for target in project.targets)
    defaults = (read_jsonc(files.text(roots[0])) or {}).get("targetDefaults")
    if counts:
        named = [f"{name} x{n}" for name, n in counts.most_common(NAMED)]
        name = ", ".join(named) + (", ..." if len(counts) > NAMED else "")
    elif isinstance(defaults, dict) and defaults:
        name = "targetDefaults: " + ", ".join(list(defaults)[:NAMED])
    else:
        return None
    return EntryPoint(
        "task-pipeline", name, roots[0], 1,
        "Someone or CI runs `nx run <project>:<target>`, `nx run-many` or `nx affected`.",
        count=sum(counts.values()) or 1, trigger_kind="pipeline",
    )  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    everything = projects(files)
    names = {project.name for project in everything}
    for project in everything:
        unit = _unit(project)
        if unit:
            found.units.append(unit)
        lines = files.lines(project.manifest)
        for other, kind in _needs(project, names):
            found.dependencies.append(
                Dependency(project.name, other, kind, project.manifest, _line_of(lines, other))
            )
    entry = _pipeline(files, everything)
    if entry:
        found.entry_points.append(entry)
    return found
