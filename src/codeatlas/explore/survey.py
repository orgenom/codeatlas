"""The survey: facts about a source that a script can know for certain.

File lists, line counts, languages, the revision, and what the detectors
found: build units, dependencies, guidance files and entry point candidates.
An agent reads this instead of counting things itself, and spends its effort
on what the facts mean.

Detectors propose, the agent confirms. A candidate is a line worth opening,
not a statement about the architecture.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import asdict, dataclass, field
from functools import cached_property
from pathlib import Path
from typing import Any

from ..files import STANDARD_IGNORE, Dropped, list_files, matching
from .gitinfo import read_git

#: Files larger than this are listed but never read.
MAX_READ = 2 * 1024 * 1024
#: How many files the "read first" list names before it says "and N more".
GUIDANCE_LIMIT = 25


#: The shared set every pack's entry candidates are typed with.
TRIGGER_KINDS = ("person", "request", "timer", "event", "lifecycle", "pipeline", "data")
#: The usual trigger kind for an entry's ``what``. A pack row may say otherwise.
TRIGGER_OF = {
    "script": "person", "cli": "person", "program": "lifecycle", "desktop-app": "person",
    "http-app": "lifecycle", "http-start": "lifecycle", "http-routes": "request",
    "pages": "request", "bot-commands": "person", "bot-events": "event", "bot-start": "lifecycle",
    "schedule": "timer", "queue-task": "event", "migration": "pipeline",
    "lifecycle-hook": "lifecycle",
    "background-service": "lifecycle", "ipc-server": "request", "file-watch": "data",
    "container-start": "lifecycle", "ci-workflow": "pipeline", "main-scene": "lifecycle",
    "autoload": "lifecycle", "editor-plugin": "lifecycle", "editor-script": "person",
    "engine-script": "person", "native-extension": "lifecycle", "library-load": "lifecycle",
}  # fmt: skip


@dataclass
class Unit:
    """Something that is built or installed as one thing: a project, a package."""

    kind: str
    name: str
    path: str
    manifest: str
    tech: list[str] = field(default_factory=list)
    detail: dict[str, Any] = field(default_factory=dict)
    #: True for a framework found inside a unit another pack owns. It is folded into that
    #: unit (same ``path``) and never listed on its own unless no such unit exists.
    refines: bool = False


@dataclass
class EntryPoint:
    """A place where work may start. A candidate for the agent to confirm."""

    what: str
    name: str
    path: str
    line: int | None = None
    trigger: str | None = None
    count: int = 1
    #: What kind of thing sets it off: one of ``TRIGGER_KINDS``. Filled from ``what`` if not given.
    trigger_kind: str | None = None
    #: Anything more the pack knows, in a few words: the framework, the route prefix.
    detail: str | None = None

    def __post_init__(self) -> None:
        if self.trigger_kind is None:
            self.trigger_kind = TRIGGER_OF.get(self.what)


@dataclass
class Dependency:
    """One unit naming another unit or an outside package."""

    unit: str
    on: str
    kind: str
    path: str
    line: int | None = None
    #: Anything more the pack knows, in a few words: a version range, dev-only.
    detail: str | None = None


@dataclass
class Runtime:
    """Something a deployment file says runs: a service, a container, a store."""

    kind: str
    name: str
    path: str
    line: int | None = None
    detail: dict[str, Any] = field(default_factory=dict)


@dataclass
class Literal:
    """A value two programs must agree on: a topic, a route, a variable name."""

    kind: str
    value: str
    path: str
    line: int | None = None
    #: ``producer`` or ``consumer``, when the pack can tell which end this is.
    role: str | None = None
    #: The pattern's other named groups: the method of a route, the name of a queue's exchange.
    detail: dict[str, str] = field(default_factory=dict)


@dataclass
class Table:
    """A table or collection a file defines: a migration, a model, a schema."""

    #: ``table``, ``collection`` or ``view``.
    kind: str
    name: str
    path: str
    line: int | None = None
    #: The engine or store it lives in, when the file says: ``postgres``, ``mongodb``.
    store: str | None = None
    #: The pattern's other named groups, or what detect.py knows: the model class, the schema.
    detail: dict[str, str] = field(default_factory=dict)


@dataclass
class Reference:
    """One file naming another, found by a pack's detect.py rather than a table row."""

    from_path: str
    to_path: str
    line: int
    #: ``path`` when the file spells out where the target is, ``name`` when matched by name.
    basis: str = "path"
    #: What the link is, when the pack knows: ``import``, ``include``, ``mount``, ``loads``.
    kind: str | None = None
    #: A few words for a reader: the route prefix of a mount, the scene of a load.
    label: str | None = None


