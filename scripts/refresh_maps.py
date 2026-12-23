"""Makes the maps CodeAtlas ships again, or checks that they still hold.

    python scripts/refresh_maps.py                          # every map whose code is here
    python scripts/refresh_maps.py otel-demo --root shop=<clone of the demo>
    python scripts/refresh_maps.py --check                  # what scripts/check.py runs

A map is written from its **fragments**: names, summaries, notes, flows and stories, each
citing the code by a quoted phrase. This script adds what can be read off the code (line
numbers, sizes, the links imports make, git history) and writes the atlas and its overlays.

``--check`` changes nothing. It fails when a phrase a fragment quotes is no longer in the code,
when the fragments changed and the atlas was not made again, when the atlas is not valid, or
when it does not say what the system is. Code that only moved is fine: links into the code go
to the commit the map was made at. ``--lines`` asks for more, for a release: every line a map
cites must be where it says today.

To ship another map, add it to :data:`MAPS`.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from codeatlas.explore.assemble import AssembleError, assemble
from codeatlas.explore.fragments import merge_fragments
from codeatlas.explore.refs import Ref, fold
from codeatlas.explore.survey import survey_source
from codeatlas.explore.workspace import Workspace
from codeatlas.history import write_history
from codeatlas.measure import write_metrics
from codeatlas.model import Atlas
from codeatlas.validate import Options, validate_file

REPO = Path(__file__).resolve().parent.parent
#: The fragment that holds the links read off imports. Written on each run, never kept.
IMPORTS = "20-imports.json"
#: How much history the overlays read.
COMMITS = 2000


@dataclass(frozen=True)
class ShippedMap:
    name: str
    #: The atlas. Its overlays go beside it.
    atlas: Path
    #: The folder of fragments, and beside it any ``team/`` proposals.
    fragments: Path
    source: str
    #: Where the mapped code is, when it is in this repository.
    root: Path | None = None
    #: Link parts whose files import each other. Off when the fragments hold every link.
    imports: bool = False
    metrics: bool = False


MAPS = {
    m.name: m
    for m in (
        ShippedMap(
            name="showcase",
            atlas=REPO / "src/codeatlas/showcase/codeatlas.atlas.json",
            fragments=REPO / "examples/showcase/work",
            source="codeatlas",
            root=REPO,
            imports=True,
            metrics=True,
        ),
        ShippedMap(
            name="otel-demo",
            atlas=REPO / "examples/otel-demo/otel-demo.atlas.json",
            fragments=REPO / "examples/otel-demo/work/fragments",
            source="shop",
        ),
    )
}


def import_links(work: Workspace, source: str) -> list[dict[str, Any]]:
    """Links between parts whose files name each other, where the fragments have none.

    A link a note or a flow names by id is kept even beside a hand-written one. A link that
    starts at tests says ``verifies``.
    """
    fragments, _ = work.read_fragments()
    doc, _ = merge_fragments(fragments)
    survey = work.read_survey(source) or {}
    refs = [Ref.from_row(row) for row in survey.get("references", [])]
    named = {r["id"] for r in doc.get("relationships", []) if "from" not in r}
    named |= {s["via"] for f in doc.get("flows", []) for s in f["steps"] if s.get("via")}
    tests = {e["id"] for e in doc["entities"] if "role:tests" in e.get("tags", [])}
    out = []
    for link in (c.to_relationship(source) for c in fold(refs, doc, source)[0]):
        if link.pop("x-linked", False) and link["id"] not in named:
            continue
        if link["from"] in tests and link["to"] not in tests and link["kind"] == "depends_on":
            link["kind"] = "verifies"
        out.append(link)
    return out


def pinned(node: Any) -> Iterator[str]:
    """Citations by line number. Those rot in silence; one by a quoted phrase moves or fails."""
    if isinstance(node, dict):
        if "path" in node and "lines" in node and "find" not in node:
            yield f"{node['path']} is cited by line number {node['lines']}. Quote it with `find`."
        for value in node.values():
            yield from pinned(value)
    elif isinstance(node, list):
        for value in node:
            yield from pinned(value)


def build(shipped: ShippedMap, root: Path, folder: Path) -> tuple[Workspace, dict[str, Any]]:
    """Assemble a map in a scratch work folder. Raises AssembleError with what no longer fits."""
    work = Workspace(folder, title=shipped.name, roots={shipped.source: root}, simulate=False)
    work.save()
    by_line: list[str] = []
    for part in sorted(shipped.fragments.glob("*.json")):
        shutil.copy2(part, work.fragments_dir / part.name)
        said = json.loads(part.read_text(encoding="utf-8"))
        by_line += [f"{part.name}: {line}" for line in pinned(said)]
    if by_line:
        raise AssembleError(by_line)
    team = shipped.fragments.parent / "team"
    if team.is_dir():
        shutil.copytree(team, work.path / "team", dirs_exist_ok=True)
    sources = work.fragments_dir / "00-sources.json"
    doc = json.loads(sources.read_text(encoding="utf-8"))
    entry = doc["sources"][0]
    survey = survey_source(
        shipped.source, root, ignore=entry.get("ignore", []), include=entry.get("include")
    )
    entry["revision"] = survey["git"]["revision"]
    sources.write_text(json.dumps(doc), encoding="utf-8")
    work.survey_file(shipped.source).write_text(json.dumps(survey), encoding="utf-8")
    if shipped.imports:
        links = {"relationships": import_links(work, shipped.source)}
        (work.fragments_dir / IMPORTS).write_text(json.dumps(links), encoding="utf-8")
    return work, assemble(work)


def refresh(shipped: ShippedMap, root: Path) -> list[str]:
    """Write the atlas and its overlays. Returns what is wrong, and then writes nothing."""
    with tempfile.TemporaryDirectory() as scratch:
        try:
            work, doc = build(shipped, root, Path(scratch) / "work")
        except AssembleError as exc:
            return str(exc).splitlines()
        made = Path(scratch) / shipped.atlas.name
        made.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
        report = validate_file(made, options=Options(roots=work.roots, check_sources=True))
        if not report.ok:
            return [d.format() for d in report.errors]
        shutil.copyfile(made, shipped.atlas)
    model = Atlas.model_validate(doc)
    # History sizes files from the metrics overlay, so that one is written first.
    if shipped.metrics:
        write_metrics(model, shipped.atlas, work.roots)
    write_history(model, shipped.atlas, work.roots, commits=COMMITS, names=False)
    counts = ", ".join(f"{len(doc.get(k, []))} {k}" for k in ("entities", "relationships", "flows"))
    print(f"{shipped.name}: {counts}, at {doc['sources'][0].get('revision')}")
    return []


#: What the code decides, not the fragments: it may differ without the map being wrong.
FROM_CODE = {"lines", "metrics", "weight", "revision", "layout", "archetype", "owners"}


def _said(item: Any) -> Any:
    """An item with only what a person or an agent wrote in it."""
    if isinstance(item, dict):
        return {
            k: _said(v)
            for k, v in item.items()
            if k not in FROM_CODE and (k == "x-quote" or not k.startswith("x-"))
        }
    return [_said(v) for v in item] if isinstance(item, list) else item


def _written(doc: dict[str, Any]) -> dict[tuple[str, str], Any]:
    """Everything an atlas says that its fragments wrote, by section and id."""
    out = {("meta", k): doc["meta"].get(k) for k in ("title", "description")}
    for section in (
        "entities",
        "relationships",
        "groups",
        "flows",
        "stories",
        "constraints",
        "homes",
        "terms",
        "guides",
    ):
        for item in doc.get(section, []):
            if "x-basis" not in item:  # a link read off an import
                out[section, item.get("id") or item["term"]] = _said(item)
    return out


def check(shipped: ShippedMap, root: Path | None, *, lines: bool = False) -> list[str]:
    """What is wrong with a shipped map, in words that say how to fix it."""
    again = f"python scripts/refresh_maps.py {shipped.name}"
    doc = json.loads(shipped.atlas.read_text(encoding="utf-8"))
    problems: list[str] = []
    if not (doc.get("meta") or {}).get("description"):
        problems.append("The map does not say what the system is (meta.description).")
    options = Options(roots={shipped.source: root}, check_sources=True) if root and lines else None
    report = validate_file(shipped.atlas, options=options or Options())
    problems += [d.format() for d in report.errors]
    if root is None:
        return problems
    with tempfile.TemporaryDirectory() as scratch:
        try:
            _, fresh = build(shipped, root, Path(scratch) / "work")
        except AssembleError as exc:
            where = shipped.fragments.relative_to(REPO).as_posix()
            return [
                *problems,
                *str(exc).splitlines(),
                f"The code these quote has changed. Fix them in {where}, then run: {again}",
            ]
    old, new = _written(doc), _written(fresh)
    changed = sorted(k for k in old.keys() | new.keys() if old.get(k) != new.get(k))
    if changed:
        names = ", ".join(ident for _, ident in changed[:8])
        more = f" and {len(changed) - 8} more" if len(changed) > 8 else ""
        problems.append(f"The fragments and the map differ on {names}{more}. Run: {again}")
    return problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("maps", nargs="*", metavar="MAP", help=f"{', '.join(MAPS)}. All of them.")
    parser.add_argument(
        "--root",
        action="append",
        default=[],
        metavar="ID=PATH",
        help="Where the code of a map that is not in this repository is.",
    )
    parser.add_argument("--check", action="store_true", help="Change nothing; say what is wrong.")
    parser.add_argument(
        "--lines",
        action="store_true",
        help="With --check: every cited line must be where the map says.",
    )
    args = parser.parse_args(argv)
    if unknown := [name for name in args.maps if name not in MAPS]:
        parser.error(f"no map called {', '.join(unknown)}. There are: {', '.join(MAPS)}")
    roots = {k: Path(v).expanduser().resolve() for k, _, v in (r.partition("=") for r in args.root)}
    failed = False
    for shipped in [MAPS[name] for name in args.maps] or MAPS.values():
        root = roots.get(shipped.source, shipped.root)
        if args.check:
            problems = check(shipped, root, lines=args.lines)
        elif root is None:
            print(f"{shipped.name}: skipped. Its code is not here: --root {shipped.source}=<path>")
            continue
        else:
            problems = refresh(shipped, root)
        for line in problems:
            print(f"{shipped.name}: {line}", file=sys.stderr)
        failed = failed or bool(problems)
        if args.check and not problems:
            print(f"{shipped.name}: ok")
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
