"""The exploration commands: ``init``, ``survey``, ``refs``, ``cite``, ``cite-migrate``,
``guide``, ``assemble``, ``outline`` and ``check``."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import TYPE_CHECKING, Any

from ..files import STANDARD_IGNORE
from ..ownership import Owners
from .assemble import AssembleError, assemble
from .canonical import CanonReport
from .check import run_check
from .cite import CiteError, find_lines
from .ecosystems import ecosystems
from .fragments import merge_fragments, read_fragments
from .gates import Thresholds
from .lazy.cli import register as register_lazy
from .outline import outline
from .propose import enrich_atlas, propose_workspace
from .refs import Ref, by_folder, fold
from .rerun import CarryReport, git_reader, migrate_citations, rename_map, seed_sources
from .survey import summary, survey_source
from .surveytext import View, sections, select
from .surveytext import render as render_survey
from .workspace import Workspace

if TYPE_CHECKING:
    from ..commands import CliContext

SOURCES_FRAGMENT = "00-sources.json"


def _survey_json(result: dict[str, Any], args: argparse.Namespace) -> dict[str, Any]:
    """The JSON survey: complete, unless sections or filters were asked for."""
    if not (args.section or args.under or args.kind):
        return result
    view = View(sections=tuple(args.section or ()), under=args.under, kinds=tuple(args.kind or ()))
    return select(result, view)


def _merged(work: Workspace) -> dict[str, Any]:
    fragments, _ = work.read_fragments()
    return merge_fragments(fragments)[0]


def _refs_text(
    source: str, refs: list[Ref], doc: dict[str, Any], depth: int, include_linked: bool = False
) -> str:
    candidates, orphans = fold(refs, doc, source)
    if not any(e.get("source") for e in doc.get("entities", [])):
        out = [f"# {source}: {len(refs)} file pairs. No entities yet, so summed by folder."]
        out += [f"  {a} -> {b}  x{n}" for a, b, n in by_folder(refs, depth)[:60]]
        return "\n".join(out) + "\n"
    new = [c for c in candidates if not c.have]
    shown = candidates if include_linked else new
    out = [
        f"# {source}: {len(refs)} file pairs give {len(candidates)} links between your entities, "
        f"{len(new)} of them not in your fragments yet.",
        "# basis path = the line spells the target out. basis name = matched by a declared name:",
        "# open one before you rely on it. Keep, drop or re-kind each. Then paste into a fragment.",
    ]
    if include_linked:
        out.append("# Every candidate is listed. Those already in your fragments say x-linked.")
    out += ["", json.dumps({"relationships": [c.to_relationship(source) for c in shown]}, indent=2)]
    if len(candidates) > len(new) and not include_linked:
        out += ["", "## Already linked (--include-linked prints them in full)"]
        out += [f"  {c.from_} -> {c.to}  x{c.count}" for c in candidates if c.have]
    if orphans:
        owners = Owners(doc.get("entities", []), source, catch_all=False)
        out += ["", f"## {len(orphans)} referenced files no entity accounts for"]
        for path in orphans[:30]:
            cited = owners.cited_by(path)
            also = (
                f"  (lines cited by {', '.join(cited)}: a citation, not a claim)" if cited else ""
            )
            out.append(f"  {path}{also}")
    return "\n".join(out) + "\n"


def _brief(guide: str) -> str:
    """A field guide's opening and its ``Links`` and ``Traps`` sections: what a run most
    often gets wrong, without the rest (a run with 24 ecosystems read 80 KB of guides)."""
    keep: list[str] = []
    taking = True
    for line in guide.splitlines():
        if line.startswith("## "):
            taking = line[3:].lower().startswith(("links", "traps"))
        if taking:
            keep.append(line)
    return "\n".join(keep) + "\n"


def _source_entry(source_id: str, result: dict[str, Any]) -> dict[str, Any]:
    git = result["git"]
    entry: dict[str, Any] = {"id": source_id, "kind": "git" if git["revision"] else "dir"}
    for key in ("url", "revision", "url_template"):
        if git[key]:
            entry[key] = git[key]
    return {**entry, "ignore": list(STANDARD_IGNORE), "depth": "package"}


def register(sub: Any, ctx: CliContext) -> None:
    """Add the exploration commands to the ``codeatlas`` parser."""

    def cmd_init(args: argparse.Namespace) -> int:
        roots = ctx.roots(args.root)
        if not roots:
            raise SystemExit("Pass at least one --root <source-id>=<folder>.")
        if args.from_ and args.previous:
            raise SystemExit("--from already sets the previous atlas. Pass one of the two.")
        earlier = args.from_ or args.previous
        old: dict[str, Any] = {}
        if args.from_:
            try:
                old = json.loads(Path(args.from_).read_text(encoding="utf-8"))
            except (OSError, ValueError) as exc:
                raise SystemExit(f"Cannot read the old atlas {args.from_}: {exc}") from exc
        work = Workspace(
            path=Path(args.workdir),
            title=args.title or (old.get("meta") or {}).get("title") or Path(args.workdir).name,
            roots={k: v.resolve() for k, v in roots.items()},
            previous=Path(earlier).resolve() if earlier else None,
            simulate=not args.no_sim,
            ids=args.ids,
        )
        work.save()
        kept = {s.get("id"): s for s in old.get("sources", [])}
        fresh: dict[str, dict[str, Any]] = {}
        for source_id, root in work.roots.items():
            before = kept.get(source_id, {})
            ignore = before.get("ignore", STANDARD_IGNORE)
            result = survey_source(source_id, root, ignore=ignore,
                                   include=before.get("x-include"))  # fmt: skip
            work.survey_file(source_id).write_text(json.dumps(result) + "\n", encoding="utf-8")
            fresh[source_id] = _source_entry(source_id, result)
            print(
                f"{source_id}: {result['totals']['files']} files, {result['totals']['loc']} lines"
            )
        sources = seed_sources(old, fresh) if old else list(fresh.values())
        target = work.fragments_dir / SOURCES_FRAGMENT
        if target.exists() and not args.force:
            print(f"Kept the existing {target}")
        else:
            target.write_text(json.dumps({"sources": sources}, indent=2) + "\n", encoding="utf-8")
            also = " with the old atlas's names, ignores, depth and commands" if old else ""
            print(f"Wrote {target}{also}")
        if old:
            renames = rename_map(old)
            if renames and not args.prefix_ids:
                print(
                    f"Kept every old id as it is, so saved layouts and links still work. "
                    f"{len(renames)} lack a source prefix; run init again with --prefix-ids "
                    f"to write renames.json, which prefixes them."
                )
            elif renames and (args.force or not work.renames_file.exists()):
                work.renames_file.write_text(
                    json.dumps({"rename": renames}, indent=2) + "\n", encoding="utf-8"
                )
                print(
                    f"{len(renames)} old ids have no source prefix. {work.renames_file} maps each "
                    f"to a prefixed one, and assemble applies it to every fragment: write either "
                    f"id. Delete an entry to keep that old id."
                )
            print(
                f"Next: codeatlas outline {args.from_} for the old ids, and "
                f"codeatlas cite-migrate {work.path} --from {args.from_} once you have "
                f"copied old citations into fragments."
            )
        print(
            "Simulated traffic: "
            + (
                "on. Each assemble also writes <name>.sim.json beside the atlas, so the map can "
                "show made-up live traffic before anything is connected (init --no-sim: off)."
                if work.simulate
                else "off (--no-sim)."
            )
        )
        print(f"Work folder ready: {work.path}. Next: codeatlas survey {work.path}")
        return 0

    def cmd_cite_migrate(args: argparse.Namespace) -> int:
        work = Workspace.load(args.workdir)
        try:
            old = json.loads(Path(args.from_).read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise SystemExit(f"Cannot read the old atlas {args.from_}: {exc}") from exc
        revisions = {str(s["id"]): str(s["revision"]) for s in old.get("sources", [])
                     if s.get("id") and s.get("revision")}  # fmt: skip
        fragments, problems = read_fragments(work.fragment_files())
        for problem in problems:
            print(f"skipped {problem}", file=sys.stderr)
        before = {name: json.dumps(data, sort_keys=True) for name, data in fragments}
        result = migrate_citations(fragments, revisions, work.roots, git_reader(work.roots))
        for change in result.changes:
            print(change.format())
        changed = [(n, d) for n, d in fragments if json.dumps(d, sort_keys=True) != before[n]]
        lost = sum(1 for c in result.changes if c.what != "moved")
        print(
            f"{len(result.moved)} citations moved, {result.unchanged} still in place, "
            f"{lost} to check by hand (lost: the text is gone; unknown: no old text to look for)."
        )
        if args.write:
            for name, data in changed:
                file = work.fragments_dir / name
                file.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
            print(f"Rewrote {len(changed)} fragment(s).")
        elif changed:
            print(f"Nothing written. Run again with --write to update {len(changed)} fragment(s).")
        return 0

    def cmd_survey(args: argparse.Namespace) -> int:
        work = Workspace.load(args.workdir) if args.workdir else None
        roots = {**(work.roots if work else {}), **ctx.roots(args.root)}
        if args.source:
            roots = {k: v for k, v in roots.items() if k in args.source}
        if not roots:
            raise SystemExit(
                "Nothing to survey. Pass a work folder or --root <source-id>=<folder>."
            )
        ignore: dict[str, list[str]] = {}
        include: dict[str, list[str]] = {}
        if work:
            sources = _merged(work).get("sources", [])
            ignore = {s.get("id"): s.get("ignore", []) for s in sources}
            include = {s.get("id"): s.get("include", []) for s in sources}
        results = []
        for source_id, root in roots.items():
            result = survey_source(source_id, root, ignore=ignore.get(source_id),
                                   include=include.get(source_id), depth=args.depth)  # fmt: skip
            if work:
                work.survey_file(source_id).write_text(json.dumps(result) + "\n", encoding="utf-8")
            results.append(result if args.files else summary(result))
        if args.format == "json":
            results = [_survey_json(r, args) for r in results]
            print(json.dumps(results if len(results) != 1 else results[0], indent=2))
            return 0
        for result in results:
            source_id = result["source"]
            again = (
                f"codeatlas survey {args.workdir} --source {source_id}"
                if work and source_id in work.roots
                else f"codeatlas survey --root {source_id}={roots[source_id]}"
            )
            view = View(limit=args.limit, full=args.full, sections=tuple(args.section or ()),
                        under=args.under, kinds=tuple(args.kind or ()), command=again)  # fmt: skip
            print(render_survey(result, view))
        return 0

    def cmd_assemble(args: argparse.Namespace) -> int:
        work = Workspace.load(args.workdir)
        team: list[str] = []
        carry = CarryReport()
        canon = CanonReport()
        filled: dict[str, int] = {}
        try:
            doc = assemble(work, model=args.model, profile=args.profile,
                           default_stylesheet=not args.no_default_styles,
                           only_source=args.source, team_report=team,
                           keep_ids=args.keep_ids, carry_report=carry,
                           ids=args.ids, canon_report=canon, enrich_report=filled)  # fmt: skip
        except AssembleError as exc:
            print(f"Could not assemble:\n{exc}", file=sys.stderr)
            return 1
        out = Path(args.out) if args.out else work.path / "atlas.json"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
        if work.simulate:
            from ..live.sim import refresh_profile

            done, where = refresh_profile(out, doc)
            print(f"sim: {done} {where} (simulated traffic; tune it in the viewer's Live bar)")
        counts = ", ".join(
            f"{len(doc.get(k, []))} {k}"
            for k in ("entities", "relationships", "groups", "flows", "stories")
        )
        for line in team:
            print(f"team: {line}")
        if filled:
            print("enrich: filled " + ", ".join(f"{k}={v}" for k, v in sorted(filled.items()))
                  + " (missing roles, triggers, engines, protocols; never your own values)")
        for line in canon.lines():
            print(f"canon: {line}")
        for line in carry.lines():
            print(f"carry: {line}")
        print(f"Wrote {out}: {counts}. Next: codeatlas check {out} --work {work.path}")
        return 0

    def cmd_scaffold(args: argparse.Namespace) -> int:
        from .scaffold import FRAGMENT, write_scaffold

        work = Workspace.load(args.workdir)
        sources = args.source or sorted(work.roots)
        for source_id in sources:
            target = work.fragments_dir / FRAGMENT.format(source=source_id)
            if target.exists() and not args.force:
                print(f"Kept {target}: it is the run's to edit now (--force writes it again).")
                continue
            try:
                written, scaffold = write_scaffold(work, source_id)
            except FileNotFoundError as exc:
                raise SystemExit(str(exc)) from exc
            kinds: dict[str, int] = {}
            for rel in scaffold.relationships:
                kinds[rel["kind"]] = kinds.get(rel["kind"], 0) + 1
            parts = sum(1 for e in scaffold.entities if e["kind"] != "cluster")
            print(
                f"{source_id}: {parts} parts, {len(scaffold.regions)} regions, "
                f"{len(scaffold.relationships)} links ("
                + ", ".join(f"{n} {k}" for k, n in sorted(kinds.items()))
                + f"), {len(scaffold.landmarks)} landmarks, {len(scaffold.starts)} flow starts"
            )
            for rid, members in scaffold.regions.items():
                print(f"  {rid}: {', '.join(m.split('/', 1)[-1] for m in members)}")
            print(f"Wrote {written} and {work.path / 'scaffold.json'}")
        return 0

    def cmd_regions(args: argparse.Namespace) -> int:
        from .regionnames import names_for, read_names, write_names

        work = Workspace.load(args.workdir)
        report_file = work.path / "scaffold.json"
        if not report_file.is_file():
            raise SystemExit(f"No scaffold yet. Run: codeatlas scaffold {work.path}")
        report = json.loads(report_file.read_text(encoding="utf-8"))
        regions = {rid: members for rep in report.values()
                   for rid, members in (rep.get("regions") or {}).items()}  # fmt: skip
        rule = {rid: name for rep in report.values()
                for rid, name in (rep.get("region_names") or {}).items()}  # fmt: skip
        stored = read_names(work)
        for pair in args.name or []:
            rid, sep, name = pair.partition("=")
            if not sep or rid not in regions:
                raise SystemExit(f"--name wants ID=NAME with an id from: {', '.join(regions)}")
            if name.strip():
                stored[rid] = {"name": name.strip(), "members": regions[rid]}
            else:
                stored.pop(rid, None)  # an empty name goes back to the scaffold's
        if args.name:
            write_names(work, stored)
        person = names_for(work, regions)
        for rid, members in sorted(regions.items(), key=lambda r: ("/zone-" not in r[0], r[0])):
            name = person.get(rid) or rule.get(rid) or ""
            mark = "  (yours)" if rid in person else ""
            print(f"{rid:<24} {name}{mark}")
            print(f"    {', '.join(m.split('/', 1)[-1] for m in members)}")
        if args.name:
            print(f"Saved in {work.path / 'regions.json'}. Run assemble to put them on the map.")
        return 0

    def cmd_propose(args: argparse.Namespace) -> int:
        work = Workspace.load(args.workdir)
        bundle = propose_workspace(work, only=args.only or None)
        out = Path(args.out) if args.out else work.path / "proposed.json"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(bundle, indent=2) + "\n", encoding="utf-8")
        if args.format == "json":
            print(json.dumps(bundle, indent=2))
        else:
            applied = bundle.get("applied", {})
            parts = ", ".join(f"{k}={v}" for k, v in sorted(applied.items())) or "nothing new"
            print(
                f"Wrote {out}: {len(bundle['entities'])} entities, "
                f"{len(bundle['relationships'])} relationships ({parts})."
            )
        return 0

    def cmd_enrich(args: argparse.Namespace) -> int:
        target = Path(args.target)
        work = Workspace.load(target) if target.is_dir() else (
            Workspace.load(args.work) if args.work else None
        )
        atlas_file = (target / "atlas.json") if target.is_dir() else target
        if target.is_dir() and not atlas_file.is_file():
            doc = assemble(work)  # type: ignore[arg-type]
        else:
            try:
                doc = json.loads(atlas_file.read_text(encoding="utf-8"))
            except (OSError, ValueError) as exc:
                raise SystemExit(f"Cannot read {atlas_file}: {exc}") from exc
        enriched, counts = enrich_atlas(doc, workspace=work, roots=ctx.work_roots(args))
        dest = Path(args.out) if args.out else (atlas_file if args.write else None)
        if dest is not None:
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(json.dumps(enriched, indent=2) + "\n", encoding="utf-8")
        if args.format == "json" and dest is None:
            print(json.dumps(enriched, indent=2))
        else:
            summary = ", ".join(f"{k}={v}" for k, v in sorted(counts.items())) or "no updates"
            where = f"Wrote {dest}" if dest is not None else "Dry run"
            print(f"{where}: {summary}.")
        return 0

    def cmd_outline(args: argparse.Namespace) -> int:
        target = Path(args.target)
        if target.is_dir():
            fragments, _ = Workspace.load(target).read_fragments()
            doc, _ = merge_fragments(fragments)
        else:
            doc = json.loads(target.read_text(encoding="utf-8"))
        print(outline(doc), end="")
        return 0

    def cmd_check(args: argparse.Namespace) -> int:
        thresholds = Thresholds(min_coverage=args.min_coverage, min_evidence=args.min_evidence)
        surveys: dict[str, dict[str, Any]] = {}
        proposed: dict[str, Path] = {}
        scaffold: dict[str, Any] = {}
        if args.work:
            work = Workspace.load(args.work)
            surveys = {sid: s for sid in work.roots if (s := work.read_survey(sid))}
            proposed = work.proposed_files()
            scaffold_file = work.path / "scaffold.json"
            if scaffold_file.is_file():
                scaffold = json.loads(scaffold_file.read_text(encoding="utf-8"))
        result = run_check(args.file, roots=ctx.work_roots(args),
                           registry=ctx.registry(args), thresholds=thresholds,
                           surveys=surveys, proposed=proposed, scaffold=scaffold)  # fmt: skip
        if args.format == "json":
            print(json.dumps(result.to_dict(), indent=2))
        else:
            print(result.format(verbose=args.verbose))
        return 0 if result.ok else 1

    def cmd_refs(args: argparse.Namespace) -> int:
        work = Workspace.load(args.workdir)
        doc = _merged(work)
        for source_id in args.source or list(work.roots):
            survey = work.read_survey(source_id)
            if survey is None:
                raise SystemExit(f"No survey for '{source_id}'. Run: codeatlas survey {work.path}")
            refs = [Ref.from_row(row) for row in survey.get("references", [])]
            if args.format == "json":
                candidates, orphans = fold(refs, doc, source_id)
                data = {
                    "source": source_id,
                    "relationships": [
                        c.to_relationship(source_id)
                        for c in candidates
                        if args.include_linked or not c.have
                    ],
                    "already_linked": [[c.from_, c.to, c.count] for c in candidates if c.have],
                    "unowned": orphans,
                    "by_folder": by_folder(refs, args.depth),
                }
                print(json.dumps(data, indent=2))
            else:
                print(_refs_text(source_id, refs, doc, args.depth, args.include_linked), end="")
        return 0

    def cmd_edges(args: argparse.Namespace) -> int:
        from .edges import compare, parse

        target = Path(args.target)
        if target.is_dir():
            doc = _merged(Workspace.load(target))
        else:
            doc = json.loads(target.read_text(encoding="utf-8"))
        pairs, problems = parse(Path(args.expect).read_text(encoding="utf-8"))
        for problem in problems:
            print(f"{args.expect}: {problem}", file=sys.stderr)
        if not pairs:
            print(f"{args.expect}: no `from -> to` pairs.", file=sys.stderr)
            return 1
        report = compare(doc, pairs)
        print(report.text())
        return 0 if report.ok and not problems else 1

    def cmd_cite(args: argparse.Namespace) -> int:
        found = ctx.work_roots(args)
        if args.source not in found:
            raise SystemExit(f"No folder for source '{args.source}'. Pass --work or --root.")
        file = found[args.source] / args.path
        try:
            text = file.read_text(encoding="utf-8", errors="replace")
            start, end = find_lines(text, args.phrase, until=args.until, after=args.after,
                                    nth=args.nth)  # fmt: skip
        except OSError as exc:
            raise SystemExit(f"Cannot read {file}: {exc}") from exc
        except CiteError as exc:
            print(f"{args.path}: {exc}", file=sys.stderr)
            return 1
        print(json.dumps({"source": args.source, "path": args.path, "lines": [start, end]}))
        return 0

    def cmd_guide(args: argparse.Namespace) -> int:
        packs = ecosystems()
        if not args.name:
            for name, pack in sorted(packs.items()):
                mark = "guide" if pack.guide else "     "
                print(f"{name:<10} {mark}  {pack.description}")
            return 0
        asked = [args.name, *(args.more or [])]
        names = [n for n in asked if packs.get(n) is not None and packs[n].guide is not None]
        missing = [n for n in asked if n not in names]
        if missing:
            have = ", ".join(sorted(n for n, p in packs.items() if p.guide))
            if not names:
                raise SystemExit(
                    f"No field guide named '{missing[0]}'. There are guides for: {have}."
                )
            # Some exist: print those, and say which were skipped (the survey lists the guides).
            print(f"No field guide for {', '.join(missing)}: skipped. The survey's `Field guides` "
                  "section lists the ones that apply.", file=sys.stderr)  # fmt: skip
        for name in names:
            text = packs[name].guide.read_text(encoding="utf-8")  # type: ignore[union-attr]
            print(_brief(text) if args.brief else text, end="" if text.endswith("\n") else "\n")
        return 0

    def roots(p: argparse.ArgumentParser) -> None:
        p.add_argument("--root", action="append", default=[], metavar="ID=PATH")

    i = sub.add_parser("init", help="Create a work folder for exploring one or more sources.")
    i.add_argument("workdir")
    i.add_argument("--title", help="The atlas title. Defaults to the folder name.")
    i.add_argument("--previous", metavar="FILE", help="An earlier atlas whose ids to keep.")
    i.add_argument(
        "--from", dest="from_", metavar="FILE",
        help="An earlier atlas to run again from: keeps its ids (as --previous), its sources' "
        "names, ignores, depth and commands.",
    )  # fmt: skip
    i.add_argument(
        "--prefix-ids", action="store_true",
        help="With --from: write renames.json, giving each old id that lacks a source prefix "
        "a prefixed one. Saved layouts and outside links to the old ids stop matching.",
    )  # fmt: skip
    i.add_argument("--force", action="store_true", help="Rewrite the sources fragment.")
    i.add_argument(
        "--no-sim",
        action="store_true",
        help="Do not write a simulated environment (<name>.sim.json) beside the atlas.",
    )
    i.add_argument(
        "--ids", choices=("canonical", "written"), default="canonical",
        help="How assemble names entities: canonical (computed from what each one is, so two "
        "runs over the same code agree; the default) or written (as the fragments say).",
    )  # fmt: skip
    roots(i)
    i.set_defaults(func=cmd_init)

    s = sub.add_parser(
        "survey", help="Measure a source: files, lines, units, entry point candidates."
    )
    s.add_argument("workdir", nargs="?")
    s.add_argument("--source", action="append", metavar="ID", help="Only this source. Repeatable.")
    s.add_argument("--depth", type=int, default=3, help="How deep the folder table goes.")
    s.add_argument("--files", action="store_true", help="Include the per-file line counts.")
    s.add_argument("--format", choices=("text", "json"), default="text")
    s.add_argument(
        "--section", action="append", choices=sorted(sections()), metavar="NAME",
        help=f"Only this section. Repeatable. One of: {', '.join(sections())}.",
    )  # fmt: skip
    s.add_argument("--under", metavar="FOLDER", help="Only rows whose path is in this folder.")
    s.add_argument("--kind", action="append", metavar="KIND", help="Only rows of this kind.")
    s.add_argument("--full", action="store_true", help="Print every row. Text is summarised.")
    s.add_argument("--limit", type=int, default=View.limit,
                   help="Rows a long text section shows before it is summarised.")  # fmt: skip
    roots(s)
    s.set_defaults(func=cmd_survey)

    a = sub.add_parser("assemble", help="Merge a work folder's fragments into one atlas.")
    a.add_argument("workdir")
    a.add_argument("--out", "-o", help="Defaults to atlas.json in the work folder.")
    a.add_argument("--model", help="Recorded in meta.generator.")
    a.add_argument("--profile", help="Recorded in meta.generator.")
    a.add_argument("--no-default-styles", action="store_true")
    a.add_argument("--source", metavar="ID", help="Build one source alone, to check it early.")
    a.add_argument(
        "--keep-ids",
        action="store_true",
        help="With --from/--previous: keep old ids when entities match the same source paths.",
    )
    a.add_argument(
        "--ids", choices=("canonical", "written"),
        help="Overrule the work folder's id policy for this assemble (see init --ids).",
    )  # fmt: skip
    a.set_defaults(func=cmd_assemble)

    sc = sub.add_parser(
        "scaffold",
        help="Write the parts, links and regions a script can settle, as a fragment to start from.",
    )
    sc.add_argument("workdir")
    sc.add_argument("--source", action="append", metavar="ID", help="Only this source. Repeatable.")
    sc.add_argument("--force", action="store_true", help="Write the scaffold fragment again.")
    sc.set_defaults(func=cmd_scaffold)

    rg = sub.add_parser(
        "regions",
        help="List the scaffold's regions, or name them: the names are yours, not the model's.",
    )
    rg.add_argument("workdir")
    rg.add_argument(
        "--name", action="append", metavar="ID=NAME",
        help="Name a region (shop/zone-3=Checkout). Repeatable. An empty NAME goes back to "
        "the scaffold's. Names follow their members to later runs.",
    )  # fmt: skip
    rg.set_defaults(func=cmd_regions)

    pr = sub.add_parser(
        "propose",
        help="Run zero-LLM Tier-0 proposers over surveys, fragments, and source files.",
    )
    pr.add_argument("workdir")
    pr.add_argument("--only", action="append", metavar="NAME", help="Only run this proposer.")
    pr.add_argument("--out", "-o", help="Defaults to proposed.json in the work folder.")
    pr.add_argument("--format", choices=("text", "json"), default="text")
    pr.set_defaults(func=cmd_propose)

    en = sub.add_parser(
        "enrich",
        help="Deterministically fill missing roles, triggers, stores, and protocols with x-prov.",
    )
    en.add_argument("target", help="An atlas file or a work folder.")
    en.add_argument(
        "--work", metavar="WORKDIR", help="Take surveys and local roots from a work folder."
    )
    en.add_argument("--out", "-o", help="Write enriched atlas to this file.")
    en.add_argument("--write", action="store_true", help="Overwrite the target atlas in place.")
    en.add_argument("--format", choices=("text", "json"), default="text")
    roots(en)
    en.set_defaults(func=cmd_enrich)

    o = sub.add_parser("outline", help="Print every id in an atlas or work folder, compactly.")
    o.add_argument("target", help="An atlas file or a work folder.")
    o.set_defaults(func=cmd_outline)

    r = sub.add_parser(
        "refs",
        help="Imports and loads between files, lifted onto your entities as candidate links.",
    )
    r.add_argument("workdir")
    r.add_argument("--source", action="append", metavar="ID", help="Only this source. Repeatable.")
    r.add_argument("--depth", type=int, default=2, help="Folder depth, before entities exist.")
    r.add_argument("--format", choices=("text", "json"), default="text")
    r.add_argument(
        "--include-linked", action="store_true",
        help="Also print candidates your fragments already link, marked x-linked, so the "
        "output is the same whatever the fragments hold.",
    )  # fmt: skip
    r.set_defaults(func=cmd_refs)

    e = sub.add_parser(
        "edges",
        help="Compare the atlas's links with a map the repository keeps itself: a file of "
        "`from -> to` lines.",
    )
    e.add_argument("target", help="An atlas file, or a work folder.")
    e.add_argument("--expect", required=True, metavar="FILE", help="One `from -> to` per line.")
    e.set_defaults(func=cmd_edges)

    t = sub.add_parser("cite", help="Find the lines of a phrase, as a source reference.")
    t.add_argument("path", help="File path relative to the source root.")
    t.add_argument("phrase", help="Text to find. Whitespace differences are ignored.")
    t.add_argument("--source", required=True, metavar="ID")
    t.add_argument("--work", metavar="WORKDIR", help="Take local roots from a work folder.")
    t.add_argument("--until", help="End the range at this later phrase.")
    t.add_argument("--after", help="Only look after this earlier phrase.")
    t.add_argument("--nth", type=int, help="Take this match, counting from 1.")
    roots(t)
    t.set_defaults(func=cmd_cite)

    m = sub.add_parser(
        "cite-migrate",
        help="Move line citations in a work folder's fragments to where their text is now.",
    )
    m.add_argument("workdir")
    m.add_argument("--from", dest="from_", required=True, metavar="FILE",
                   help="The old atlas: its source revisions say what the lines held.")  # fmt: skip
    m.add_argument("--write", action="store_true", help="Rewrite the fragments that changed.")
    m.set_defaults(func=cmd_cite_migrate)

    g = sub.add_parser("guide", help="Print the field guide for an ecosystem, or list them.")
    g.add_argument("name", nargs="?")
    g.add_argument("more", nargs="*", help="More guides, printed one after another.")
    g.add_argument(
        "--brief", action="store_true",
        help="Only the opening, the links a pattern cannot see, and the traps.",
    )  # fmt: skip
    g.set_defaults(func=cmd_guide)

    register_lazy(sub, ctx)

    c = sub.add_parser("check", help="Say whether an atlas is finished: validation plus the gates.")
    c.add_argument("file", type=Path)
    c.add_argument("--work", metavar="WORKDIR", help="Take local roots from a work folder.")
    c.add_argument("--min-coverage", type=float, default=Thresholds.min_coverage)
    c.add_argument("--min-evidence", type=float, default=Thresholds.min_evidence)
    c.add_argument("--format", choices=("text", "json"), default="text")
    c.add_argument("--verbose", "-v", action="store_true", help="Also list info-level findings.")
    ctx.add_pack(c)
    roots(c)
    c.set_defaults(func=cmd_check)
