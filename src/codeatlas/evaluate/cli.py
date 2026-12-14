"""The ``codeatlas eval`` command."""

from __future__ import annotations

import argparse
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

from ..vocab import Registry

Roots = Callable[[list[str]], dict[str, Path]]


def register(sub: Any, parse_roots: Roots, registry_for: Callable[[Any], Registry]) -> None:
    """Add ``eval`` to the ``codeatlas`` parser."""

    def cmd_eval(args: argparse.Namespace) -> int:
        from ..explore.check import run_check
        from ..explore.workspace import Workspace
        from ..model import Atlas
        from .expect import ExpectError, load_expectations
        from .score import evaluate

        try:
            expect = load_expectations(args.expect)
        except ExpectError as exc:
            raise SystemExit(str(exc)) from exc
        try:
            atlas = Atlas.model_validate_json(Path(args.file).read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise SystemExit(f"{args.file}: not a readable atlas ({exc}).") from exc
        roots = dict(Workspace.load(args.work).roots) if args.work else {}
        roots.update(parse_roots(args.root))
        check = run_check(args.file, roots=roots, registry=registry_for(args)) if roots else None
        result = evaluate(atlas, expect, check=check, label=str(args.file))
        if args.format == "json":
            print(json.dumps(result.to_dict(), indent=2))
        else:
            print(result.format(verbose=args.verbose), end="")
            if check is None:
                print("\n(no --work or --root: gates and coverage were not scored)")
        return 1 if args.min_score is not None and result.score < args.min_score else 0

    e = sub.add_parser("eval", help="Score an atlas from a skill run against an expectations file.")
    e.add_argument("file", type=Path, help="The atlas the skill run wrote.")
    e.add_argument("--expect", required=True, type=Path, help="The expectations (TOML).")
    e.add_argument("--work", metavar="WORKDIR", help="Take local roots from a work folder.")
    e.add_argument("--root", action="append", default=[], metavar="ID=PATH")
    e.add_argument("--format", choices=("text", "json"), default="text")
    e.add_argument("--verbose", "-v", action="store_true", help="Also list what matched.")
    e.add_argument("--min-score", type=float, help="Exit 1 if the score is below this (0 to 1).")
    e.add_argument(
        "--pack", action="append", metavar="DIR", help="Load an extra vocabulary pack folder."
    )
    e.set_defaults(func=cmd_eval)
