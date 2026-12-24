"""`codeatlas plugins`: every registry, the entry point group that adds to it, and its entries.

A registry is anything built on :class:`codeatlas.registry.Registry`. The modules that define
one are listed here so the command can find them all; a test fails when a module defines a
registry that is missing from :data:`MODULES`, or a registry has no entry point group and no
reason in :data:`NO_GROUP`.
"""

from __future__ import annotations

import importlib
import json
from typing import Any

from .registry import Registry

#: Modules that define a registry, imported so that each one is listed.
MODULES = (
    "codeatlas.validate.registry",
    "codeatlas.explore.gates",
    "codeatlas.explore.propose.rules",
    "codeatlas.explore.propose.words",
    "codeatlas.explore.ecosystems",
    "codeatlas.explore.surveytext",
    "codeatlas.explore.lazy.interface",
    "codeatlas.explore.lazy.rank",
    "codeatlas.explore.lazy.runners",
    "codeatlas.explore.lazy.facts",
    "codeatlas.evaluate.score",
    "codeatlas.live.adapters",
    "codeatlas.skill.profile",
    "codeatlas.team.knowledge",
    "codeatlas.textexport",
    "codeatlas.commands",
    "codeatlas.mcp.tools",
    "codeatlas.changes.compare",
    "codeatlas.changes.render",
)

#: Registries with no entry point group of their own, and why.
NO_GROUP = {
    "resolver": "added by an ecosystem pack's detect.py with @resolver, so it comes with the pack",
}

#: Entry point groups that are not a Registry, listed so the command names every way in.
OTHER_GROUPS = {
    "codeatlas.packs": "vocabulary packs (kinds, aspects, shapes): a callable returning a folder",
    "codeatlas.detectors": "older bare detectors (@detector); prefer codeatlas.ecosystems",
}


def registries() -> dict[str, Registry[Any]]:
    for module in MODULES:
        importlib.import_module(module)
    return dict(sorted(Registry.every.items()))


def report() -> list[dict[str, Any]]:
    rows = []
    for what, registry in registries().items():
        rows.append(
            {
                "registry": what,
                "group": registry.group,
                "why_no_group": NO_GROUP.get(what),
                "entries": registry.names(),
                "failed": [{"plugin": p, "error": e} for p, e in registry.failed],
            }
        )
    return rows


def render(rows: list[dict[str, Any]], *, full: bool = False) -> str:
    out = ["Registries (entry point group: what is registered)", ""]
    for row in rows:
        names = row["entries"]
        shown = names if full or len(names) <= 12 else [*names[:12], f"... {len(names) - 12} more"]
        group = row["group"] or f"(no group: {row['why_no_group']})"
        out.append(f"{row['registry']}  [{len(names)}]  {group}")
        out.append(f"    {', '.join(shown) or '-'}")
        for failed in row["failed"]:
            out.append(f"    FAILED {failed['plugin']}: {failed['error']}")
    out += ["", "Other entry point groups"]
    out += [f"{group}  {what}" for group, what in OTHER_GROUPS.items()]
    return "\n".join(out)


def main(full: bool = False, as_json: bool = False) -> int:
    rows = report()
    print(json.dumps(rows, indent=2) if as_json else render(rows, full=full))
    return 1 if any(row["failed"] for row in rows) else 0
