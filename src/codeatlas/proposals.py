"""Shape proposals: candidate replacements for core shapes, judged before they ship.

A proposal is a variant of a core shape, written offline (by a person or a
model), kept out of the runtime and looked at in the gallery's proposals view.
Everything about it lives in two places in a source checkout:

* ``proposals/``: a pack named ``proposals``. ``shapes/<id>.shape.json`` is the
  candidate definition and ``proposals.json`` says what each one replaces, why,
  and where it came from.
* ``viewer/src/proposals/builders/<id>.ts``: the candidate builder, written in
  the same style as the core builders so that adopting it is a file move.

The runtime never loads either. ``codeatlas view`` loads only core, installed
packs and the packs named with ``--pack``; the viewer app never imports
``src/proposals``. Only ``gallery.html?proposals`` does.

Commands (run from a checkout)::

    uv run python -m codeatlas.proposals check            # validate everything
    uv run python -m codeatlas.proposals export           # refresh the gallery's copy
    uv run python -m codeatlas.proposals promote <id>     # show what adopting does
    uv run python -m codeatlas.proposals promote <id> --apply
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .vocab import load_registry
from .vocab.pack import Pack, ShapeDef, load_pack

PACK = "proposals"
STATUSES = ("candidate", "preferred", "rejected", "promoted")
ID = re.compile(r"^(?P<target>[a-z][a-z0-9_]*)--(?P<variant>[a-z][a-z0-9-]*)$")
BUILDERS = Path("viewer/src/proposals/builders")
CORE_BUILDERS = Path("viewer/src/shapes/core")
CORE_SHAPES = Path("src/codeatlas/packs/core/shapes")
EXPORT = Path("viewer/src/proposals/proposals.gen.json")


@dataclass
class Proposal:
    id: str
    replaces: str
    title: str
    status: str
    rationale: str
    provenance: dict[str, Any]
    shape: ShapeDef

    @property
    def builder(self) -> Path:
        return BUILDERS / f"{self.id}.ts"


@dataclass
class Staging:
    root: Path
    pack: Pack
    proposals: list[Proposal] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)


def find_root(start: Path | None = None) -> Path:
    """The checkout that holds ``proposals/proposals.json``."""
    here = (start or Path.cwd()).resolve()
    for folder in (here, *here.parents):
        if (folder / PACK / "proposals.json").is_file():
            return folder
    raise SystemExit(
        "No proposals/proposals.json found here or above. Run from a CodeAtlas checkout."
    )


def load(root: Path) -> Staging:
    """Load the proposals pack and manifest, and list everything wrong with them."""
    pack = load_pack(root / PACK)  # Validates every candidate as a real shape definition.
    staging = Staging(root=root, pack=pack)
    problems = staging.problems
    if pack.name != PACK:
        problems.append(f"proposals/pack.json: the pack must be named '{PACK}', not '{pack.name}'")
    manifest = json.loads((root / PACK / "proposals.json").read_text(encoding="utf-8"))
    core = load_registry(entry_points=False)
    listed: set[str] = set()
    for entry in manifest.get("proposals", []):
        pid = entry.get("id", "?")
        listed.add(pid)
        where = f"proposals.json [{pid}]"
        match = ID.match(pid)
        if not match:
            problems.append(f"{where}: ids are '<shape>--<variant>' in lower case")
            continue
        target = entry.get("replaces")
        if target != match["target"]:
            problems.append(f"{where}: 'replaces' must be '{match['target']}', the id's prefix")
            continue
        missing = [k for k in ("title", "rationale", "provenance", "status") if not entry.get(k)]
        if missing:
            problems.append(f"{where}: missing {', '.join(missing)}")
            continue
        if entry["status"] not in STATUSES:
            problems.append(f"{where}: status must be one of {', '.join(STATUSES)}")
        shape = pack.shapes.get(pid)
        if shape is None:
            problems.append(f"{where}: no proposals/shapes/{pid}.shape.json")
            continue
        current = core.shape(target)
        if current is None:
            problems.append(f"{where}: '{target}' is not a core shape")
            continue
        problems.extend(f"{where}: {p}" for p in compatibility(current, shape))
        proposal = Proposal(
            id=pid,
            replaces=target,
            title=entry["title"],
            status=entry["status"],
            rationale=entry["rationale"],
            provenance=entry["provenance"],
            shape=shape,
        )
        if not (root / proposal.builder).is_file():
            problems.append(f"{where}: no builder at {proposal.builder.as_posix()}")
        staging.proposals.append(proposal)
    for name in pack.shapes:
        if name not in listed:
            problems.append(f"proposals/shapes/{name}.shape.json is not listed in proposals.json")
    return staging


def compatibility(current: ShapeDef, candidate: ShapeDef) -> list[str]:
    """Why a candidate could not replace ``current`` without breaking existing atlases."""
    out: list[str] = []
    if candidate.category != current.category:
        out.append(
            f"category is '{candidate.category}', the shape it replaces is '{current.category}'"
        )
    if candidate.fallback != current.name:
        out.append(
            f"fallback must be '{current.name}', "
            "so the viewer draws today's shape without the builder"
        )
    for name, param in current.params.items():
        new = candidate.params.get(name)
        if new is None:
            out.append(f"drops param '{name}', which atlases may set")
            continue
        if new.type != param.type:
            out.append(f"param '{name}' changes type from {param.type} to {new.type}")
        if param.bindable and not new.bindable:
            out.append(f"param '{name}' is no longer bindable")
        if param.min is not None and (new.min is None or new.min > param.min):
            out.append(f"param '{name}' narrows its minimum")
        if param.max is not None and (new.max is None or new.max < param.max):
            out.append(f"param '{name}' narrows its maximum")
        if param.values and not set(param.values) <= set(new.values or []):
            out.append(f"param '{name}' drops enum values")
    for name, param in candidate.params.items():
        if name not in current.params and param.default is None:
            out.append(f"new param '{name}' needs a default, so existing atlases stay valid")
    return out


def export(staging: Staging) -> dict[str, Any]:
    """What the gallery reads: each proposal with its definition and every param it accepts."""
    core = load_registry(entry_points=False)
    common = core.packs["core"].common_params

    def params(shape: ShapeDef) -> dict[str, Any]:
        merged = dict(common.get(shape.category, {}))
        merged.update(shape.params)
        return {k: v.model_dump(exclude_none=True) for k, v in merged.items()}

    targets = sorted({p.replaces for p in staging.proposals})
    return {
        "note": "Generated by `uv run python -m codeatlas.proposals export`. Do not edit.",
        "targets": {
            t: {
                "meaning": core.shape(t).meaning,  # type: ignore[union-attr]
                "params": params(core.shape(t)),  # type: ignore[arg-type]
            }
            for t in targets
        },
        "proposals": [
            {
                "id": p.id,
                "replaces": p.replaces,
                "title": p.title,
                "status": p.status,
                "rationale": p.rationale,
                "provenance": p.provenance,
                "meaning": p.shape.meaning,
                "params": params(p.shape),
            }
            for p in staging.proposals
        ],
    }


def export_text(staging: Staging) -> str:
    return json.dumps(export(staging), indent=2, ensure_ascii=False) + "\n"


@dataclass
class Plan:
    """The file changes that adopt a proposal, worked out before anything is written."""

    writes: dict[Path, str]
    steps: list[str]


def promote_plan(staging: Staging, pid: str) -> Plan:
    proposal = next((p for p in staging.proposals if p.id == pid), None)
    if proposal is None:
        raise SystemExit(f"No proposal named '{pid}'.")
    target = proposal.replaces
    root = staging.root
    shape_path = CORE_SHAPES / f"{target}.shape.json"
    current = json.loads((root / shape_path).read_text(encoding="utf-8"))
    adopted: dict[str, Any] = proposal.shape.model_dump(exclude_none=True)
    adopted["name"] = target
    adopted["version"] = bump(str(current.get("version", "0.1")))
    if current.get("fallback"):
        adopted["fallback"] = current["fallback"]
    else:
        adopted.pop("fallback", None)
    # Keep the core file's own key order, so the diff shows only what changed.
    ordered = {k: adopted[k] for k in current if k in adopted}
    ordered.update({k: v for k, v in adopted.items() if k not in ordered and v not in ([], {})})
    source = (root / proposal.builder).read_text(encoding="utf-8")
    builder = source.replace("../../shapes/", "../").replace(
        "export const builder", f"export const {target}"
    )
    builder = re.sub(r"^// Proposal [^\n]*\n", "", builder)
    writes = {
        shape_path: json.dumps(ordered, indent=2, ensure_ascii=False) + "\n",
        CORE_BUILDERS / f"{target}.ts": builder,
    }
    steps = [
        f"Mark '{pid}' as promoted in proposals/proposals.json "
        "(or delete it with its shape and builder).",
        "Refresh generated files: (cd viewer && npm run gen) "
        "and uv run python -m codeatlas.proposals export",
        "Run the checks: uv run pytest && (cd viewer && npm test && npx tsc --noEmit)",
        "Look at it once more in the gallery in both themes, then add a CHANGELOG line.",
    ]
    return Plan(writes=writes, steps=steps)


def bump(version: str) -> str:
    major, _, minor = version.partition(".")
    return f"{major}.{int(minor or 0) + 1}" if minor.isdigit() or not minor else version


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m codeatlas.proposals",
        description="Stage, check and promote shape proposals.",
    )
    parser.add_argument(
        "--root", type=Path, help="Checkout root. Found from the current folder by default."
    )
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("check", help="Validate the proposals pack, its manifest and its builders.")
    ex = sub.add_parser("export", help="Write the gallery's copy of the proposals.")
    ex.add_argument(
        "--check", action="store_true", help="Fail if the copy is stale instead of writing it."
    )
    pr = sub.add_parser(
        "promote", help="Adopt a proposal into core. Prints the plan unless --apply."
    )
    pr.add_argument("id")
    pr.add_argument("--apply", action="store_true", help="Write the files.")
    args = parser.parse_args(argv)

    root = args.root.resolve() if args.root else find_root()
    staging = load(root)
    if staging.problems:
        for problem in staging.problems:
            print(f"error: {problem}", file=sys.stderr)
        return 1

    if args.command == "check":
        by_target: dict[str, list[str]] = {}
        for p in staging.proposals:
            by_target.setdefault(p.replaces, []).append(f"{p.id} ({p.status})")
        for target, ids in sorted(by_target.items()):
            print(f"{target}: {', '.join(ids)}")
        print(f"{len(staging.proposals)} proposals, all valid.")
        return 0

    if args.command == "export":
        target = root / EXPORT
        text = export_text(staging)
        if args.check:
            current = target.read_text(encoding="utf-8") if target.is_file() else None
            if current != text:
                print(
                    f"{EXPORT.as_posix()} is stale. "
                    "Run: uv run python -m codeatlas.proposals export",
                    file=sys.stderr,
                )
                return 1
            return 0
        target.write_text(text, encoding="utf-8")
        print(f"wrote {EXPORT.as_posix()}")
        return 0

    plan = promote_plan(staging, args.id)
    for path, text in plan.writes.items():
        if args.apply:
            (root / path).write_text(text, encoding="utf-8")
            print(f"wrote {path.as_posix()}")
        else:
            print(f"would write {path.as_posix()} ({len(text.splitlines())} lines)")
    print("Then:" if args.apply else "After --apply:")
    for step in plan.steps:
        print(f"  - {step}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
