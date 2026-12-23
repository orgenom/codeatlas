"""Computed metrics: facts read straight off the files, with no model and no git.

``codeatlas metrics`` walks every source that has a local folder, gives each
file to the entity that accounts for it (the same rule ``codeatlas history``
uses), and measures it:

* ``loc``          non-blank lines
* ``complexity``   decision points (``if``, loops, ``case``, ``catch``, ``&&``,
                   ``||``...), a rough cyclomatic count that is the same for
                   every language, so it compares within one codebase only
* ``todos``        ``TODO``, ``FIXME``, ``HACK`` and ``XXX`` markers
* ``symbols``      functions, classes and types declared in the file, found by
                   a few patterns per language, and ``public`` for the share of
                   them other code can reach
* ``test_files``   files that look like tests, by name and folder

An entity's numbers add up everything inside it, since a closed container
stands for its insides. Each entity also gets the list of files it owns
directly, with their symbols, which is what the station X-ray draws as floors.

These go stale with every commit, so they live in an overlay file beside the
atlas (``<name>.metrics.overlay.json``) and never in it.
"""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath
from typing import Any

from .files import list_files
from .model import Atlas, MetricDef
from .model.overlay import OVERLAY_VERSION, EntityFacts, MeasuredFile, MeasuredSymbol, Overlay
from .ownership import Owners

#: Larger files are counted as one file and not read: they are data or generated.
MAX_BYTES = 2_000_000
#: Per entity and per file, so a vendored folder cannot make the overlay huge.
MAX_FILES = 80
MAX_SYMBOLS = 120

METRIC_DEFS: dict[str, dict[str, Any]] = {
    "files": {"label": "Files", "unit": "files", "kind": "count", "source": "code",
              "description": "How many files this is made of."},
    "loc": {"label": "Lines of code", "unit": "lines", "kind": "count", "source": "code",
            "description": "Non-blank lines in its files."},
    "complexity": {"label": "Complexity", "unit": "branches", "kind": "count", "better": "low",
                   "source": "code",
                   "description": "Decision points: if, loops, cases, catches, && and ||. "
                                  "A rough count, for comparing parts of one codebase."},
    "todos": {"label": "TODOs", "unit": "markers", "kind": "count", "better": "low",
              "source": "code", "description": "TODO, FIXME, HACK and XXX left in the code."},
    "symbols": {"label": "Symbols", "kind": "count", "source": "code",
                "description": "Functions, classes and types declared here."},
    "public": {"label": "Public surface", "unit": "symbols", "kind": "count", "source": "code",
               "description": "Declared symbols other code can reach "
                              "(exported, public, no leading _)."},
    "test_files": {"label": "Test files", "unit": "files", "kind": "count", "source": "code",
                   "description": "Files that look like tests, by name or folder."},
    "test_share": {"label": "Test share", "kind": "ratio", "better": "high", "source": "code",
                   "description": "Lines in test files as a share of all lines here, 0 to 1."},
    "density": {"label": "Branch density", "unit": "per 100 lines", "kind": "ratio",
                "better": "low", "source": "code",
                "description": "Decision points per 100 lines. High means tangled logic."},
    # A derived metric: the viewer works it out from the others, so it follows the
    # time scrubber and any overlay that changes churn or complexity.
    "change_risk": {"label": "Change risk", "kind": "count", "better": "low", "source": "derived",
                    "formula": "churn * log2(complexity + 2)",
                    "description": "Commits weighted by complexity: busy and tangled. "
                                   "Needs a history overlay too."},
}  # fmt: skip

_TEST = re.compile(
    r"(^|/)(tests?|__tests__|spec|specs)/|(^|/)test_[^/]+$|_test\.\w+$|\.(test|spec)\.\w+$"
    r"|Tests?\.\w+$|(^|/)\w+Tests?/"
)
_TODO = re.compile(r"\b(TODO|FIXME|HACK|XXX)\b")
_BRANCH = re.compile(
    r"\b(if|elif|for|foreach|while|case|catch|except|when|guard)\b|&&|\|\||\?\?|\band\b|\bor\b"
)

