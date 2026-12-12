"""Node: packages from ``package.json``, their scripts, and site pages."""

from __future__ import annotations

import json

from ...survey import Dependency, EntryPoint, Findings, SourceFiles, Unit
from .. import resolver
from ..shared.js_paths import resolve_relative

FRAMEWORKS = ("astro", "next", "react", "vue", "svelte", "express", "fastify", "vite", "three")


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for manifest in files.named("package.json"):
        folder = manifest.rpartition("/")[0] or "."
        try:
            data = json.loads(files.text(manifest) or "")
        except json.JSONDecodeError:
            continue
        if not isinstance(data, dict):
            continue
        name = data.get("name") or folder
        deps = {**data.get("dependencies", {}), **data.get("devDependencies", {})}
        typescript = ["typescript"] if "typescript" in deps else ["javascript"]
        tech = typescript + [f for f in FRAMEWORKS if f in deps]
        found.units.append(Unit("node-package", name, folder, manifest, tech))
        lines = files.lines(manifest)

        def line_of(key: str, lines: list[str] = lines) -> int | None:
            return next((i for i, text in enumerate(lines, 1) if f'"{key}"' in text), None)

        for dep in data.get("dependencies", {}):
            found.dependencies.append(Dependency(name, dep, "package", manifest, line_of(dep)))
        scripts = data.get("scripts")
        if isinstance(scripts, dict) and scripts:
            found.entry_points.append(_scripts(manifest, scripts, line_of("scripts")))
        pages = [
            f for f in files.files
            if f.startswith(f"{folder}/src/pages/".removeprefix("./")) and not f.endswith(".md")
        ]  # fmt: skip
        if pages:
            found.entry_points.append(
                EntryPoint("pages", f"{len(pages)} pages", sorted(pages)[0].rpartition("/")[0], None,
                           "A visitor opens a page.", count=len(pages))
            )  # fmt: skip
    return found


def _scripts(manifest: str, scripts: dict[str, object], line: int | None) -> EntryPoint:
    """One candidate per package.json: its scripts are one surface, like a Makefile's targets."""
    names = list(scripts)
    shown = ", ".join(names[:6]) + (f" (+{len(names) - 6})" if len(names) > 6 else "")
    first = names[0]
    example = f"`{first}`: {str(scripts[first])[:80]}"
    return EntryPoint("script", shown, manifest, line,
                      f"Someone runs `npm run <script>`, e.g. {example}", count=len(names))  # fmt: skip


resolver("node-relative")(resolve_relative)