@dataclass
class Guidance:
    """A file worth reading before the code, with the reason the survey thinks so."""

    path: str
    #: ``overview``, ``map``, ``rules`` or ``decision``.
    role: str
    reason: str
    score: int = 0


@dataclass
class Findings:
    units: list[Unit] = field(default_factory=list)
    entry_points: list[EntryPoint] = field(default_factory=list)
    dependencies: list[Dependency] = field(default_factory=list)
    runtime: list[Runtime] = field(default_factory=list)
    guidance: list[Guidance] = field(default_factory=list)
    literals: list[Literal] = field(default_factory=list)
    tables: list[Table] = field(default_factory=list)
    references: list[Reference] = field(default_factory=list)

    def extend(self, other: Findings) -> None:
        for name in (
            "units", "entry_points", "dependencies", "runtime", "guidance", "literals",
            "tables", "references",
        ):  # fmt: skip
            getattr(self, name).extend(getattr(other, name))


class SourceFiles:
    """The files of one source, read lazily and at most once."""

    def __init__(
        self, root: Path, ignore: list[str] | None = None, include: list[str] | None = None
    ) -> None:
        from .ecosystems import pack_ignore

        self.root = root
        listing = list_files(
            root,
            ignore=ignore or [],
            include=include or [],
            pack_ignore=lambda files: pack_ignore(files, root),
        )
        self.files: list[str] = listing.files
        #: ``git`` or ``names``: where the list came from.
        self.mode: str = listing.mode
        self.dropped: list[Dropped] = listing.dropped
        #: Files an ecosystem rule removed. Not counted, still readable (engine metadata).
        self.generated: list[str] = listing.generated
        #: Manifests the source's ``ignore`` matched and that were kept anyway.
        self.kept: list[Dropped] = listing.kept
        #: Everything, including what the source's own ``ignore`` leaves out of coverage.
        #: Documentation is usually ignored, and is still the first thing to read.
        self.all_files: list[str] = (
            list_files(root, pack_ignore=lambda files: pack_ignore(files, root)).files
            if ignore
            else self.files
        )
        self._text: dict[str, str | None] = {}
        self._folders: set[str] | None = None

    @property
    def folders(self) -> set[str]:
        """Every folder that holds a file, at any depth."""
        if self._folders is None:
            self._folders = set()
            for path in self.all_files:
                parts = path.split("/")[:-1]
                self._folders.update("/".join(parts[:n]) for n in range(1, len(parts) + 1))
        return self._folders

    def text(self, path: str) -> str | None:
        """The file's text, or None if it is binary, too large or unreadable."""
        if path not in self._text:
            self._text[path] = self._read(path)
        return self._text[path]

    def _read(self, path: str) -> str | None:
        file = self.root / path
        try:
            if file.stat().st_size > MAX_READ:
                return None
            raw = file.read_bytes()
        except OSError:
            return None
        if b"\0" in raw[:4096]:
            return None
        return raw.decode("utf-8", errors="replace")

    def lines(self, path: str) -> list[str]:
        return (self.text(path) or "").splitlines()

    def named(self, *names: str) -> list[str]:
        """Files whose base name is one of ``names`` (case-insensitive)."""
        wanted = {n.lower() for n in names}
        return [f for f in self.files if f.rsplit("/", 1)[-1].lower() in wanted]

    def with_suffix(self, *suffixes: str) -> list[str]:
        return [f for f in self.files if f.lower().endswith(suffixes)]

    @cached_property
    def loc(self) -> dict[str, int]:
        """Non-blank lines per readable text file."""
        out: dict[str, int] = {}
        for path in self.files:
            text = self.text(path)
            if text is not None:
                out[path] = sum(1 for line in text.splitlines() if line.strip())
        return out


def language_of(path: str, packs: list[Any] | None = None) -> str | None:
    """The language of a file. With ``packs`` (those present), only they may claim it."""
    from .ecosystems import language_of as lookup

    language = lookup(path, packs)
    return language.name if language else None


def role_of(path: str, packs: list[Any] | None = None) -> str | None:
    """``code``, ``data``, ``config``, ``docs``, ``markup``, ``scene`` or ``generated``."""
    from .ecosystems import language_of as lookup

    language = lookup(path, packs)
    return language.role if language else None


def _rank_guidance(found: list[Guidance], loc: dict[str, int]) -> list[Guidance]:
    """Best first. Documents with the same score (a README in each of thirty packages) are
    ordered by how much code sits in their folder, so the big parts' documents come first."""
    weight: dict[str, int] = defaultdict(int)
    for path, lines in loc.items():
        folder = path.rpartition("/")[0]
        while folder:
            weight[folder] += lines
            folder = folder.rpartition("/")[0]
    return sorted(found, key=lambda g: (-g.score, -weight[g.path.rpartition("/")[0]], g.path))