#: Comment starts per extension, so markers count and branches do not inside comments.
_HASH = {".py", ".gd", ".rb", ".sh", ".toml", ".yaml", ".yml", ".r", ".pl", ".ps1"}


@dataclass(frozen=True)
class _Lang:
    #: (kind, pattern with a ``name`` group, public test on the match)
    patterns: tuple[tuple[str, re.Pattern[str]], ...]
    public: Any


def _rx(text: str) -> re.Pattern[str]:
    return re.compile(text, re.MULTILINE)


_PY = _Lang(
    (
        ("class", _rx(r"^(?P<indent>[ \t]{0,4})class\s+(?P<name>\w+)")),
        ("function", _rx(r"^(?P<indent>[ \t]{0,4})(?:async\s+)?def\s+(?P<name>\w+)")),
    ),
    lambda m: not m.group("name").startswith("_"),
)
_TS = _Lang(
    (
        (
            "class",
            _rx(r"^\s*(?P<x>export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+(?P<name>\w+)"),
        ),
        (
            "function",
            _rx(r"^\s*(?P<x>export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s+(?P<name>\w+)"),
        ),
        (
            "type",
            _rx(r"^\s*(?P<x>export\s+)?(?:declare\s+)?(?:interface|type|enum)\s+(?P<name>\w+)"),
        ),
        (
            "function",
            _rx(
                r"^\s*(?P<x>export\s+)?(?:const|let)\s+(?P<name>\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]+)?=>"
            ),
        ),
    ),
    lambda m: bool(m.groupdict().get("x")),
)
_CS = _Lang(
    (
        (
            "class",
            _rx(r"^\s*(?P<mods>(?:\w+\s+)*)(?:class|record|struct|interface|enum)\s+(?P<name>\w+)"),
        ),
        (
            "function",
            _rx(
                r"^\s*(?P<mods>(?:public|private|protected|internal|static|async|override|virtual|abstract|sealed)\s+)+[\w<>\[\],.?]+\s+(?P<name>\w+)\s*\("
            ),
        ),
    ),
    lambda m: "public" in (m.groupdict().get("mods") or ""),
)
_GO = _Lang(
    (
        ("function", _rx(r"^func\s+(?:\([^)]*\)\s*)?(?P<name>\w+)")),
        ("type", _rx(r"^type\s+(?P<name>\w+)")),
    ),
    lambda m: m.group("name")[:1].isupper(),
)
_RS = _Lang(
    (
        ("function", _rx(r"^\s*(?P<x>pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(?P<name>\w+)")),
        ("type", _rx(r"^\s*(?P<x>pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait)\s+(?P<name>\w+)")),
    ),
    lambda m: bool(m.groupdict().get("x")),
)
_GD = _Lang(
    (
        ("class", _rx(r"^(?:class_name|class)\s+(?P<name>\w+)")),
        ("function", _rx(r"^(?:static\s+)?func\s+(?P<name>\w+)")),
        ("signal", _rx(r"^signal\s+(?P<name>\w+)")),
    ),
    lambda m: not m.group("name").startswith("_"),
)
_JAVA = _Lang(
    (
        (
            "class",
            _rx(r"^\s*(?P<mods>(?:\w+\s+)*)(?:class|interface|enum|record|object)\s+(?P<name>\w+)"),
        ),
        (
            "function",
            _rx(
                r"^\s*(?P<mods>(?:public|private|protected|static|final|override|suspend|abstract)\s+)*(?:fun\s+|[\w<>\[\],.?]+\s+)(?P<name>\w+)\s*\([^;]*$"
            ),
        ),
    ),
    lambda m: "private" not in (m.groupdict().get("mods") or ""),
)

LANGS: dict[str, _Lang] = {
    ".py": _PY, ".pyi": _PY,
    ".ts": _TS, ".tsx": _TS, ".js": _TS, ".jsx": _TS, ".mjs": _TS, ".cjs": _TS, ".astro": _TS,
    ".vue": _TS, ".svelte": _TS,
    ".cs": _CS, ".go": _GO, ".rs": _RS, ".gd": _GD,
    ".java": _JAVA, ".kt": _JAVA, ".kts": _JAVA, ".scala": _JAVA,
}  # fmt: skip

