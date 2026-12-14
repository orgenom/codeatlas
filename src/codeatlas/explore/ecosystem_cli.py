"""`codeatlas ecosystem new | check | try | list`: writing an ecosystem pack."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import TYPE_CHECKING, Any

from .ecosystems import PackError, ecosystems

if TYPE_CHECKING:
    from ..commands import CliContext


def _new(args: argparse.Namespace) -> int:
    from .ecosystems.authoring import ENV, scaffold

    folder = scaffold(args.name, Path(args.dir), detect=args.detect, description=args.description)
    print(f"Wrote {folder}/ (pack.toml, guide.md{', detect.py' if args.detect else ''}).")
    print(f"Fill in pack.toml, then: codeatlas ecosystem check {folder}")
    print(f"Try it on a source:      codeatlas ecosystem try {folder} PATH")
    print(f"Use it everywhere:       codeatlas --ecosystem {folder} survey ...  (or {ENV})")
    return 0


def _check(args: argparse.Namespace) -> int:
    from .ecosystems.authoring import check_folder

    failed = 0
    for folder in args.folder:
        report = check_folder(Path(folder))
        print(f"{'PASS' if report.ok else 'FAIL'}  {report.pack}")
        for problem in report.problems:
            print(f"  - {problem}")
        for note in report.notes:
            print(f"  · {note}")
        failed += not report.ok
    return 1 if failed else 0


def _try(args: argparse.Namespace) -> int:
    from .ecosystems.authoring import try_on

    found: dict[str, Any] = try_on(Path(args.folder), Path(args.source))
    if args.format == "json":
        print(json.dumps(found, indent=2))
        return 0
    print(f"{found['pack']}: {'present' if found['present'] else 'NOT present (markers)'}")
    for key in ("units", "entry_points", "literals", "tables", "references"):
        rows: list[str] = found[key]  # type: ignore[assignment]
        print(f"\n## {key} ({len(rows)})")
        for row in rows[: args.limit]:
            print(f"  {row}")
        if len(rows) > args.limit:
            print(f"  ... {len(rows) - args.limit} more (--limit)")
    return 0


def _list(args: argparse.Namespace) -> int:
    for name, pack in sorted(ecosystems().items()):
        print(f"{name:<24} {'guide ' if pack.guide else '      '}{pack.description}")
    return 0


def register(sub: Any, ctx: CliContext) -> None:
    eco = sub.add_parser(
        "ecosystem",
        help="Write an ecosystem pack: what a stack's files mean to the survey.",
        description="Ecosystem packs (pack.toml, detect.py, guide.md) tell the survey what a "
        "stack's files mean. Not the same as a vocabulary pack (--pack), which adds kinds and "
        "shapes to the atlas format.",
    )
    cmds = eco.add_subparsers(dest="ecosystem_command", required=True)
    n = cmds.add_parser("new", help="Start a pack folder.")
    n.add_argument("name", help="Lower case, `_` between words: the stack's name.")
    n.add_argument("--dir", default=".", help="Where to make the folder. Default: here.")
    n.add_argument("--detect", action="store_true", help="Also write a detect.py to start from.")
    n.add_argument("--description", default="")
    n.set_defaults(func=_new)
    c = cmds.add_parser("check", help="Check pack folders against the conventions.")
    c.add_argument("folder", nargs="+")
    c.set_defaults(func=_check)
    t = cmds.add_parser("try", help="What one pack folder finds in a source, alone.")
    t.add_argument("folder")
    t.add_argument("source", help="The source's folder.")
    t.add_argument("--limit", type=int, default=20)
    t.add_argument("--format", choices=("text", "json"), default="text")
    t.set_defaults(func=_try)
    ls = cmds.add_parser("list", help="Every loaded pack, and whether it has a field guide.")
    ls.set_defaults(func=_list)


__all__ = ["PackError", "register"]
