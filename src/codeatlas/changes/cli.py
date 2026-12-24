"""``codeatlas changes``: what a branch or a pull request touches on the map."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from ..commands import CONTEXT, CliContext
from . import ChangeError, Changes, find_roots
from .render import FORMATS


def load(args: argparse.Namespace) -> Changes:
    """The map a command names, and where its code is."""
    atlas = Path(args.file)
    try:
        doc = json.loads(atlas.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise SystemExit(f"{atlas}: {exc}") from exc
    return Changes(doc, find_roots(doc, atlas, CONTEXT.work_roots(args)), atlas)


def spec_of(args: argparse.Namespace) -> str | None:
    """``--pr 43`` with a range names its base: ``release...#43``."""
    if args.pr is None:
        return args.range
    return f"{args.range}...#{args.pr}" if args.range else f"#{args.pr}"


def cmd_changes(args: argparse.Namespace) -> int:
    changes = load(args)
    spec = spec_of(args)
    limit = None if args.all else args.limit
    try:
        if spec is None:
            found = changes.offers()
            spec = found[0].spec if found else "branch"
        made = changes.of(spec, limit=limit)
    except ChangeError as exc:
        raise SystemExit(str(exc)) from exc
    if args.view:
        from ..viewer import ViewOptions, serve

        roots = {i: c.repo.root for i, c in changes.checkouts.items()}
        return serve(ViewOptions(atlas=Path(args.file), roots=roots, changes=spec))
    if args.format == "json":
        text = json.dumps(made.to_dict(), indent=2)
    else:
        text = FORMATS.get(args.format)(made, changes.graph)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")
        print(f"wrote {args.out}")
    else:
        print(text)
    return 0


def register(sub: Any, ctx: CliContext) -> None:
    from ..team.ask import LIMIT

    p = sub.add_parser(
        "changes",
        help="Which parts of the map a branch or a pull request touches, and what that reaches.",
    )
    p.add_argument("file", type=Path)
    p.add_argument(
        "range", nargs="?", metavar="WHAT",
        help="A branch; a tag or commit to start from; a..b; or branch (this one, the default), "
        "work (not committed yet), map (since the map was made).",
    )  # fmt: skip
    p.add_argument("--pr", type=int, metavar="N",
                   help="A pull request, fetched from origin. WHAT is then the branch it goes "
                        "into, when that is not the default one.")  # fmt: skip
    p.add_argument("--view", action="store_true", help="Show it on the map, in the viewer.")
    p.add_argument("--format", choices=(*FORMATS, "json"), default="text",
                   help="markdown suits a pull request's summary.")  # fmt: skip
    p.add_argument("-o", "--out", metavar="FILE", help="Write it to a file.")
    p.add_argument("--limit", type=int, default=LIMIT, help="Lines per list.")
    p.add_argument("--all", action="store_true", help="Show whole lists.")
    ctx.add_roots(p)
    p.set_defaults(func=cmd_changes)
