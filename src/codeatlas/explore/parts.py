"""Which folders and files of a source are parts of the map.

The survey lists build units, folders and line counts. :func:`find_parts` turns them into
the parts the scaffold draws, by rule, so two runs over the same code cut it the same way:

1. **Units and folders.** Every build unit, every folder beside one (``src/*`` when ``src``
   holds units) and every top-level folder.
2. **Supporting folders** (docs, examples, scripts, deployment files, vendored code) are one
   part each, however many small projects they hold, and are marked so they go to the edge
   of the map.
3. **Opening up.** Many repositories keep everything in one folder (``src/flask``,
   ``lib/jekyll``) or loose at the top (a Go package). One chip for all of it says nothing,
   so while there are fewer than :data:`WANT_PARTS` working parts and one of them holds a
   large share of the code, its folders and its largest files take its place. The files
   nothing was made of stay in the opened folder, which keeps its own part.
4. **Inner parts.** Folders inside each part, one level down.

The numbers that decide are constants at the top, and :data:`SUPPORT_DIRS` and
:data:`VENDOR_DIRS` are plain sets, so a rule is changed in one place.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from typing import Any

from .surveytext import place_of

#: Open the largest part while there are fewer working parts than this.
WANT_PARTS = 8
#: Opening never takes the map past this many working parts.
MAX_PARTS = 14
#: A part is opened when it holds at least this share of the working code...
OPEN_SHARE = 0.35
#: ...and at this share even when there are enough parts, while there is room.
HALF_SHARE = 0.5
#: With this many working parts already, a part smaller than :data:`OPEN_LINES` stays whole.
ENOUGH_PARTS = 3
OPEN_LINES = 1500
#: A file or folder of an opened part becomes a part at this share of its lines...
PICK_SHARE = 0.01
#: ...and at least this many lines.
PICK_LINES = 20
#: Loose files at the top level that are parts even when the top level is not opened.
LOOSE_MAX = 6
LOOSE_LINES = 40
#: In a program so small that this share of it is fewer lines, that is enough for a part.
TINY_SHARE = 0.05
#: A folder that wraps build units is a part too when it holds this share of the working
#: code outside them (``lib/`` around ``lib/theme_template``), or more code than they do.
OUTSIDE_SHARE = 0.1
#: A folder with less working code than this share of its code is tests, whatever its name.
TESTS_SHARE = 0.25

#: A folder inside a part becomes a part of its own at this many code files.
INNER_MIN_FILES = 3
#: At most this many inner parts per part, the largest first: no parent gets more than 12.
INNER_MAX = 10

#: Top-level folders that support the code rather than being it.
SUPPORT_DIRS = frozenset({
    "docs", "doc", "documentation", "example", "examples", "sample", "samples", "demo", "demos",
    "benchmark", "benchmarks", "bench", "benchsuite", "script", "scripts", "contrib", "extras",
    "packaging", "ci", "hack", "tool", "tools", "tooling", "fuzz", "rake", "rubocop", "release",
    "docker", "kubernetes", "k8s", "kubernetes-manifests", "istio-manifests", "helm",
    "helm-chart", "helm-charts", "charts", "kustomize", "deploy", "deployment", "deployments",
    "infra", "infrastructure", "terraform", "ansible",
})  # fmt: skip
#: Top-level folders of other people's code.
VENDOR_DIRS = frozenset({
    "deps", "vendor", "vendored", "third_party", "third-party", "thirdparty", "external",
    "node_modules", "bower_components",
})  # fmt: skip
#: Folders whose projects are material for tests, not parts of the system.
_FIXTURE = re.compile(r"(^|/)(fixtures?|__fixtures__|testdata|test-data)(/|$)")
#: Scripts beside the code: they set things up and are not parts of it.
_SHELL = (".sh", ".bash", ".ps1", ".bat", ".cmd", ".mk", ".lua")
_TEST = re.compile(r"(^|[^a-z])(tests?|specs?|cypress|playwright|e2e)([^a-z]|$)")

#: Folder names that hold code a generator wrote (``protoc``, OpenAPI, ORM tools).
GENERATED_DIRS = {"genproto", "generated", "__generated__", "_generated", "gen", "protos"}
_GENERATED_FILE = re.compile(
    r"(\.pb\.(go|cc|h|swift)|_pb2(_grpc)?\.pyi?|_grpc\.pb\.go|\.g\.cs|\.generated\.\w+"
    r"|_pb\.(js|ts|d\.ts|rb)|Grpc\.cs)$"
)
#: Loose files that set up a build or a tool. They are not parts.
_SETUP_FILE = re.compile(
    r"^(setup|conftest|noxfile|fabfile|tasks|build|gulpfile|gruntfile|rakefile|gemfile|jakefile"
    r"|dangerfile|vagrantfile|webpack|babel|jest|vite|vitest|rollup|postcss|tailwind|eslint"
    r"|prettier|karma|next-env|test-runner)(\.|$)|\.config\.[cm]?[jt]s$|^\.",
    re.I,
)
#: Unit kinds that say how a folder's files came about, when nothing else is built there.
_MADE = ("generated-code", "proto-package")
#: What a file name adds to the thing it is about: its test, or the platform it is for.
_AFFIX = re.compile(
    r"(^test_)|([._-](tests?|spec|unix|windows|linux|darwin|posix|appengine|bsd|mock)|Tests?)$"
)


def is_test_path(path: str, name: str = "") -> bool:
    low = path.lower()
    return (
        any(_TEST.search(bit) for bit in low.split("/")) or bool(_TEST.search(name.lower()))
        or bool(_FIXTURE.search(low))
    )  # fmt: skip


def parent_dir(path: str) -> str:
    return path.rsplit("/", 1)[0] if "/" in path else ""


@dataclass
class Part:
    """One folder, or one file with the files that go with it, that the map draws."""

    path: str
    #: The survey's unit row, for a part that is built on its own.
    unit: dict[str, Any] | None = None
    #: What made it a part, for ``x-prov``: ``unit``, ``folder``, ``inner-folder``, ...
    rule: str = "folder"
    note: str = ""
    #: Files claimed one by one. A folder part claims its folder and usually has none.
    files: list[str] = field(default_factory=list)
    #: ``support``, ``vendored``, ``tests`` or empty.
    place: str = ""
    #: Code a generator wrote.
    generated: bool = False
    #: Its folders and largest files are parts beside it. It keeps the rest.
    opened: bool = False
    #: The path is a file (or a made-up name for several), not a folder.
    is_file: bool = False
    #: A name to show instead of the path's last word.
    name: str = ""

    def claims(self) -> list[str]:
        return sorted(self.files) if self.is_file else [self.path, *sorted(self.files)]


class Parts(dict[str, Part]):
    """The parts by path, able to say which one a file belongs to."""

    def __init__(self, parts: Iterable[Part] = ()) -> None:
        super().__init__({p.path: p for p in parts})

    def put(self, part: Part) -> None:
        self[part.path] = part

    def _by_file(self) -> dict[str, str]:
        return {f: p.path for p in self.values() for f in p.files}

    def finder(self) -> Any:
        """A fast ``path -> part path or None`` for the parts as they are now."""
        by_file = self._by_file()

        def find(path: str) -> str | None:
            if path in by_file:
                return by_file[path]
            while path:
                if path in self and not self[path].is_file:
                    return path
                path = parent_dir(path)
            return None

        return find

    def parent_of(self, path: str) -> str | None:
        """The part a part sits inside. The children of an opened folder sit beside it."""
        at = parent_dir(path)
        while at:
            if at in self and not self[at].opened and not self[at].is_file:
                return at
            at = parent_dir(at)
        return None

    def tops(self) -> Iterator[Part]:
        for path in sorted(self):
            if self.parent_of(path) is None:
                yield self[path]


# ------------------------------------------------------------------ what the files are


def code_files(survey: dict[str, Any]) -> list[str]:
    """The files of the survey that are code (generated code too), sorted."""
    from .survey import language_of, role_of

    out = []
    for path in sorted((survey.get("files") or {}).keys()):
        if language_of(path) and role_of(path) in ("code", "generated"):
            out.append(path)
    return out


def _working_lines(survey: dict[str, Any], code: list[str]) -> dict[str, int]:
    """Lines per file that is code people wrote and that is not a test."""
    loc = survey.get("files") or {}
    return {
        f: int(loc.get(f) or 0) for f in code
        if place_of(f) != "tests" and not is_test_path(f) and not _GENERATED_FILE.search(f)
    }  # fmt: skip


def is_generated(folder: str, code: list[str]) -> bool:
    """Whether a folder holds code a generator wrote: by its name or most of its files."""
    if folder.rsplit("/", 1)[-1].lower() in GENERATED_DIRS:
        return True
    inside = [f for f in code if f.startswith(folder + "/")]
    made = [f for f in inside if _GENERATED_FILE.search(f)]
    return bool(inside) and len(made) * 2 > len(inside)


def _under(lines: dict[str, int], folder: str) -> int:
    return sum(n for f, n in lines.items() if f.startswith(folder + "/"))


# ------------------------------------------------------------------ units and folders


def _places(survey: dict[str, Any], code: list[str], working: dict[str, int]) -> dict[str, str]:
    """Top-level folder -> ``support``, ``vendored`` or ``tests``, for those that are.

    A folder that holds most of the code is what the repository is about, whatever it is
    called: a collection of examples is not a supporting folder of itself.
    """
    total = sum(working.values())
    out: dict[str, str] = {}
    for row in survey.get("tree", []):
        path = str(row["path"])
        if "/" in path or not row.get("files"):
            continue
        name = path.lower()
        place = "support" if name in SUPPORT_DIRS else "vendored" if name in VENDOR_DIRS else ""
        if place == "support" and _under(working, path) * 2 > total:
            place = ""
        if not place:
            # Mostly test files (``caddytest``), or written for a test runner (``features``).
            loc = survey.get("files") or {}
            mine = {f: int(n or 0) for f, n in loc.items() if f.startswith(path + "/")}
            suites = sum(n for f, n in mine.items() if f.endswith((".feature", ".robot")))
            checks = [f for f in code if f in mine and f not in working]
            tests, real = suites + sum(mine[f] for f in checks), _under(working, path)
            few = suites or sum(1 for f in working if f in mine) * 2 < len(checks)
            if few and real < TESTS_SHARE * (tests + real) and not is_generated(path, code):
                place = "tests"
        if place:
            out[path] = place
    return out


def _components(survey: dict[str, Any], code: list[str], working: dict[str, int]) -> Parts:
    """The build units, the folders beside them and the top-level folders."""
    tree = {row["path"]: row for row in survey.get("tree", []) if row.get("files")}
    places = _places(survey, code, working)

    def material(path: str) -> bool:
        """A project inside supporting or test material: part of that, not of the system."""
        top = places.get(path.split("/", 1)[0])
        return top in ("support", "vendored") or bool(_FIXTURE.search(path))

    units: dict[str, dict[str, Any]] = {}
    for unit in survey.get("units", []):
        path = str(unit.get("path") or "").strip("/")
        if not path or path == ".":
            continue
        if (unit.get("detail") or {}).get("absent"):
            continue  # code a generator would write, not in the checkout
        if material(path) and "/" in path:
            continue
        if path in units and units[path].get("kind") not in _MADE:
            continue
        units[path] = unit  # a service with generated stubs in it is the service
    # A folder holding two or more build units, or two or more image folders, is a
    # container: each of its children is a part in its own right.
    image_dirs = {
        parent_dir(str(r.get("path")))
        for r in survey.get("runtime", [])
        if r.get("kind") == "image" and r.get("path")
    }
    holders: dict[str, int] = {}
    for path in set(units) | {d for d in image_dirs if not material(d)}:
        holder = parent_dir(path)
        if path:
            holders[holder] = holders.get(holder, 0) + 1
    candidates = {h for h, n in holders.items() if n >= 2 and h in tree}
    # Only the outermost: a folder inside a container is a part, and the units in it its children.
    containers = {
        h for h in candidates
        if not any(h.startswith(c + "/") for c in candidates) and h not in units
    }  # fmt: skip
    out = Parts()
    total = sum(working.values())
    for path in sorted(tree):
        depth = path.count("/")
        under_container = parent_dir(path) in containers
        top = depth == 0 and path not in containers
        if (top or under_container) and path not in containers:
            inside = [u for u in units if u.startswith(path + "/")]
            if top and inside and path not in units:
                # A top folder that only wraps units: the units are the parts. One with much
                # code of its own beside them is a part too.
                built = sum(_under(working, u) for u in inside)
                rest = _under(working, path) - built
                if rest < max(PICK_LINES, min(OUTSIDE_SHARE * total, built + 1)):
                    continue
            unit = units.get(path)
            out.put(Part(path, unit, "unit" if unit else "folder", place=places.get(path, "")))
    for path, unit in units.items():
        if path not in out:
            out.put(Part(path, unit, "unit"))
    return out


# ------------------------------------------------------------------ opening up


def stem_of(path: str) -> str:
    """What a file is about: ``context`` for ``context.go``, ``context_test.go``, ``context.h``."""
    base = path.rsplit("/", 1)[-1]
    stem = base.split(".")[0] or base
    while (cut := _AFFIX.sub("", stem)) and cut != stem:
        stem = cut
    return stem


@dataclass
class _Entry:
    """A folder or a group of files directly inside a folder being opened."""

    key: str
    files: list[str]
    folder: bool
    lines: float = 0

    def part(self, working: dict[str, int], note: str) -> Part:
        if self.folder:
            beside = [f for f in self.files if not f.startswith(self.key + "/")]
            return Part(self.key, rule="opened-folder", note=note, files=beside)
        lead = max(self.files, key=lambda f: (working.get(f, 0), -len(f), f))
        return Part(lead, rule="opened-file", note=note, files=self.files, is_file=True)


def _entries(
    folder: str, files: list[str], working: dict[str, int], loc: dict[str, int]
) -> list[_Entry]:
    """What is directly inside ``folder`` (``""``: the top level), largest first.

    Files that share a stem are one thing, and so are a folder and the file named after it
    (``cli.py`` beside ``cli/``).
    """
    lead = f"{folder}/" if folder else ""
    folders: dict[str, _Entry] = {}
    groups: dict[str, _Entry] = {}
    for path in files:
        rest = path[len(lead) :]
        if "/" in rest:
            child = lead + rest.split("/", 1)[0]
            folders.setdefault(child, _Entry(child, [], True)).files.append(path)
        else:
            groups.setdefault(stem_of(path), _Entry(stem_of(path), [], False)).files.append(path)
    for stem in sorted(groups):
        if (home := folders.get(lead + stem)) is not None:
            home.files += groups.pop(stem).files
    out = [*folders.values(), *groups.values()]
    for entry in out:
        entry.lines = sum(working.get(f, 0) for f in entry.files)
        if entry.folder and not entry.lines:
            # Templates, styles and other files that are not code count for less.
            entry.lines = sum(loc.get(f, 0) for f in entry.files) / 4
    return sorted(out, key=lambda e: (-e.lines, e.key))


def _step_through(folder: str, files: list[str]) -> str:
    """Past the folders that only wrap one folder: ``src/main/java/org/acme`` for ``src``."""
    while True:
        lead = f"{folder}/" if folder else ""
        inside = [f[len(lead) :] for f in files if f.startswith(lead)]
        first = {rest.split("/", 1)[0] for rest in inside}
        if len(first) != 1 or any("/" not in rest for rest in inside):
            return folder
        folder = lead + first.pop()


def _open_up(
    parts: Parts, survey: dict[str, Any], code: list[str], working: dict[str, int]
) -> None:
    """Replace a part that holds most of the code by what is in it. See the module's step 3."""
    loc: dict[str, int] = survey.get("files") or {}
    done: set[str] = set()
    is_code = set(code).__contains__

    def working_tops() -> dict[str, int]:
        """Lines of working code in each top-level part, supporting ones left out."""
        find = parts.finder()
        out = {
            p.path: 0 for p in parts.tops()
            if not p.place and not p.path.startswith(".") and not is_test_path(p.path)
        }  # fmt: skip
        for path, n in working.items():
            at = find(path)
            while at is not None and (up := parts.parent_of(at)) is not None:
                at = up
            if at in out:
                out[at] += n
        return {p: n for p, n in out.items() if n}

    def split(folder: str, files: list[str], room: int, floor: float, note: str) -> list[str]:
        """Make parts of the largest things in ``folder``. Returns the files left over."""
        base = _step_through(folder, files)
        left: list[str] = []
        made = 0
        for entry in _entries(base, files, working, loc):
            if entry.folder and is_test_path(entry.key) and len(entry.files) >= INNER_MIN_FILES:
                parts.put(entry.part(working, note))  # a tests folder: the edge of the map
            elif made < room and entry.lines >= floor and entry.key != "__init__":
                parts.put(entry.part(working, note))
                made += 1
            else:
                left += entry.files
        return left

    def split_loose(room: int, floor: float, total: float) -> None:
        """The same for the files at the top level, which no folder part holds."""
        left = split("", loose + beside, room, floor, "a file at the top level")
        if sum(working.get(f, 0) for f in left) >= max(least, 0.02 * total):
            parts.put(Part("root-files", rule="loose-files", files=left, is_file=True,
                           name="root files", note="the other files at the top level"))  # fmt: skip

    # Loose files at the top level: a Go package, a script or two. When they are much of the
    # code they are opened first, like the largest folder. Otherwise they fill what room is left.
    top_level = [f for f in sorted(loc) if "/" not in f and not _SETUP_FILE.search(f)]
    loose = [f for f in top_level if f in working and not f.endswith(_SHELL)]
    stems = {stem_of(f) for f in loose}
    beside = [f for f in top_level if f not in working and stem_of(f) in stems]
    tests = [f for f in top_level if f not in working and f not in beside and is_code(f)]
    lines = sum(working[f] for f in loose)
    tops = working_tops()
    tiny = max(1.0, TINY_SHARE * (sum(tops.values()) + lines))
    least = min(PICK_LINES, tiny)
    if loose and lines >= OPEN_SHARE * (sum(tops.values()) + lines) and len(tops) < WANT_PARTS:
        room, floor = max(3, MAX_PARTS - len(tops)), max(least, PICK_SHARE * lines)
        split_loose(room, floor, sum(tops.values()) + lines)
        loose = []

    while tops := working_tops():
        total = sum(tops.values())
        share = OPEN_SHARE if len(tops) < WANT_PARTS else HALF_SHARE
        built = [p for p in tops if parts[p].unit]
        big = [
            p for p, n in tops.items()
            if n >= share * total and p not in done and not parts[p].is_file
            and (parts[p].unit is None or len(built) < 2)
            and (n >= OPEN_LINES or len(tops) < ENOUGH_PARTS)
        ]  # fmt: skip
        if not big or len(tops) >= MAX_PARTS:
            break
        path = min(big, key=lambda p: (-tops[p], p))
        done.add(path)
        find = parts.finder()
        mine = [f for f in sorted(loc) if find(f) == path]
        whole = parts.pop(path)
        room = max(3, MAX_PARTS - (len(tops) - 1))
        floor = max(least, PICK_SHARE * tops[path])
        left = split(path, mine, room, floor, f"opened up from {path}, which holds much of it")
        held = any(parts[p].opened and path.startswith(p + "/") for p in parts)
        if held and sum(loc.get(f, 0) for f in left) < PICK_LINES * 2:
            left = []  # a few lines: they stay with the opened folder around this one
        if left:
            whole.opened = True
            whole.note = f"the files of {path} that are not a part of their own"
            parts.put(whole)

    if loose:
        total = sum(tops.values()) + lines
        floor = max(min(LOOSE_LINES, tiny), PICK_SHARE * total)
        starts = {str(e.get("path")) for e in survey.get("entry_points", [])} & set(loose)
        if starts:  # where the program begins is a part, however short
            floor = min(floor, max(1, *(working[f] for f in starts)))
        split_loose(min(LOOSE_MAX, max(3, MAX_PARTS - len(tops))), floor, total)
    if len(tests) >= INNER_MIN_FILES:
        parts.put(Part("root-tests", rule="loose-files", files=tests, is_file=True,
                       name="root tests", place="tests",
                       note="the tests at the top level"))  # fmt: skip


