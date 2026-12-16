"""The ``codeatlas eval`` command."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from ..commands import CliContext


def register(sub: Any, ctx: CliContext) -> None:
    """Add ``eval`` to the ``codeatlas`` parser."""

    def cmd_eval(args: argparse.Namespace) -> int:
        from ..explore.check import run_check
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
        roots = ctx.work_roots(args)
        check = run_check(args.file, roots=roots, registry=ctx.registry(args)) if roots else None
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
    ctx.add_roots(e)
    e.add_argument("--format", choices=("text", "json"), default="text")
    e.add_argument("--verbose", "-v", action="store_true", help="Also list what matched.")
    e.add_argument("--min-score", type=float, help="Exit 1 if the score is below this (0 to 1).")
    ctx.add_pack(e)
    e.set_defaults(func=cmd_eval)

    def cmd_score(args: argparse.Namespace) -> int:
        from ..model import Atlas
        from .richness import score_atlas

        try:
            atlas = Atlas.model_validate_json(Path(args.file).read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise SystemExit(f"{args.file}: not a readable atlas ({exc}).") from exc
        report = score_atlas(atlas)
        if args.format == "json":
            print(json.dumps(report.to_dict(), indent=2))
        else:
            print(report.format(verbose=args.verbose), end="")
        return 1 if args.min_score is not None and report.score < args.min_score else 0

    sc = sub.add_parser(
        "score",
        help="Score an atlas's structural and semantic richness without an expectations file.",
    )
    sc.add_argument("file", type=Path, help="The atlas file to score.")
    sc.add_argument("--format", choices=("text", "json"), default="text")
    sc.add_argument("--verbose", "-v", action="store_true", help="List every missing item.")
    sc.add_argument("--min-score", type=float, help="Exit 1 if the score is below this (0 to 1).")
    sc.set_defaults(func=cmd_score)

    def cmd_repeat(args: argparse.Namespace) -> int:
        from .repeat import compare_many, load

        docs = []
        for path in args.files:
            try:
                docs.append((path.parent.name if args.by_folder else path.name, load(path)))
            except (OSError, ValueError) as exc:
                raise SystemExit(f"{path}: not a readable atlas ({exc}).") from exc
        if len(docs) < 2:
            raise SystemExit("Give two or more atlases of the same code.")
        report = compare_many(docs)
        if args.format == "json":
            print(json.dumps(report.to_dict(), indent=2))
        else:
            print(report.format(verbose=args.verbose, limit=args.limit), end="")
        return 1 if args.min_score is not None and report.score < args.min_score else 0

    rp = sub.add_parser(
        "repeat",
        help="Measure how alike two or more atlases of the same code are (repeatability).",
    )
    rp.add_argument("files", type=Path, nargs="+", help="Two or more atlas files.")
    rp.add_argument("--format", choices=("text", "json"), default="text")
    rp.add_argument("--verbose", "-v", action="store_true", help="List the differences.")
    rp.add_argument("--limit", type=int, default=8, help="Differences listed per dimension.")
    rp.add_argument(
        "--by-folder", action="store_true", help="Label each atlas by its folder, not file name."
    )
    rp.add_argument("--min-score", type=float, help="Exit 1 if the score is below this (0 to 1).")
    rp.set_defaults(func=cmd_repeat)
