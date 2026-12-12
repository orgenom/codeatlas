"""The ``codeatlas`` command line."""

from __future__ import annotations

import argparse
import json
import os
import sys
from collections.abc import Sequence
from datetime import datetime
from pathlib import Path

from . import ATLAS_VERSION, __version__
from .coverage import measure, percent_text
from .model import Atlas
from .schema_export import DOCUMENTS, default_path, render_schema
from .validate import Options, validate_file
from .validate.overlay import is_overlay, validate_overlay_file
from .vocab import PackError, Registry, load_registry


def _roots(pairs: Sequence[str]) -> dict[str, Path]:
    roots: dict[str, Path] = {}
    for pair in pairs:
        ident, sep, path = pair.partition("=")
        if not sep:
            raise SystemExit(f"--root expects <source-id>=<path>, got '{pair}'")
        roots[ident] = Path(path).expanduser()
    return roots


def _work_roots(args: argparse.Namespace) -> dict[str, Path]:
    """Roots from a work folder, overridden by any ``--root`` given directly."""
    roots: dict[str, Path] = {}
    if getattr(args, "work", None):
        from .explore.workspace import Workspace

        roots.update(Workspace.load(args.work).roots)
    roots.update(_roots(args.root))
    return roots


def _registry(args: argparse.Namespace) -> Registry:
    try:
        return load_registry(args.pack or [])
    except PackError as exc:
        raise SystemExit(f"Could not load pack: {exc}") from exc


def cmd_validate(args: argparse.Namespace) -> int:
    registry = _registry(args)
    options = Options(roots=_roots(args.root), check_sources=args.check_sources, follow=args.follow)
    worst = 0
    payload = []
    for file in args.files:
        if args.overlay or is_overlay(file):
            report = validate_overlay_file(file, atlas=args.atlas)
        else:
            report = validate_file(file, registry=registry, options=options)
        if args.format == "json":
            payload.append({"file": str(file), **report.to_dict()})
        else:
            print(f"{file}\n{report.format(show_info=args.verbose)}\n")
        if not report.ok:
            worst = max(worst, 1)
        elif args.strict and report.warnings:
            worst = max(worst, 2)
    if args.format == "json":
        print(json.dumps(payload if len(payload) != 1 else payload[0], indent=2))
    return worst


def cmd_coverage(args: argparse.Namespace) -> int:
    atlas = Atlas.model_validate(json.loads(Path(args.file).read_text(encoding="utf-8")))
    results = measure(atlas, _roots(args.root))
    if not results:
        raise SystemExit("No source had a local folder. Pass --root <source-id>=<path>.")
    if args.format == "json":
        print(json.dumps([r.to_dict() for r in results], indent=2))
    else:
        for result in results:
            print(f"{result.source}: {result.covered}/{result.total} files "
                  f"({percent_text(result.percent)})")  # fmt: skip
            if result.catch_all:
                print(f"  (not counted: the `.` source of {', '.join(result.catch_all)})")
            shown = result.uncovered if args.all else result.uncovered[: args.limit]
            for path in shown:
                print(f"  - {path}")
            if len(shown) < len(result.uncovered):
                print(f"  ... and {len(result.uncovered) - len(shown)} more (use --all)")
    lowest = min(r.percent for r in results)
    return 1 if args.fail_under is not None and lowest < args.fail_under else 0


def cmd_schema(args: argparse.Namespace) -> int:
    if args.out and args.document and len(args.document) > 1:
        raise SystemExit("--out writes one schema. Name one --document.")
    names = args.document or (["atlas"] if args.out else sorted(DOCUMENTS))
    worst = 0
    for name in names:
        text = render_schema(name)
        target = Path(args.out) if args.out else default_path(Path.cwd(), name)
        if args.check:
            if not target.is_file() or target.read_text(encoding="utf-8") != text:
                print(f"{target} is stale. Run: codeatlas schema export", file=sys.stderr)
                worst = 1
            else:
                print(f"{target} is up to date.")
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
        print(f"Wrote {target}")
    return worst


