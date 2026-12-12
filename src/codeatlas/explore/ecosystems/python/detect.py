"""Python: packages from ``pyproject.toml``. Line patterns live in ``pack.toml``."""

from __future__ import annotations

import re
import tomllib

from ...survey import Dependency, EntryPoint, Findings, SourceFiles, Unit
from .. import resolver
from ..shared.python_imports import resolve_from, resolve_import

_NAME = re.compile(r"^[A-Za-z0-9_.-]+")


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for manifest in files.named("pyproject.toml"):
        folder = manifest.rpartition("/")[0] or "."
        try:
            data = tomllib.loads(files.text(manifest) or "")
        except tomllib.TOMLDecodeError:
            continue
        project = data.get("project", {})
        name = project.get("name") or folder
        found.units.append(
            Unit("python-project", name, folder, manifest, ["python"],
                 {"requires_python": project.get("requires-python")})
        )  # fmt: skip
        lines = files.lines(manifest)
        for dep in project.get("dependencies", []):
            match = _NAME.match(dep)
            if match:
                line = next((i for i, text in enumerate(lines, 1) if dep in text), None)
                found.dependencies.append(
                    Dependency(name, match.group(0), "package", manifest, line)
                )
        for script, target in project.get("scripts", {}).items():
            line = next((i for i, text in enumerate(lines, 1) if script in text), None)
            found.entry_points.append(
                EntryPoint("cli", script, manifest, line, f"Someone runs `{script}` ({target}).")
            )
    # A requirements file is the manifest of a project that has no pyproject.toml.
    for manifest in files.files:
        base = manifest.rsplit("/", 1)[-1].lower()
        if not (base.startswith("requirements") and base.endswith(".txt")):
            continue
        folder = manifest.rpartition("/")[0] or "."
        name = folder.rsplit("/", 1)[-1] if folder != "." else files.root.name
        if not any(u.path == folder for u in found.units):
            found.units.append(Unit("python-project", name, folder, manifest, ["python"]))
        for number, line in enumerate(files.lines(manifest), start=1):
            match = _NAME.match(line.strip())
            if match and not line.lstrip().startswith(("#", "-")):
                detail = "dev" if "dev" in base or "test" in base else None
                found.dependencies.append(
                    Dependency(name, match.group(0), "package", manifest, number, detail)
                )
    for path in files.named("__main__.py"):
        found.entry_points.append(EntryPoint("script", path, path, 1, "Run with python -m."))
    for path in files.named("alembic.ini"):
        found.entry_points.append(
            EntryPoint("migration", "alembic", path, 1, "Someone runs a database migration.")
        )
    return found


resolver("python-import")(resolve_import)
resolver("python-from")(resolve_from)
