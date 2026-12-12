"""tsconfig: ``paths`` and ``baseUrl`` as an alias table, ``references`` as project links.

A tsconfig is JSON with comments and trailing commas, and it may ``extends`` another.
Both are handled here, so the answer is the one the compiler would give.
"""

from __future__ import annotations

from typing import Any

from ...refs import RefIndex
from ...survey import Dependency, Findings, SourceFiles, Unit
from .. import resolver
from ..shared.jsonc import read_jsonc
from ..shared.tsconfig import alias_target, extended, is_config, project_config


@resolver("tsconfig-alias")
def resolve_alias(index: RefIndex, origin: str, target: str) -> str | None:
    """An aliased import to the file it loads, as the governing tsconfig says."""
    return alias_target(index, origin, target)


@resolver("tsconfig-extends")
def resolve_extends(index: RefIndex, origin: str, target: str) -> str | None:
    return extended(index, origin, target) if is_config(origin) else None


@resolver("tsconfig-project")
def resolve_project(index: RefIndex, origin: str, target: str) -> str | None:
    return project_config(index, origin, target)


def _unit_name(path: str) -> str:
    """The folder for a ``tsconfig.json``, the whole path for any other config."""
    folder, _, name = path.rpartition("/")
    return (folder or ".") if name.lower() == "tsconfig.json" else path


def detect(files: SourceFiles) -> Findings:
    """Configs that take part in project references. Each is built alone by ``tsc -b``.

    A lone ``tsconfig.json`` is not a unit of its own: it configures the package the
    node pack already reports.
    """
    found = Findings()
    index = RefIndex(files)
    configs = {p: read_jsonc(files.text(p)) for p in files.files if is_config(p)}
    links: list[tuple[str, str, int | None]] = []
    for path, data in configs.items():
        listed = data.get("references") if data else None
        lines = files.lines(path)
        for row in listed if isinstance(listed, list) else []:
            written = row.get("path") if isinstance(row, dict) else None
            target = resolve_project(index, path, written) if isinstance(written, str) else None
            if target and target in configs:
                line = next((i for i, t in enumerate(lines, 1) if f'"{written}"' in t), None)
                links.append((path, target, line))
    taking_part = {a for a, _, _ in links} | {b for _, b, _ in links}
    for path, data in configs.items():
        options = (data or {}).get("compilerOptions")
        options = options if isinstance(options, dict) else {}
        if path not in taking_part and options.get("composite") is not True:
            continue
        detail: dict[str, Any] = {}
        if options.get("composite") is True:
            detail["composite"] = True
        if isinstance(options.get("outDir"), str):
            detail["out_dir"] = options["outDir"]
        if (data or {}).get("files") == [] and any(a == path for a, _, _ in links):
            detail["solution"] = True  # builds nothing itself, only lists the projects
        folder = path.rpartition("/")[0] or "."
        found.units.append(
            Unit("ts-project", _unit_name(path), folder, path, ["typescript"], detail, refines=True)
        )
    for origin, target, line in links:
        found.dependencies.append(
            Dependency(_unit_name(origin), _unit_name(target), "project", origin, line)
        )
    return found
