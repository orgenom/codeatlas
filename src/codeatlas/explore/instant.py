"""``codeatlas map .``: a map of any repository in seconds, with no model.

It runs the steps an exploration starts with, then stands in for the parts a model would do:

1. **survey** and **scaffold**, as ``init`` and ``scaffold`` do: the parts, links and regions.
2. **assemble**, which names the repository and settles ids, kinds and roles. What a team file
   says about parts of the team's own atlas is fitted to this one (:mod:`..team.fit`).
3. **words** (:mod:`.propose.words`): a sentence for each part, taken from its README,
   manifest, docstring or header comment, or a plain count when it has none.
4. **validate**, so a map that opens is a valid one.
5. **overlays**: numbers per part (``metrics``) and what changes together (``history``), which
   the viewer's Health and History views read.

Nothing is made up. There are no flows, stories or notes, because a script cannot know them,
and every sentence says in ``x-prov`` where it came from. The work folder is an ordinary one:
an agent can carry on from it, and once it has, ``codeatlas map`` opens its map and leaves the
work alone.

:func:`build_map` is the whole of it for a caller; :func:`register` is the command.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any

from .canonical import slug
from .workspace import Workspace

if TYPE_CHECKING:
    from ..commands import CliContext

#: Where the map goes, inside the repository. ``.codeatlas`` is never mapped itself.
FOLDER = Path(".codeatlas") / "map"
ATLAS = "atlas.json"
#: What this command wrote there, by digest. Anything else in the folder is somebody's work.
MADE = "map.json"
#: How far back the history overlay reads.
COMMITS = 1000


@dataclass
class MapResult:
    """A map that was built or, when an agent has worked on it, found."""

    atlas: Path
    work: Workspace
    doc: dict[str, Any]
    #: False when the work folder held more than this command writes, so it was left as it is.
    built: bool = True
    seconds: float = 0.0
    files: int = 0
    loc: int = 0
    #: One line per problem. A map with problems is written, for a look at why, and not opened.
    problems: list[str] = field(default_factory=list)
    #: What the team's files name and this map does not have, so nothing on it points there.
    unplaced: list[str] = field(default_factory=list)

    def counts(self) -> dict[str, int]:
        entities = self.doc.get("entities", [])
        holders = ("cluster", "repository", "system")
        return {
            "parts": sum(1 for e in entities if e.get("kind") not in holders),
            "regions": sum(1 for e in entities if e.get("kind") == "cluster"),
            "links": len(self.doc.get("relationships", [])),
        }


def _cache_folder(repo: Path) -> Path:
    """This user's cache, for a repository that cannot be written to."""
    from ..demo import work_folder

    mark = hashlib.sha256(str(repo).encode()).hexdigest()[:8]
    return work_folder().parent / "maps" / f"{slug(repo.name)}-{mark}"


def _writable(folder: Path) -> bool:
    """Make the folder and keep git away from it. False when it cannot be written."""
    try:
        folder.mkdir(parents=True, exist_ok=True)
        keep_out = folder / ".gitignore"
        if not keep_out.exists():
            keep_out.write_text("# Made by `codeatlas map`. Safe to delete.\n*\n", encoding="utf-8")
        return os.access(folder, os.W_OK)
    except OSError:
        return False


def _work_folder(repo: Path, chosen: Path | None) -> Path:
    """Where to build: ``chosen``, else inside the repository, else the user's cache."""
    if chosen is not None:
        chosen.mkdir(parents=True, exist_ok=True)
        return chosen
    places = (repo / FOLDER, _cache_folder(repo))
    for place in places:
        if _writable(place):
            return place
    raise SystemExit(f"Cannot write to {places[0]} or {places[1]}. Pass --work <folder>.")


def _digests(work: Workspace) -> dict[str, str]:
    return {f.name: hashlib.sha256(f.read_bytes()).hexdigest() for f in work.fragment_files()}


def _note(work: Workspace, *, building: bool) -> None:
    """Write down what this command made, so the next run can tell it from other work."""
    made = {} if building else _digests(work)
    _write(work.path / MADE, {"building": building, "fragments": made})