#: Files whose branches mean nothing: data, docs and config.
_NO_LOGIC = {".json", ".md", ".txt", ".csv", ".svg", ".xml", ".yaml", ".yml", ".toml",
             ".lock", ".ini", ".cfg", ".html", ".css", ".scss", ".tres", ".tscn", ".import",
             ".godot"}  # fmt: skip
_KEYWORDS = {"if", "for", "while", "switch", "return", "catch", "foreach", "using", "lock", "new"}


@dataclass
class Symbol:
    name: str
    kind: str
    line: int
    public: bool
    #: Last line, up to the next symbol at the same or a shallower depth.
    end: int = 0


@dataclass
class FileFacts:
    path: str
    source: str
    loc: int = 0
    complexity: int = 0
    todos: int = 0
    test: bool = False
    symbols: list[Symbol] = field(default_factory=list)

    def to_model(self) -> MeasuredFile:
        return MeasuredFile(
            path=self.path,
            source=self.source,
            loc=self.loc,
            complexity=self.complexity,
            todos=self.todos,
            test=self.test,
            symbols=[
                MeasuredSymbol(name=s.name, kind=s.kind, line=s.line, end=s.end, public=s.public)
                for s in self.symbols[:MAX_SYMBOLS]
            ],
        )


def _strip_comment(line: str, suffix: str) -> tuple[str, str]:
    """(code, comment) for one line. Good enough for counting, not a parser."""
    marker = "#" if suffix in _HASH else "//"
    at = line.find(marker)
    if at < 0:
        return line, ""
    return line[:at], line[at:]


def measure_text(path: str, source: str, text: str) -> FileFacts:
    """Measure one file's text."""
    suffix = PurePosixPath(path).suffix.lower()
    facts = FileFacts(path=path, source=source, test=bool(_TEST.search(path)))
    logic = suffix not in _NO_LOGIC
    in_block = False
    lines = text.splitlines()
    for raw in lines:
        stripped = raw.strip()
        if not stripped:
            continue
        facts.loc += 1
        facts.todos += len(_TODO.findall(stripped))
        if not logic:
            continue
        # Block comments: skip their lines for branch counting.
        if in_block:
            in_block = "*/" not in stripped
            continue
        if stripped.startswith("/*"):
            in_block = "*/" not in stripped
            continue
        if stripped.startswith(('"""', "'''")) and suffix in {".py", ".gd"}:
            continue
        code, _ = _strip_comment(stripped, suffix)
        facts.complexity += len(_BRANCH.findall(code))

    lang = LANGS.get(suffix)
    if lang:
        found: list[tuple[int, int, Symbol]] = []
        for kind, pattern in lang.patterns:
            for m in pattern.finditer(text):
                name = m.group("name")
                if name in _KEYWORDS:
                    continue
                line = text.count("\n", 0, m.start()) + 1
                indent = len(m.group(0)) - len(m.group(0).lstrip())
                found.append((line, indent, Symbol(name, kind, line, bool(lang.public(m)))))
        found.sort(key=lambda x: (x[0], x[1]))
        seen: set[int] = set()
        unique = [(ln, ind, s) for ln, ind, s in found if not (ln in seen or seen.add(ln))]
        for i, (line, indent, symbol) in enumerate(unique):
            nxt = next((ln for ln, ind, _ in unique[i + 1 :] if ind <= indent), len(lines) + 1)
            symbol.end = max(line, nxt - 1)
            # A class at the top: a method inside it ends at its own next sibling.
            if symbol.kind == "function" and suffix == ".py" and indent:
                symbol.kind = "method"
        facts.symbols = [s for _, _, s in unique]
    return facts