# ------------------------------------------------------------------ inner parts


def _inner_parts(parts: Parts, code: list[str]) -> None:
    """Folders inside each part that are parts of their own, one level down.

    Wrapper folders (``src``, ``src/main/java/...``: no code of their own, one folder
    holding all of it) are stepped through. Below that, every folder with
    :data:`INNER_MIN_FILES` code files or more is a part, and so is every folder of
    generated code, whatever its size. The same rule on every run, so two runs split a
    service the same way.
    """

    def children(folder: str) -> dict[str, int]:
        counts: dict[str, int] = {}
        for f in code:
            if f.startswith(folder + "/") and "/" in (rest := f[len(folder) + 1 :]):
                child = f"{folder}/{rest.split('/', 1)[0]}"
                counts[child] = counts.get(child, 0) + 1
        return counts

    found: list[Part] = []
    for top in list(parts.tops()):
        if top.is_file or top.opened:
            continue
        inner = _step_through(top.path, [f for f in code if f.startswith(top.path + "/")])
        picked = []
        for child, n in children(inner).items():
            child_part = _step_through(child, [f for f in code if f.startswith(child + "/")])
            if child_part in parts or any(p.startswith(child_part + "/") for p in parts):
                continue
            generated = is_generated(child, code)
            if n >= INNER_MIN_FILES or generated:
                picked.append((generated, n, child_part))
        picked.sort(key=lambda x: (not x[0], -x[1], x[2]))
        for generated, _, path in picked[:INNER_MAX]:
            found.append(Part(
                path, generated=generated,
                rule="generated-code" if generated else "inner-folder",
                note="code a generator wrote, kept as a part" if generated else "",
            ))  # fmt: skip
    for part in found:
        parts.put(part)


def find_parts(survey: dict[str, Any], code: list[str] | None = None) -> Parts:
    """The parts of one surveyed source, by the rules at the top of this module."""
    code = code_files(survey) if code is None else code
    working = _working_lines(survey, code)
    parts = _components(survey, code, working)
    _open_up(parts, survey, code, working)
    _inner_parts(parts, code)
    return parts