def worked_on(folder: Path) -> Workspace | None:
    """The work folder, when its fragments are not just what this command left there."""
    try:
        work = Workspace.load(folder)
    except (OSError, ValueError, SystemExit):
        return None
    found = _digests(work)
    try:
        made = json.loads((folder / MADE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return work if found else None
    return None if made.get("building") or found == made.get("fragments") else work


def _mark(doc: dict[str, Any], work: Workspace, surveys: dict[str, Any], title: str | None) -> None:
    """The sentences and the heading a model would have written."""
    from .propose import ProposeContext, run_proposers
    from .propose.words import DESCRIPTION_MAX, first_sentence, repository_says

    ctx = ProposeContext(doc=doc, surveys=surveys, roots=work.roots)
    run_proposers(ctx, only=("words",))
    meta = doc["meta"]
    repo = next((e for e in doc["entities"] if e.get("kind") == "repository"), {})
    meta["title"] = title or repo.get("name") or work.title
    said = repository_says(ctx, str(repo.get("id")), str(repo.get("name") or ""))
    if said is not None:
        meta.setdefault("description", first_sentence(said.text, DESCRIPTION_MAX))
        if said.path and not repo.get("source"):
            repo["source"] = [{"source": repo["id"], "path": said.path}]
    meta["generator"]["name"] = "codeatlas-map"


def _write(path: Path, data: dict[str, Any]) -> None:
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def _overlays(atlas: Path, work: Workspace, history: bool) -> None:
    """The numbers beside the map. A map without them still opens, so none of them can stop it."""
    from ..history import write_history
    from ..measure import write_metrics
    from ..model import Atlas

    model = Atlas.model_validate(json.loads(atlas.read_text(encoding="utf-8")))
    write_metrics(model, atlas, work.roots)
    if history:
        try:
            write_history(model, atlas, work.roots, commits=COMMITS)
        except (OSError, RuntimeError, ValueError, SystemExit) as exc:
            print(f"No history on the map: {exc}", file=sys.stderr)


def _found(work: Workspace) -> MapResult:
    """The map in a work folder somebody has worked on, assembled when it never was."""
    from .assemble import assemble

    atlas = work.path / ATLAS
    if atlas.is_file():
        doc = json.loads(atlas.read_text(encoding="utf-8"))
    else:
        doc = assemble(work)
        _write(atlas, doc)
    return MapResult(atlas, work, doc, built=False)


def build_map(
    repo: Path, folder: Path | None = None, *, title: str | None = None, history: bool = True
) -> MapResult:
    """Build the map of ``repo``, or find the one an agent has worked on.

    It goes in the work folder ``folder``, or in ``.codeatlas/map`` inside the repository.
    """
    from ..files import STANDARD_IGNORE
    from ..team.fit import fit
    from ..validate import Options, validate_file
    from .assemble import assemble
    from .cli import SOURCES_FRAGMENT, source_entry
    from .scaffold import write_scaffold
    from .survey import survey_source

    begun = time.monotonic()
    repo = repo.resolve()
    for place in (folder,) if folder else (repo / FOLDER, _cache_folder(repo)):
        if (work := worked_on(place)) is not None:
            return _found(work)
    source = slug(repo.name)
    survey = survey_source(source, repo, ignore=STANDARD_IGNORE)
    if not survey["totals"]["files"]:
        raise SystemExit(f"There are no files to map in {repo}.")
    folder = _work_folder(repo, folder)
    atlas = folder / ATLAS
    work = Workspace(folder, title=title or repo.name, roots={source: repo}, ids="canonical")
    work.save()
    _write(work.survey_file(source), survey)
    _note(work, building=True)
    for old in work.fragment_files():  # its own, from an earlier run
        old.unlink()
    _write(work.fragments_dir / SOURCES_FRAGMENT, {"sources": [source_entry(source, survey)]})
    write_scaffold(work, source)
    _note(work, building=False)
    doc = assemble(work)
    unplaced = fit(doc)
    _mark(doc, work, {source: survey}, title)
    _write(atlas, doc)
    report = validate_file(atlas, options=Options(roots=work.roots, check_sources=True))
    result = MapResult(atlas, work, doc, files=survey["totals"]["files"],
                       loc=survey["totals"]["loc"],
                       problems=[d.format() for d in report.errors],
                       unplaced=unplaced)  # fmt: skip
    if report.ok:
        _overlays(atlas, work, history)
    result.seconds = time.monotonic() - begun
    return result


def _shown(path: Path) -> str:
    try:
        return str(path.relative_to(Path.cwd()))
    except ValueError:
        return str(path)


def _quoted(path: str) -> str:
    return f'"{path}"' if " " in path or "(" in path else path


def _count(n: int, one: str) -> str:
    return f"{n:,} {one if n == 1 else one + 's'}"


def describe(result: MapResult) -> str:
    """What the command prints about the map."""
    n, title = result.counts(), result.doc["meta"].get("title")
    size = (f"{_count(n['parts'], 'part')} in {_count(n['regions'], 'region')}, "
            f"{_count(n['links'], 'link')}")  # fmt: skip
    where = _shown(result.work.path)
    if not result.built:
        return (
            f"{title}: {size}.\n"
            f"{where} holds more than this command writes, so the map there was opened as it is "
            f"and nothing was changed.\n"
            f"For a fresh one: codeatlas map --work <another folder>"
        )
    lines = [
        f"{title}: {size}, from {_count(result.files, 'file')} "
        f"({_count(result.loc, 'line')}).",
        f"Built in {result.seconds:.1f} s from the code alone, no AI. Saved in {where}",
        "Run the same command again after the code changes.",
        "It shows what is there and what uses what. How it behaves and why (flows, stories, "
        "notes) takes an agent:",
        "  codeatlas skill install, then ask it to map this repository.",
    ]
    if result.unplaced:
        named = ", ".join(result.unplaced[:3])
        more = f" and {len(result.unplaced) - 3} more" if len(result.unplaced) > 3 else ""
        lines.insert(2, f"The team's files name things this map does not have: {named}{more}. "
                        "Nothing on the map points to them.")  # fmt: skip
    return "\n".join(lines)


def register(sub: Any, ctx: CliContext) -> None:
    """Add ``codeatlas map``."""
    from ..cli import allow_host

    def cmd_map(args: argparse.Namespace) -> int:
        repo = Path(args.path).expanduser()
        if not repo.is_dir():
            raise SystemExit(f"{repo} is not a folder. Pass the folder that holds the code.")
        folder = Path(args.work).expanduser() if args.work else None
        print(f"Reading {repo.resolve()} ...", flush=True)
        result = build_map(repo, folder, title=args.title, history=not args.no_history)
        if result.problems:
            print("\n".join(result.problems), file=sys.stderr)
            print(f"The map is not valid, so it was not opened: {result.atlas}. This is a fault in "
                  "CodeAtlas; please report the lines above.", file=sys.stderr)  # fmt: skip
            return 1
        if args.out:
            out = Path(args.out).expanduser()
            out.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(result.atlas, out)
        print(describe(result))
        if args.no_view:
            print(f"Open it with: codeatlas map {_quoted(args.path)}")
            return 0
        from ..viewer import ViewOptions, serve

        return serve(ViewOptions(
            atlas=result.atlas, roots=result.work.roots, port=args.port,
            open_browser=not args.no_open, no_sim=not result.doc.get("flows"),
            viewer_dir=Path(args.viewer_dir) if args.viewer_dir else None,
            allowed_hosts=args.allow_host,
        ))  # fmt: skip

    p = sub.add_parser(
        "map", help="Map a repository in seconds, without AI, and open it in the viewer."
    )
    p.add_argument("path", nargs="?", default=".", help="The repository. Defaults to this folder.")
    p.add_argument("--title", help="The map's title. Defaults to the repository's own name.")
    p.add_argument("--work", metavar="WORKDIR",
                   help=f"Where to keep the map. Defaults to {FOLDER.as_posix()} in the "
                        "repository, which git is told to ignore.")  # fmt: skip
    p.add_argument("--out", metavar="FILE", help="Also write the atlas to this file.")
    p.add_argument("--no-view", action="store_true", help="Build the map and stop.")
    p.add_argument("--no-open", action="store_true", help="Serve it without opening a browser.")
    p.add_argument("--no-history", action="store_true", help="Do not read the git history.")
    p.add_argument("--port", type=int, default=0, help="Defaults to a free port.")
    p.add_argument("--viewer-dir", help="Folder holding the built viewer. Found by default.")
    allow_host(p)
    p.set_defaults(func=cmd_map)