def _tree(loc: dict[str, int], files: list[str], depth: int) -> list[dict[str, Any]]:
    count: dict[str, int] = defaultdict(int)
    lines: dict[str, int] = defaultdict(int)
    for path in files:
        parts = path.split("/")[:-1]
        for n in range(1, min(len(parts), depth) + 1):
            folder = "/".join(parts[:n])
            count[folder] += 1
            lines[folder] += loc.get(path, 0)
    return [{"path": p, "files": count[p], "loc": lines[p]} for p in sorted(count)]


def _ending(path: str) -> str:
    """``.ex`` for ``lib/a.ex``; the whole name for a file with no ending (``Procfile``)."""
    name = path.rpartition("/")[2]
    stem, dot, ext = name.lstrip(".").rpartition(".")
    return f".{ext.lower()}" if dot and stem else name


def survey_source(
    source_id: str,
    root: Path,
    *,
    ignore: list[str] | None = None,
    include: list[str] | None = None,
    depth: int = 3,
) -> dict[str, Any]:
    """Survey one source. The result is plain JSON-ready data."""
    from .ecosystems import run
    from .refs import by_folder, scan_references

    if not root.is_dir():
        raise FileNotFoundError(f"Source '{source_id}': {root} is not a folder.")
    files = SourceFiles(root, ignore, include)
    loc = files.loc
    findings, packs = run(files)
    by_language: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    roles: dict[str, str] = {}
    #: Text files no present pack names a language for, by ending (or name, with none).
    unclaimed: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for path in files.files:
        language = language_of(path, packs)
        if language:
            by_language[language][0] += 1
            by_language[language][1] += loc.get(path, 0)
            roles[language] = role_of(path, packs) or "code"
        elif loc.get(path, 0):
            unclaimed[_ending(path)][0] += 1
            unclaimed[_ending(path)][1] += loc[path]
    references = scan_references(files, packs, findings.references)
    code = [p for p in files.files if role_of(p, packs) == "code"]
    listed = set(files.files)
    ignored_code = sorted(
        p
        for p in files.all_files
        if p not in listed and p not in files.generated and role_of(p, packs) == "code"
        and language_of(p, packs) and matching(STANDARD_IGNORE, p) is None
    )
    guidance = _rank_guidance(findings.guidance, loc)
    return {
        "source": source_id,
        "git": read_git(root).to_dict(),
        "totals": {"files": len(files.files), "loc": sum(loc.values())},
        "listing": files.mode,
        "ignored": [d.to_dict() for d in files.dropped],
        "kept": [d.to_dict() for d in files.kept],
        "ignored_code": ignored_code,
        "ecosystems": [
            {
                "name": p.name,
                "description": p.description,
                "guide": bool(p.guide),
                "vocabulary": p.vocabulary,
            }
            for p in packs
            if not p.always
        ],
        "languages": [
            {
                "language": name,
                "files": n,
                "loc": lines,
                "role": roles[name],
                "code": roles[name] == "code",
            }
            for name, (n, lines) in sorted(by_language.items(), key=lambda kv: -kv[1][1])
        ],
        "unclaimed": [
            {"ending": ending, "files": n, "loc": lines}
            for ending, (n, lines) in sorted(unclaimed.items(), key=lambda kv: -kv[1][1])
        ],
        "tree": _tree(loc, files.files, depth),
        "largest_files": [
            {"path": p, "loc": loc[p]}
            for p in sorted((p for p in code if p in loc), key=lambda p: -loc[p])[:15]
        ],
        "guidance": [asdict(g) for g in guidance[:GUIDANCE_LIMIT]],
        "guidance_more": max(0, len(guidance) - GUIDANCE_LIMIT),
        "units": [asdict(u) for u in findings.units],
        "dependencies": [asdict(d) for d in findings.dependencies],
        "runtime": [asdict(r) for r in findings.runtime],
        "entry_points": [asdict(e) for e in findings.entry_points],
        "literals": [asdict(x) for x in findings.literals],
        "tables": [asdict(t) for t in findings.tables],
        "files": loc,
        "reference_pairs": len(references),
        "references_by_folder": [list(x) for x in by_folder(references, 2)[:25]],
        "references": [r.to_row() for r in references],
    }


#: Sections that are long and for tools, not for reading.
BULK = ("files", "references")


def summary(result: dict[str, Any]) -> dict[str, Any]:
    """The survey without the per-file tables, which are long and for tools."""
    return {k: v for k, v in result.items() if k not in BULK}