def measure_file(root: Path, path: str, source: str) -> FileFacts | None:
    target = root / path
    try:
        if target.stat().st_size > MAX_BYTES:
            return FileFacts(path=path, source=source, test=bool(_TEST.search(path)))
        data = target.read_bytes()
    except OSError:
        return None
    if b"\0" in data[:4096]:
        return None  # binary: an image, a font, a compiled file
    return measure_text(path, source, data.decode("utf-8", errors="replace"))


def build_metrics(
    atlas: Atlas,
    files: dict[str, list[FileFacts]],
    *,
    now: datetime | None = None,
) -> Overlay:
    """Turn measured files (one list per source id) into an overlay."""
    now = now or datetime.now(UTC)
    parents = {e.id: e.parent for e in atlas.entities}
    owned: dict[str, list[FileFacts]] = defaultdict(list)
    for source in atlas.sources:
        # The tightest claim owns a file; line citations claim nothing (see ownership.py).
        owner = Owners(atlas.entities, source.id)
        for facts in files.get(source.id, []):
            eid = owner.of(facts.path)
            if eid:
                owned[eid].append(facts)

    totals: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    test_loc: dict[str, float] = defaultdict(float)
    for eid, items in owned.items():
        # A file counts once for its owner and once for every container above it.
        chain, at, hops = [], eid, 0
        while at and hops < 64:
            chain.append(at)
            at, hops = parents.get(at), hops + 1
        for f in items:
            for target in chain:
                t = totals[target]
                t["files"] += 1
                t["loc"] += f.loc
                t["complexity"] += f.complexity
                t["todos"] += f.todos
                t["symbols"] += len(f.symbols)
                t["public"] += sum(1 for s in f.symbols if s.public)
                if f.test:
                    t["test_files"] += 1
                    test_loc[target] += f.loc

    entities: dict[str, EntityFacts] = {}
    for eid in sorted(totals):
        t = totals[eid]
        metrics: dict[str, int | float] = {k: int(v) for k, v in t.items()}
        if t["loc"]:
            metrics["test_share"] = round(test_loc[eid] / t["loc"], 3)
            metrics["density"] = round(100 * t["complexity"] / t["loc"], 2)
        own = sorted(owned.get(eid, []), key=lambda f: (-f.loc, f.path))[:MAX_FILES]
        entities[eid] = EntityFacts(
            metrics=metrics, files=[f.to_model() for f in sorted(own, key=lambda f: f.path)]
        )

    return Overlay(
        overlay_version=OVERLAY_VERSION,
        kind="code",
        atlas=atlas.meta.title,
        generated_at=now.isoformat(timespec="seconds"),
        files={source: len(items) for source, items in files.items()},
        metric_defs={name: MetricDef.model_validate(d) for name, d in METRIC_DEFS.items()},
        entities=entities,
    )


def measure_sources(atlas: Atlas, roots: dict[str, Path]) -> dict[str, list[FileFacts]]:
    """Measure every file of every source that has a local folder."""
    out: dict[str, list[FileFacts]] = {}
    for source in atlas.sources:
        root = roots.get(source.id)
        if root is None:
            continue
        listing = list_files(
            root, ignore=list(source.ignore), include=list(getattr(source, "include", []) or [])
        )
        measured = (measure_file(root, path, source.id) for path in listing.files)
        out[source.id] = [m for m in measured if m is not None]
    return out


def metrics_path(atlas_file: Path) -> Path:
    name = atlas_file.name
    stem = name[: -len(".atlas.json")] if name.endswith(".atlas.json") else atlas_file.stem
    return atlas_file.with_name(f"{stem}.metrics.overlay.json")


def write_metrics(
    atlas: Atlas,
    atlas_file: Path,
    roots: dict[str, Path],
    *,
    out: str | Path | None = None,
    now: datetime | None = None,
) -> tuple[Path, Overlay]:
    """Measure every root's files and write the overlay beside the atlas."""
    from .history import render_overlay

    overlay = build_metrics(atlas, measure_sources(atlas, roots), now=now)
    target = Path(out) if out else metrics_path(atlas_file)
    target.write_text(render_overlay(overlay), encoding="utf-8")
    return target, overlay
