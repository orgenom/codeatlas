"""Command line for the shared team map: team, ask, where, homes and publish.

Kept apart from the main CLI so the team commands grow in one place. ``register``
adds the sub-commands to the main parser.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from ..commands import CONTEXT, CliContext


def _load(path: Path) -> dict[str, Any]:
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise SystemExit(f"{path}: {exc}") from exc


def _files(doc: dict[str, Any], roots: dict[str, Path]) -> dict[str, list[str]]:
    from ..coverage import source_files

    files: dict[str, list[str]] = {}
    for source in doc.get("sources", []):
        root = roots.get(source["id"])
        if root is not None and root.is_dir():
            files[source["id"]] = source_files(
                root, source.get("ignore", []), source.get("x-include", [])
            )
    return files


def _home_files(doc: dict[str, Any], roots: dict[str, Path]) -> dict[str, list[str]]:
    from .homes import home_files

    return {
        source["id"]: home_files(roots[source["id"]], source)
        for source in doc.get("sources", [])
        if source["id"] in roots and roots[source["id"]].is_dir()
    }


def _roots(args: argparse.Namespace) -> dict[str, Path]:
    return CONTEXT.work_roots(args)


def cmd_team(args: argparse.Namespace) -> int:
    from .resolve import apply, who

    if args.action == "diff":
        from .diff import diff, render

        root = Path(args.file)
        elsewhere = None
        if args.work:
            from ..explore.workspace import Workspace

            work = Workspace.load(args.work)
            sid = args.source or next(
                (s for s, r in work.roots.items() if r.resolve() == root.resolve()), None
            )
            elsewhere = work.proposed_file(sid) if sid else None
        changes, why = diff(root if root.is_dir() else root.parent, elsewhere)
        if why:
            print(why)
            return 1
        if args.format == "json":
            print(
                json.dumps(
                    [{"section": c.section, "state": c.state, "item": c.item} for c in changes],
                    indent=2,
                )
            )
        else:
            print(
                render(changes)
                if changes
                else "Nothing proposed that team.toml does not already say."
            )
        return 0
    work = None
    if Path(args.file).is_dir():
        # A work folder: the atlas is assembled in memory from its fragments.
        from ..explore.assemble import AssembleError, assemble
        from ..explore.workspace import Workspace

        work = Workspace.load(args.file)
        args.work = args.work or str(work.path)
        try:
            doc = assemble(work, default_stylesheet=False)
        except AssembleError as exc:
            print(f"Could not assemble the fragments in {work.path}:\n{exc}", file=sys.stderr)
            return 1
    else:
        doc = _load(args.file)
        if args.work:
            from ..explore.workspace import Workspace

            work = Workspace.load(args.work)
    if args.action == "who":
        if not args.query:
            raise SystemExit("team who needs a path or an entity id.")
        answer = who(doc, args.query, args.source)
        print(json.dumps(answer.to_dict(), indent=2) if args.format == "json" else answer.text())
        return 0 if answer.teams else 1
    roots = _roots(args)
    if not roots:
        raise SystemExit(
            f"team {args.action} needs --root <source-id>=<path> (or --work) for each source."
        )
    files = _files(doc, roots)
    if args.action == "scan":
        from .scan import scan_source, text

        report = [scan_source(doc, sid, roots[sid], files[sid]) for sid in files]
        print(json.dumps(report, indent=2) if args.format == "json" else text(report))
        return 0
    from .assets import apply_metrics

    apply_metrics(doc, roots, files)
    report = apply(doc, roots, files, work.proposed_files() if work else None)
    if Path(args.file).is_dir() and not args.out:
        raise SystemExit("team apply on a work folder needs --out <atlas file>.")
    out = Path(args.out) if args.out else Path(args.file)
    out.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
    print("\n".join(report.lines()))
    print(f"wrote {out}")
    return 1 if report.problems else 0


def cmd_ask(args: argparse.Namespace) -> int:
    from .ask import LIMIT, answer

    question = " ".join(args.question)
    if args.command == "where":
        question = f"where does {question} go"
    result = answer(_load(args.file), question, None if args.all else LIMIT)
    print(json.dumps(result.to_dict(), indent=2) if args.format == "json" else result.text())
    return 0 if result.found else 1


def cmd_homes(args: argparse.Namespace) -> int:
    from . import homes

    doc = _load(args.file)
    roots = _roots(args)
    files = _home_files(doc, roots)
    rows = []
    broken_agreed = 0
    for home in doc.get("homes", []):
        sid = home.get("source")
        health = (
            homes.check(home, files[sid], _size(roots[sid])) if sid in files else home.get("health")
        )
        if health is None:
            continue
        broken = health["files"] - health["follow"]
        if home.get("status") == "agreed":
            broken_agreed += broken
        rows.append((home, health, broken))
    if args.format == "json":
        print(
            json.dumps(
                [{"id": h["id"], "status": h.get("status"), **x} for h, x, _ in rows], indent=2
            )
        )
    else:
        for home, health, broken in rows:
            status = home.get("status", "proposed")
            where = f"{home['where']}{home.get('name') or ''}"
            print(f"{home['id']} ({status}): {where}  {health['follow']}/{health['files']} follow")
            if args.action == "check" or args.all:
                for path in health["outliers"]:
                    print(f"  {health['why'].get(path, '?'):<8} {path}")
                if broken > len(health["outliers"]):
                    print(f"  ... and {broken - len(health['outliers'])} more")
        if not rows:
            print("No homes in this atlas. Write them under [[home]] in .codeatlas/team.toml.")
    return 1 if args.action == "check" and args.strict and broken_agreed else 0


def _size(root: Path):  # noqa: ANN202 - a small closure factory
    def size(path: str) -> float | None:
        try:
            return (root / path).stat().st_size / 1024
        except OSError:
            return None

    return size


def cmd_publish(args: argparse.Namespace) -> int:
    from ..publish import PublishOptions, ci_template, publish

    if args.ci:
        print(ci_template(args.ci), end="")
        return 0
    if not args.file or not (args.out or args.one_file):
        raise SystemExit(
            "publish needs an atlas file and --out <folder>, or --one-file (or --ci github)."
        )
    done = publish(
        PublishOptions(
            atlas=Path(args.file),
            out=Path(args.out or "."),
            roots=_roots(args),
            viewer_dir=Path(args.viewer_dir) if args.viewer_dir else None,
            force=args.force,
            title=args.title,
            one_file=args.one_file,
            changes=args.changes,
        ),
        CONTEXT.registry(args),
    )
    for line in done.problems:
        print(f"problem: {line}")
    if done.behind:
        print(
            f"note: the atlas is older than the code for: {', '.join(done.behind)}. "
            "The site will say so."
        )
    if args.one_file:
        print(
            f"wrote {done.out}. Send it to your team: they open it by double-clicking, "
            "with nothing to install."
        )
    else:
        print(f"wrote {len(done.files)} files to {done.out}. Serve that folder; open index.html.")
    return 0


def register(sub: Any, ctx: CliContext) -> None:
    from .ask import LIMIT

    roots = ctx.add_roots

    tm = sub.add_parser(
        "team",
        help="Fold CODEOWNERS and .codeatlas/team.toml into an atlas, scan for proposals, "
        "or ask who owns a path.",
    )
    tm.add_argument("action", choices=("apply", "who", "scan", "diff"))
    tm.add_argument(
        "file", type=Path, help="The atlas, or a work folder (scan); for diff, a source root."
    )
    tm.add_argument("query", nargs="?", help="For who: an entity id or a path in a source.")
    tm.add_argument("--source", help="For who: the source the path is in. For diff: its id.")
    roots(tm)
    tm.add_argument("--out", help="For apply: write here instead of over the atlas.")
    tm.add_argument("--format", choices=("text", "json"), default="text")
    tm.set_defaults(func=cmd_team)

    for name, what in (
        (
            "ask",
            "Ask the atlas a plain question: what uses X, how does X work, what breaks if X goes "
            "down, where does a new X go, who owns X...",
        ),
        ("where", "Where does a new kind of thing go? Answers from the homes."),
    ):
        a = sub.add_parser(name, help=what)
        a.add_argument("file", type=Path)
        a.add_argument("question", nargs="+")
        a.add_argument(
            "--all", action="store_true", help=f"Show whole lists, not the first {LIMIT}."
        )
        a.add_argument("--format", choices=("text", "json"), default="text")
        a.set_defaults(func=cmd_ask)

    ho = sub.add_parser("homes", help="List homes, or check how well files follow them.")
    ho.add_argument("action", choices=("list", "check"))
    ho.add_argument("file", type=Path)
    roots(ho)
    ho.add_argument("--all", action="store_true", help="For list: show the files that break each.")
    ho.add_argument(
        "--strict", action="store_true", help="For check: exit 1 if an agreed home is broken."
    )
    ho.add_argument("--format", choices=("text", "json"), default="text")
    ho.set_defaults(func=cmd_homes)

    pu = sub.add_parser(
        "publish", help="Write a static site of the viewer and an atlas for the team."
    )
    pu.add_argument("file", type=Path, nargs="?")
    pu.add_argument(
        "--out",
        type=Path,
        help="The folder to write. With --one-file: the .html file, or a folder to put it in.",
    )
    pu.add_argument(
        "--one-file",
        action="store_true",
        help="Write one HTML file holding the viewer and the atlas, to send or put on a drive.",
    )
    pu.add_argument(
        "--changes",
        metavar="WHAT",
        help="Open on what a branch or a pull request changed: branch (this one), another "
        "branch, or #43. See codeatlas changes.",
    )
    roots(pu)
    pu.add_argument("--viewer-dir", help="A built viewer folder (holding index.html).")
    pu.add_argument("--title", help="The site's title. Defaults to the atlas's.")
    pu.add_argument("--force", action="store_true", help="Publish even if the atlas has errors.")
    pu.add_argument(
        "--ci",
        choices=("github", "cloudflare"),
        help="Print a CI workflow that keeps the site fresh.",
    )
    ctx.add_pack(pu)
    pu.set_defaults(func=cmd_publish)