def cmd_shapes(args: argparse.Namespace) -> int:
    registry = _registry(args)
    if args.format == "json":
        out = {
            name: {
                **shape.model_dump(exclude={"params"}),
                "params": {
                    k: v.model_dump(exclude_none=True)
                    for k, v in registry.shape_params(name).items()
                },
            }
            for name in registry.names("shapes")
            if (shape := registry.shape(name))
        }
        print(json.dumps(out, indent=2))
        return 0
    for category in ("node", "connector", "enclosure"):
        print(f"{category} shapes")
        for name in sorted(registry.names("shapes")):
            shape = registry.shape(name)
            if shape and shape.category == category:
                print(f"  {name:<10} {shape.meaning}")
                print(f"  {'':<10} params: {', '.join(shape.params) or '(shared only)'}")
        print()
    return 0


def cmd_docs(args: argparse.Namespace) -> int:
    from .docs import render_vocabulary

    text = render_vocabulary(_registry(args))
    if args.check:
        target = Path(args.out) if args.out else Path.cwd() / "docs" / "vocabulary.md"
        if not target.is_file() or target.read_text(encoding="utf-8") != text:
            print(
                f"{target} is stale. Run: codeatlas docs vocabulary --out {target}", file=sys.stderr
            )
            return 1
        print(f"{target} is up to date.")
        return 0
    if args.out:
        Path(args.out).write_text(text, encoding="utf-8")
        print(f"Wrote {args.out}")
    else:
        print(text)
    return 0


def cmd_vocab(args: argparse.Namespace) -> int:
    from .export import vocab_bundle

    text = json.dumps(vocab_bundle(_registry(args)), indent=2) + "\n"
    if args.out:
        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.out).write_text(text, encoding="utf-8")
        print(f"Wrote {args.out}")
    else:
        print(text, end="")
    return 0


def cmd_resolve(args: argparse.Namespace) -> int:
    from .export import resolved_looks

    atlas = Atlas.model_validate(json.loads(Path(args.file).read_text(encoding="utf-8")))
    print(json.dumps(resolved_looks(atlas, _registry(args)), indent=2))
    return 0


def _load(path: Path) -> Atlas:
    try:
        return Atlas.model_validate_json(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise SystemExit(f"{path}: {exc}") from exc


def cmd_health(args: argparse.Namespace) -> int:
    from .health import check, render

    health = check(_load(args.file))
    print(json.dumps(health.to_dict(), indent=2) if args.format == "json" else render(health))
    return 1 if args.fail and not health.clean else 0


def _in_git(root: Path) -> bool:
    """True when ``root`` is inside a git work tree that git can read."""
    import subprocess

    try:
        done = subprocess.run(  # noqa: S603 - fixed program and arguments
            ["git", "-C", str(root), "rev-parse", "--is-inside-work-tree"],  # noqa: S607
            capture_output=True, text=True, check=False,
        )  # fmt: skip
    except OSError:
        return False
    return done.returncode == 0 and done.stdout.strip() == "true"


def cmd_metrics(args: argparse.Namespace) -> int:
    from .history import render_overlay
    from .measure import build_metrics, measure_sources, metrics_path

    atlas = _load(args.file)
    roots = _work_roots(args)
    if not roots:
        raise SystemExit("metrics needs --root <source-id>=<path> for at least one source.")
    # A fixed "now" (CODEATLAS_NOW), as for history, keeps the examples reproducible.
    now = (
        datetime.fromisoformat(os.environ["CODEATLAS_NOW"])
        if os.environ.get("CODEATLAS_NOW")
        else None
    )
    overlay = build_metrics(atlas, measure_sources(atlas, roots), now=now)
    out = Path(args.out) if args.out else metrics_path(args.file)
    out.write_text(render_overlay(overlay), encoding="utf-8")
    print(
        f"wrote {out}: {sum(overlay.files.values())} files measured, "
        f"{len(overlay.entities)} entities with numbers."
    )
    return 0


def cmd_history(args: argparse.Namespace) -> int:
    from .history import build_overlay, overlay_path, read_log, render_overlay

    atlas = _load(args.file)
    roots = _work_roots(args) if getattr(args, "work", None) else _roots(args.root)
    if not roots:
        raise SystemExit("history needs --root <source-id>=<path> for at least one source.")
    for source in [s for s, root in roots.items() if not _in_git(root)]:
        print(f"skipped {source}: {roots.pop(source)} is not in a git repository, so no history.")
    if not roots:
        print("No source is in a git repository. No overlay written.")
        return 0
    logs = {source: read_log(root, args.commits) for source, root in roots.items()}
    # Today's line counts let the timeline work sizes out backwards.
    # A metrics overlay beside the atlas is fresher than the atlas.
    from .measure import metrics_path

    loc: dict[str, float] = {}
    measured = metrics_path(args.file)
    if measured.is_file():
        data = json.loads(measured.read_text(encoding="utf-8"))
        for eid, entry in (data.get("entities") or {}).items():
            value = (entry.get("metrics") or {}).get("loc")
            if isinstance(value, int | float):
                loc[eid] = value
    overlay = build_overlay(
        atlas,
        logs,
        min_shared=args.min_shared,
        min_degree=args.min_degree,
        max_files=args.max_files,
        loc=loc,
        names=not args.counts_only,
        # Fixed "now" for reproducible examples and tests.
        now=datetime.fromisoformat(os.environ["CODEATLAS_NOW"])
        if os.environ.get("CODEATLAS_NOW")
        else None,
    )
    out = Path(args.out) if args.out else overlay_path(args.file)
    out.write_text(render_overlay(overlay), encoding="utf-8")
    hidden = sum(1 for c in overlay.couplings if not c.linked)
    print(
        f"wrote {out}: {len(overlay.entities)} entities with history, "
        f"{len(overlay.couplings)} couplings ({hidden} with no link in the code)."
    )
    return 0


def cmd_export(args: argparse.Namespace) -> int:
    from .textexport import EXPORTERS, ExportOptions

    text = EXPORTERS[args.format](
        _load(args.file), ExportOptions(depth=args.depth, flow=args.flow, entity=args.entity)
    )
    if args.out:
        Path(args.out).write_text(text, encoding="utf-8")
        print(f"wrote {args.out}")
    else:
        sys.stdout.write(text)
    return 0


def cmd_team(args: argparse.Namespace) -> int:
    from .coverage import source_files
    from .team import apply
    from .team.resolve import who

    try:
        doc = json.loads(Path(args.file).read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise SystemExit(f"{args.file}: {exc}") from exc
    if args.action == "who":
        if not args.query:
            raise SystemExit("team who needs a path or an entity id.")
        answer = who(doc, args.query, args.source)
        print(json.dumps(answer.to_dict(), indent=2) if args.format == "json" else answer.text())
        return 0 if answer.teams else 1
    roots = _work_roots(args)
    if not roots:
        raise SystemExit("team apply needs --root <source-id>=<path> (or --work) for each source.")
    files: dict[str, list[str]] = {}
    for source in doc.get("sources", []):
        root = roots.get(source["id"])
        if root is not None:
            files[source["id"]] = source_files(
                root, source.get("ignore", []), source.get("x-include", [])
            )
    report = apply(doc, roots, files)
    out = Path(args.out) if args.out else Path(args.file)
    out.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
    print("\n".join(report.lines()))
    print(f"wrote {out}")
    return 1 if report.problems else 0


def cmd_view(args: argparse.Namespace) -> int:
    from .viewer import ViewOptions, serve

    return serve(
        ViewOptions(
            atlas=Path(args.file),
            roots=_work_roots(args),
            packs=[Path(p) for p in args.pack or []],
            plugins=[Path(p) for p in args.plugin],
            port=args.port,
            open_browser=not args.no_open,
            viewer_dir=Path(args.viewer_dir) if args.viewer_dir else None,
            editor=args.editor,
            live=args.live,
            live_config=Path(args.live_config) if args.live_config else None,
            demo=args.demo,
            otlp_port=args.otlp_port,
        )
    )


def cmd_demo(args: argparse.Namespace) -> int:
    from .demo import run_demo

    return run_demo(
        roots=_roots(args.root),
        port=args.port,
        open_browser=not args.no_open,
        live=not args.no_live,
        viewer_dir=Path(args.viewer_dir) if args.viewer_dir else None,
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="codeatlas", description=__doc__)
    parser.add_argument(
        "--version", action="version", version=f"codeatlas {__version__} (atlas {ATLAS_VERSION})"
    )
    sub = parser.add_subparsers(dest="command", required=True)

    def packs(p: argparse.ArgumentParser) -> None:
        p.add_argument("--pack", action="append", metavar="DIR", help="Load an extra pack folder.")

    v = sub.add_parser(
        "validate", help="Check atlas and overlay files against the schema and vocabulary."
    )
    v.add_argument("files", nargs="+", type=Path)
    v.add_argument("--format", choices=("text", "json"), default="text")
    v.add_argument("--strict", action="store_true", help="Exit 2 if there are warnings.")
    v.add_argument("--verbose", "-v", action="store_true", help="Also show info-level findings.")
    v.add_argument("--check-sources", action="store_true", help="Check that paths and lines exist.")
    v.add_argument("--root", action="append", default=[], metavar="ID=PATH")
    v.add_argument("--follow", action="store_true", help="Also validate linked child atlases.")
    v.add_argument(
        "--overlay",
        action="store_true",
        help="Read the files as overlays. Files named *.overlay.json always are.",
    )
    v.add_argument(
        "--atlas",
        type=Path,
        help="Check an overlay's entity ids against this atlas. Defaults to the one beside it.",
    )
    packs(v)
    v.set_defaults(func=cmd_validate)

    c = sub.add_parser("coverage", help="List source files that no entity accounts for.")
    c.add_argument("file", type=Path)
    c.add_argument("--root", action="append", default=[], metavar="ID=PATH", required=True)
    c.add_argument("--format", choices=("text", "json"), default="text")
    c.add_argument("--limit", type=int, default=25, help="Uncovered files to list per source.")
    c.add_argument("--all", action="store_true", help="List every uncovered file.")
    c.add_argument("--fail-under", type=float, metavar="PERCENT")
    c.set_defaults(func=cmd_coverage)

    s = sub.add_parser("schema", help="Export the JSON Schema from the models.")
    s.add_argument("action", nargs="?", choices=("export",), default="export",
                   help="What to do. Only `export`, the default.")  # fmt: skip
    s.add_argument(
        "--document",
        action="append",
        choices=sorted(DOCUMENTS),
        help="Which schema. Repeatable. Defaults to every one (to atlas with --out).",
    )
    s.add_argument("--out", help="Target file. Defaults to schema/<document>/v<minor>/ in the cwd.")
    s.add_argument("--check", action="store_true", help="Fail if a committed schema is stale.")
    s.set_defaults(func=cmd_schema)

    sh = sub.add_parser("shapes", help="List the shape vocabulary.")
    sh.add_argument("action", choices=("list",))
    sh.add_argument("--format", choices=("text", "json"), default="text")
    packs(sh)
    sh.set_defaults(func=cmd_shapes)

    d = sub.add_parser("docs", help="Generate the vocabulary reference from the loaded packs.")
    d.add_argument("action", choices=("vocabulary",))
    d.add_argument("--out", help="Target file. Prints to stdout by default.")
    d.add_argument(
        "--check",
        action="store_true",
        help="Fail if the committed reference is stale. Checks docs/vocabulary.md by default.",
    )
    packs(d)
    d.set_defaults(func=cmd_docs)

    vo = sub.add_parser("vocab", help="Export the loaded vocabulary as one JSON file.")
    vo.add_argument("action", choices=("export",))
    vo.add_argument("--out")
    packs(vo)
    vo.set_defaults(func=cmd_vocab)

    r = sub.add_parser("resolve", help="Print the resolved shape and params of every thing.")
    r.add_argument("file", type=Path)
    packs(r)
    r.set_defaults(func=cmd_resolve)

    w = sub.add_parser("view", help="Open an atlas in the 3D viewer, served on localhost.")
    w.add_argument("file", type=Path)
    w.add_argument("--root", action="append", default=[], metavar="ID=PATH")
    w.add_argument("--work", metavar="WORKDIR", help="Take local roots from a work folder.")
    w.add_argument("--plugin", action="append", default=[], metavar="FILE.js")
    w.add_argument("--port", type=int, default=0, help="Defaults to a free port.")
    w.add_argument("--no-open", action="store_true", help="Do not open a browser.")
    w.add_argument("--viewer-dir", help="Folder holding the built viewer. Found by default.")
    w.add_argument(
        "--editor",
        default="code -g {path}:{line}",
        help="Command that opens a file at a line. Uses {path} and {line}.",
    )
    w.add_argument(
        "--live", action="store_true", help="Show live traces, logs and errors (see docs/live.md)."
    )
    w.add_argument(
        "--live-config",
        metavar="FILE",
        help="The live file. Defaults to <name>.live.json beside the atlas.",
    )
    w.add_argument(
        "--demo",
        action="store_true",
        help="Live mode with made-up traffic along the atlas's flows.",
    )
    w.add_argument(
        "--otlp-port",
        type=int,
        metavar="PORT",
        help="Port for the OTLP receiver (default 4318, 0 for none).",
    )
    packs(w)
    w.set_defaults(func=cmd_view)

    dm = sub.add_parser(
        "demo", help="Open the bundled showcase atlas in the 3D viewer. Needs no files."
    )
    dm.add_argument("--port", type=int, default=0, help="Defaults to a free port.")
    dm.add_argument("--no-open", action="store_true", help="Do not open a browser.")
    dm.add_argument("--no-live", action="store_true", help="No made-up live traffic on the map.")
    dm.add_argument(
        "--root",
        action="append",
        default=[],
        metavar="ID=PATH",
        help="Where a source's files are, for the source preview. Found in a checkout.",
    )
    dm.add_argument("--viewer-dir", help="Folder holding the built viewer. Found by default.")
    dm.set_defaults(func=cmd_demo)

    he = sub.add_parser(
        "health", help="Find dependency cycles, wrong-way layer links and broken constraints."
    )
    he.add_argument("file", type=Path)
    he.add_argument("--format", choices=("text", "json"), default="text")
    he.add_argument("--fail", action="store_true", help="Exit 1 if anything is found.")
    he.set_defaults(func=cmd_health)

    me = sub.add_parser(
        "metrics",
        help="Measure files (lines, complexity, TODOs, symbols, tests) into an overlay file.",
    )
    me.add_argument("file", type=Path)
    me.add_argument("--root", action="append", default=[], metavar="ID=PATH")
    me.add_argument("--work", metavar="WORKDIR", help="Take local roots from a work folder.")
    me.add_argument("--out", help="Defaults to <name>.metrics.overlay.json beside the atlas.")
    me.set_defaults(func=cmd_metrics)

    hi = sub.add_parser(
        "history", help="Mine git for hotspots and change coupling, into an overlay file."
    )
    hi.add_argument("file", type=Path)
    hi.add_argument("--root", action="append", default=[], metavar="ID=PATH")
    hi.add_argument("--work", metavar="WORKDIR", help="Take local roots from a work folder.")
    hi.add_argument("--out", help="Defaults to <name>.overlay.json beside the atlas.")
    hi.add_argument("--commits", type=int, default=2000, help="How far back to read, per source.")
    hi.add_argument(
        "--counts-only",
        action="store_true",
        help="Leave author names out (for an overlay you will share). Counts and shares stay.",
    )
    hi.add_argument(
        "--min-shared", type=int, default=3, help="Fewest shared commits for a coupling."
    )
    hi.add_argument(
        "--min-degree", type=float, default=0.3, help="Smallest share of the rarer one's commits."
    )
    hi.add_argument(
        "--max-files", type=int, default=30, help="Ignore commits touching more files than this."
    )
    hi.set_defaults(func=cmd_history)

    tm = sub.add_parser(
        "team",
        help="Fold CODEOWNERS and .codeatlas/team.toml into an atlas, or ask who owns a path.",
    )
    tm.add_argument("action", choices=("apply", "who"))
    tm.add_argument("file", type=Path)
    tm.add_argument("query", nargs="?", help="For who: an entity id or a path in a source.")
    tm.add_argument("--source", help="For who: the source the path is in.")
    tm.add_argument("--root", action="append", default=[], metavar="ID=PATH")
    tm.add_argument("--work", metavar="WORKDIR", help="Take local roots from a work folder.")
    tm.add_argument("--out", help="For apply: write here instead of over the atlas.")
    tm.add_argument("--format", choices=("text", "json"), default="text")
    tm.set_defaults(func=cmd_team)

    from .textexport import EXPORTERS

    ex = sub.add_parser(
        "export", help="Write a text diagram (Mermaid or Structurizr) from an atlas."
    )
    ex.add_argument("file", type=Path)
    ex.add_argument("--format", choices=sorted(EXPORTERS), default="mermaid")
    ex.add_argument("--depth", type=int, default=2, help="Levels below the roots to draw.")
    ex.add_argument("--flow", help="Flow id, for mermaid-flow.")
    ex.add_argument("--entity", help="Entity id, for mermaid-lifecycle.")
    ex.add_argument("--out")
    ex.set_defaults(func=cmd_export)

    from .evaluate.cli import register as register_eval
    from .explore.cli import register as register_explore
    from .live.cli import register as register_live
    from .skill.cli import register as register_skill

    register_explore(sub, _roots, _registry)
    register_live(sub)
    register_skill(sub)
    register_eval(sub, _roots, _registry)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    sys.exit(main())
