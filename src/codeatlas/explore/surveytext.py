"""The survey as text, within a budget.

The JSON survey is complete and meant for tools. The text survey is what an
agent reads in phase 1, so it has to fit in its context: a monorepo can have
hundreds of build units and entry point candidates. A long list is therefore
summarised: counted by kind and by folder, with a sample of the rows that say
the most, and the exact command that prints the rest.

Each part of the text is a section, registered with :func:`section`. A
section is a function from the survey result and a :class:`View` to lines.
Sections share the helpers here, so a new one summarises the same way.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from typing import Any

from ..registry import Registry

Row = dict[str, Any]


@dataclass
class View:
    """What the reader asked to see."""

    #: A list longer than three times this is summarised, with a sample this long.
    limit: int = 15
    #: Print every row of every section, as the survey used to.
    full: bool = False
    #: Only these sections (their JSON names). Empty means all.
    sections: tuple[str, ...] = ()
    #: Only rows whose path is in this folder.
    under: str | None = None
    #: Only rows of these kinds.
    kinds: tuple[str, ...] = ()
    #: How to run the survey again for this source, for the hints.
    command: str = "codeatlas survey"
    #: Sections that were summarised, filled while rendering.
    summarised: list[str] = field(default_factory=list)

    @property
    def filtered(self) -> bool:
        return bool(self.under or self.kinds)

    def hint(self, name: str, *extra: str) -> str:
        return " ".join([self.command, "--section", name, *extra])


Render = Callable[[dict[str, Any], View], list[str]]


@dataclass(frozen=True)
class Section:
    name: str
    title: str
    render: Render
    #: True when the rows have a path, so ``--under`` and ``--kind`` apply.
    rows: bool = True


#: The survey's text sections, printed in the order they are registered.
#: Plugins: ``codeatlas.survey.sections``.
SECTIONS: Registry[Section] = Registry("survey section", group="codeatlas.survey.sections")


def section(name: str, title: str, *, rows: bool = True) -> Callable[[Render], Render]:
    """Register a section. Sections print in the order they are registered."""

    def register(fn: Render) -> Render:
        SECTIONS.register(name, Section(name, title, fn, rows))
        return fn

    return register


def sections() -> dict[str, Section]:
    return SECTIONS.as_dict()


# ------------------------------------------------------------------ where a path sits

#: Folder names that mark the rows under them as tests, examples or tooling.
#: Only used to order and label rows, never to drop them.
_PLACES: tuple[tuple[str, frozenset[str]], ...] = (
    ("tests", frozenset({
        "test", "tests", "__tests__", "spec", "specs", "e2e", "integration", "integration-tests",
        "testdata", "test-data", "fixtures", "__fixtures__", "__mocks__", "mocks", "benchmark",
        "benchmarks", "bench",
    })),
    ("examples", frozenset({
        "sample", "samples", "example", "examples", "demo", "demos", "playground", "tutorial",
        "tutorials", "docs", "doc",
    })),
    ("tooling", frozenset({
        "tools", "tool", "scripts", "script", ".github", ".circleci", ".gitlab", "ci", "hack",
    })),
)  # fmt: skip
_TEST_FILE = re.compile(
    r"\.(spec|test|e2e-spec)\.[^/]+$|_test\.(go|py)$|(^|/)test_[^/]*\.py$|_spec\.rb$"
    r"|Tests?\.(cs|java|kt|swift)$"
)
#: Lower is shown first.
PLACE_ORDER = {"main": 0, "tooling": 1, "examples": 2, "tests": 3}


def placed(path: str) -> tuple[str, str]:
    """Where a path sits: ``main``, ``tooling``, ``examples`` or ``tests``, and the folder
    that makes it so (``integration/``, ``packages/core/test/``), or ``""`` for main code.

    A guess from folder and file names, used to order and label rows, never to drop them.
    """
    parts = path.split("/")
    # Below src/main/java the folders are package names (org/springframework/samples/...).
    package = next((n + 2 for n in range(len(parts) - 1) if parts[n : n + 2] == ["src", "main"]),
                   len(parts))  # fmt: skip
    for depth, part in enumerate(parts[:-1][:package]):
        for place, names in _PLACES:
            if part.lower() in names:
                return place, "/".join(parts[: depth + 1]) + "/"
    if _TEST_FILE.search(path):
        folder = "/".join(parts[:-1][:2])
        return "tests", folder + "/" if folder else ""
    return "main", ""


def place_of(path: str) -> str:
    return placed(path)[0]


# ------------------------------------------------------------------ folders as areas


def _child(area: str, path: str) -> str:
    rest = path[len(area) :]
    return area + rest.split("/", 1)[0] + "/" if "/" in rest else area


#: Marks a folder some of whose subfolders are listed on their own: ``integration/*``.
REST = "*"


def areas(paths: list[str], most: int) -> dict[str, list[int]]:
    """Group paths into at most ``most`` folders, splitting the biggest folders first.

    Returns folder (ending in ``/``, or ``""`` for the top level) to the indexes of
    the paths in it. A folder is split when all its subfolders fit and it holds a
    fair share of the paths, so a few big folders are opened before any small one
    goes deep. When none can be split whole, the biggest subfolders of the biggest
    folder are taken out on their own, and what is left is ``<folder>*``.
    """
    groups: dict[str, list[int]] = {"": list(range(len(paths)))} if paths else {}
    share = max(3, len(paths) // most)

    def children_of(area: str) -> dict[str, list[int]]:
        out: dict[str, list[int]] = {}
        for i in groups[area]:
            out.setdefault(_child(area.removesuffix(REST), paths[i]), []).append(i)
        return out

    while True:
        big = [a for a in sorted(groups, key=lambda a: (-len(groups[a]), a))
               if not a or len(groups[a]) >= share]  # fmt: skip
        whole = None
        for area in big:
            children = children_of(area)
            if area.endswith(REST) or list(children) == [area]:
                continue
            if len(groups) - 1 + len(children) <= most:
                whole = area, children
                break
        if whole:
            del groups[whole[0]]
            groups.update(whole[1])
            continue
        free = most - len(groups)
        area = next((a for a in big if a and not a.endswith(REST)), None)
        if area is None or free < 2:
            return groups
        children = children_of(area)
        enough = max(3, len(groups[area]) // most)
        taken = sorted((c for c in children if c != area and len(children[c]) >= enough),
                       key=lambda c: -len(children[c]))[:free]  # fmt: skip
        if not taken:
            return groups
        rest = [i for c, ids in children.items() if c not in taken for i in ids]
        del groups[area]
        groups.update({c: children[c] for c in taken})
        groups[area + REST] = rest


def _area_name(area: str) -> str:
    if area.endswith(REST):
        return f"{area.removesuffix(REST)} (the rest)"
    return area or "(top level)"


# ------------------------------------------------------------------ shared helpers


def _wrap(prefix: str, items: Iterable[str], width: int = 110) -> list[str]:
    out: list[str] = []
    line = prefix
    for item in items:
        if line != prefix and len(line) + len(item) + 2 > width:
            out.append(line.rstrip(", "))
            line = " " * len(prefix)
        line += item + ", "
    if line.strip():
        out.append(line.rstrip(", "))
    return out


def _cut(text: str, width: int = 150) -> str:
    return text if len(text) <= width else text[: width - 3] + "..."


def _in(path: str, under: str | None) -> bool:
    if not under:
        return True
    folder = under.strip("/")
    return path == folder or path.startswith(folder + "/")


#: The field that holds a row's kind, for the sections whose rows have one.
KIND_FIELD = {"units": "kind", "dependencies": "kind", "runtime": "kind",
              "entry_points": "what", "literals": "kind", "tables": "kind"}  # fmt: skip


def select(result: dict[str, Any], view: View) -> dict[str, Any]:
    """The survey data cut down to the asked sections and rows, every field kept."""
    out = {k: v for k, v in result.items() if not isinstance(v, list)}
    for name in view.sections or [k for k, v in result.items() if isinstance(v, list)]:
        rows = result.get(name)
        if isinstance(rows, list) and all(isinstance(r, dict) for r in rows):
            out[name] = _select(rows, view, "path", KIND_FIELD.get(name))
        elif rows is not None:
            out[name] = rows
    return out


def _select(rows: list[Row], view: View, path: str, kind: str | None) -> list[Row]:
    return [
        r
        for r in rows
        if _in(str(r.get(path) or ""), view.under)
        and (not view.kinds or kind is None or r.get(kind) in view.kinds)
    ]


def sample(
    rows: list[Row], count: int, *, kind: Callable[[Row], str], path: Callable[[Row], str],
    weight: Callable[[Row], int] = lambda r: 1,
) -> list[Row]:  # fmt: skip
    """The rows that say the most: every kind once before any kind twice, main code first.

    Within a kind, rows in main code come before tooling, examples and tests,
    and heavier rows (more matches) first.
    """
    order: dict[str, int] = {}
    buckets: dict[str, list[Row]] = {}
    for row in rows:
        order.setdefault(kind(row), len(order))
        buckets.setdefault(kind(row), []).append(row)
    keyed: list[tuple[tuple[int, int, int], Row]] = []
    for name, bucket in buckets.items():
        bucket.sort(key=lambda r: (PLACE_ORDER[place_of(path(r))], -weight(r), path(r)))
        for rank, row in enumerate(bucket):
            keyed.append(((rank, PLACE_ORDER[place_of(path(row))], order[name]), row))
    keyed.sort(key=lambda kr: kr[0])
    return [row for _, row in keyed[:count]]


def long_list(
    name: str,
    title: str,
    rows: list[Row],
    view: View,
    *,
    line: Callable[[Row], str],
    kind: Callable[[Row], str],
    path: Callable[[Row], str],
    weight: Callable[[Row], int] = lambda r: 1,
    values: Callable[[Row], Iterable[str]] | None = None,
) -> list[str]:
    """A section of rows: all of them if few, else counts, folders, a sample and a hint."""
    out = [f"## {title}"]
    if view.full or len(rows) <= view.limit * 3:
        return out + [line(r) for r in rows]
    view.summarised.append(name)
    out[0] += f": {len(rows)} rows, summarised"
    kinds = Counter(kind(r) for r in rows)
    out += _wrap("  by kind: ", (f"{k} {n}" for k, n in kinds.most_common()))
    if values is not None:
        out.append("  most common, per kind:")
        for k, _count in kinds.most_common(8):
            seen = Counter(v for r in rows if kind(r) == k for v in values(r))
            top = [f"{v[:40]} x{c}" if c > 1 else v[:40] for v, c in seen.most_common(6)]
            more = len(seen) - len(top)
            out += _wrap(f"    {k:<16} ", top + ([f"+{more} more"] if more > 0 else []))
    main = [r for r in rows if place_of(path(r)) == "main"]
    elsewhere: dict[str, Counter[str]] = {}
    for row in rows:
        place, folder = placed(path(row))
        if place != "main":
            elsewhere.setdefault(place, Counter())[folder or "(top level)"] += 1
    # Main code is what an atlas maps, so it gets the folder table. With none
    # (a filter that only kept tests, say), the table is of everything shown.
    table = main or rows
    grouped = areas([path(r) for r in table], most=max(6, view.limit))
    label = "main code" if main else "everything shown"
    out.append(f"  {label} by folder ({len(table)} rows; top kinds):")
    for area in sorted(grouped):
        members = [table[i] for i in grouped[area]]
        top = ", ".join(f"{k} {n}" for k, n in Counter(kind(r) for r in members).most_common(3))
        out.append(f"    {_area_name(area):<40} {len(members):>5}  {top}")
    for place in sorted(elsewhere, key=PLACE_ORDER.__getitem__):
        folders = elsewhere[place]
        top = [f"{f} {n}" for f, n in folders.most_common(5)]
        more = [f"+{len(folders) - len(top)} more folders"] if len(folders) > len(top) else []
        total = sum(folders.values())
        out += _wrap(f"  in {place} ({total} row{'s' if total > 1 else ''}): ", top + more)
    # With the common values listed, fewer sample rows are needed.
    count = view.limit // 2 if values is not None else view.limit
    picked = sample(rows, count, kind=kind, path=path, weight=weight)
    out.append(f"  {len(picked)} of them, every kind once before any twice, main code first:")
    out += ["  " + _cut(line(r), 140) for r in sorted(picked, key=lambda r: (path(r), line(r)))]
    here = (view.under or "").strip("/")
    deeper = [a.rstrip("/") for a in grouped if not a.endswith(REST) and a.rstrip("/") != here]
    biggest = max(deeper, key=lambda a: len(grouped[a + "/" if a else a]), default=here)
    narrower = [f"--kind {k}" for k in view.kinds]
    if biggest:
        narrower.insert(0, f"--under {biggest}")
    out.append(
        f"  The rest: {view.hint(name, *narrower)}"
        f" (or --kind {kinds.most_common(1)[0][0]}, or --full for every row)"
    )
    return out


def render(result: dict[str, Any], view: View) -> str:
    """The text survey of one source."""
    git, totals = result["git"], result["totals"]
    listed = (
        "the files git tracks, plus new files it does not ignore"
        if result["listing"] == "git"
        else "every file except well-known build and cache folders (no git here)"
    )
    out = [
        f"# {result['source']}: {totals['files']} files, {totals['loc']} non-blank lines",
        f"revision {git['revision'] or '?'} on {git['branch'] or '?'}, {git['url'] or 'no remote'}",
        f"counted: {listed}",
    ]
    if view.filtered:
        shown = [f"under {view.under}"] if view.under else []
        shown += [f"kind {', '.join(view.kinds)}"] if view.kinds else []
        out.append(f"showing only rows {' and '.join(shown)}")
    for name, sec in SECTIONS.items():
        if view.sections and name not in view.sections:
            continue
        if view.filtered and not view.sections and not sec.rows:
            continue
        lines = sec.render(result, view)
        if lines:
            out += ["", *lines]
    if view.summarised:
        out += [
            "",
            f"## Summarised here: {', '.join(view.summarised)}",
            f"  Print one in full: {view.hint('<name>', '--full')}",
            "  Narrow it first with --under <folder> and --kind <kind>, which also work together.",
            "  `--format json` always holds every row.",
        ]
    return "\n".join(out) + "\n"


# ------------------------------------------------------------------ the sections


@section("guidance", "Read first (role, why)", rows=True)
def _guidance(result: dict[str, Any], view: View) -> list[str]:
    rows = _select(result["guidance"], view, "path", None)
    if not (view.full or view.sections):
        rows = _fold_alike(rows)
    limit = len(rows) if view.full or view.sections else min(view.limit, len(rows))
    out = ["## Read first (role, why)"]
    out += [f"  {g['path']:<44} {g['role']:<9} {g['reason']}" for g in rows[:limit]]
    more = len(rows) - limit + (0 if view.filtered else result.get("guidance_more", 0))
    if len(rows) > limit:
        view.summarised.append("guidance")
        out.append(f"  ... and {more} more documents: {view.hint('guidance')}")
    elif more:
        out.append(f"  ... and {more} more documents, ranked lower")
    return out


#: How many documents of one name and score are listed before the rest become one row.
ALIKE_SHOWN = 3


def _fold_alike(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Thirty packages each with a README are one fact, not thirty rows.

    Documents below the top folder that share a file name, role and score keep their
    first few (the survey ranks them by how much code they sit beside) and the rest
    become one row that says how many and where.
    """
    groups: dict[tuple[str, str, int], list[dict[str, Any]]] = {}
    for row in rows:
        path = str(row["path"])
        if "/" in path:
            key = (path.rsplit("/", 1)[-1], str(row["role"]), int(row.get("score", 0)))
            groups.setdefault(key, []).append(row)
    out: list[dict[str, Any]] = []
    folded: set[tuple[str, str, int]] = set()
    for row in rows:
        path = str(row["path"])
        key = (path.rsplit("/", 1)[-1], str(row["role"]), int(row.get("score", 0)))
        alike = groups.get(key, []) if "/" in path else []
        if len(alike) <= ALIKE_SHOWN + 1:
            out.append(row)
        elif any(row is r for r in alike[:ALIKE_SHOWN]):
            out.append(row)
        elif key not in folded:
            folded.add(key)
            rest = alike[ALIKE_SHOWN:]
            tops = sorted({str(r["path"]).split("/", 1)[0] for r in rest})
            where = ", ".join(tops[:3]) + (", ..." if len(tops) > 3 else "")
            out.append({
                "path": f"{len(rest)} more {key[0]} (under {where})",
                "role": key[1],
                "reason": "one per part: read the one for the part you are mapping",
            })  # fmt: skip
    return out


@section("ecosystems", "Field guides (read each before phase 2)", rows=False)
def _ecosystems(result: dict[str, Any], view: View) -> list[str]:
    guides = [e for e in result["ecosystems"] if e["guide"]]
    width = 100 if len(guides) > view.limit and not view.full else 1000
    return ["## Field guides (read each before phase 2)"] + [
        _cut(f"  codeatlas guide {e['name']:<10} {e['description']}", width) for e in guides
    ]


@section("languages", "Languages (files, lines, role)", rows=False)
def _languages(result: dict[str, Any], view: View) -> list[str]:
    out = ["## Languages (files, lines, role)"] + [
        f"  {x['language']:<16} {x['files']:>5} {x['loc']:>8}  {x['role']}"
        for x in result["languages"]
    ]
    # A lone lock file or dotfile is not a stack nobody knows: name endings with some weight.
    unclaimed = [x for x in result.get("unclaimed") or [] if x["files"] >= 3 or x["loc"] >= 100]
    if unclaimed:
        files = sum(x["files"] for x in unclaimed)
        lines = sum(x["loc"] for x in unclaimed)
        out += [
            f"  No pack names these ({files} files, {lines} lines). They count in the totals,",
            "  not above, and no pack finds their units, entries or references: read them",
            "  yourself. A pack can name them (docs/extending.md, An ecosystem pack).",
        ]
        shown = unclaimed[: view.limit]
        out += [f"  {x['ending']:<16} {x['files']:>5} {x['loc']:>8}" for x in shown]
        if len(unclaimed) > len(shown):
            out.append(f"  ... {len(unclaimed) - len(shown)} more endings (--format json)")
    return out


def _unit_line(u: Row) -> str:
    return f"  {u['kind']:<15} {u['name']:<28} {u['path']}  {u['detail'] or ''}"


@section("units", "Build units")
def _units(result: dict[str, Any], view: View) -> list[str]:
    rows = _select(result["units"], view, "path", "kind")
    return long_list(
        "units", "Build units", rows, view, line=_unit_line,
        kind=lambda u: u["kind"], path=lambda u: u["path"],
    )  # fmt: skip


@section("dependencies", "Dependencies between units (project) and on packages")
def _dependencies(result: dict[str, Any], view: View) -> list[str]:
    deps = _select(result["dependencies"], view, "path", "kind")
    lines: dict[tuple[str, str], Row] = {}
    for dep in deps:
        key = (dep["unit"], dep["kind"])
        row = lines.setdefault(key, {"unit": dep["unit"], "kind": dep["kind"],
                                     "path": dep["path"], "on": []})  # fmt: skip
        if dep["on"] not in row["on"]:
            row["on"].append(dep["on"])
    rows = list(lines.values())

    def line(r: Row) -> str:
        names = r["on"] if view.full else r["on"][:12]
        more = f", +{len(r['on']) - len(names)} more" if len(r["on"]) > len(names) else ""
        return f"  {r['unit']} -> [{r['kind']}] {', '.join(names)}{more}"

    return long_list(
        "dependencies", "Dependencies between units (project) and on packages", rows, view,
        line=line, kind=lambda r: r["kind"], path=lambda r: r["path"],
        weight=lambda r: len(r["on"]), values=lambda r: r["on"],
    )  # fmt: skip


@section("references", "References between folders", rows=False)
def _references(result: dict[str, Any], view: View) -> list[str]:
    pairs = result.get("reference_pairs")
    if not pairs:
        return []
    out = [f"## References between folders ({pairs} file pairs. Run: codeatlas refs)"]
    return out + [f"  {a} -> {b}  x{n}" for a, b, n in result["references_by_folder"]]


@section("runtime", "Runtime (from container files)")
def _runtime(result: dict[str, Any], view: View) -> list[str]:
    rows = _select(result["runtime"], view, "path", "kind")
    return long_list(
        "runtime", "Runtime (from container files)", rows, view,
        line=lambda r: f"  {r['kind']:<8} {r['name']:<24} {r['path']}:{r['line']}  "
        f"{r['detail'] or ''}",
        kind=lambda r: r["kind"], path=lambda r: r["path"], values=lambda r: [r["name"]],
    )  # fmt: skip


def _entry_line(e: Row) -> str:
    count = f" x{e['count']}" if e["count"] > 1 else ""
    kind = e.get("trigger_kind") or "?"
    return f"  {e['what']:<18} {kind:<9} {e['path']}:{e['line'] or 1}{count}  {e['name'][:60]}"


@section("entry_points", "Entry point candidates (confirm each by opening it)")
def _entry_points(result: dict[str, Any], view: View) -> list[str]:
    rows = _select(result["entry_points"], view, "path", "what")
    return long_list(
        "entry_points", "Entry point candidates (confirm each by opening it)", rows, view,
        line=_entry_line, kind=lambda e: e["what"], path=lambda e: e["path"],
        weight=lambda e: int(e.get("count") or 1),
    )  # fmt: skip


def _literal_line(x: Row) -> str:
    return (
        f"  {x['kind']:<10} {x['value'][:40]:<40} {x['path']}:{x['line']}"
        + "".join(f"  {k}={v}" for k, v in (x.get("detail") or {}).items())
        + (f"  ({x['role']})" if x.get("role") else "")
    )


@section("literals", "Names other programs must agree on (kind, value, where)")
def _literals(result: dict[str, Any], view: View) -> list[str]:
    rows = _select(result.get("literals", []), view, "path", "kind")
    if not rows:
        return []
    return long_list(
        "literals", "Names other programs must agree on (kind, value, where)", rows, view,
        line=_literal_line, kind=lambda x: x["kind"], path=lambda x: x["path"],
        values=lambda x: [x["value"]],
    )  # fmt: skip


def _table_line(t: Row) -> str:
    store = f"  store={t['store']}" if t.get("store") else ""
    detail = "".join(f"  {k}={v}" for k, v in (t.get("detail") or {}).items())
    return f"  {t['kind']:<10} {t['name'][:40]:<40} {t['path']}:{t['line']}{store}{detail}"


@section("tables", "Tables and collections the code defines (kind, name, where)")
def _tables(result: dict[str, Any], view: View) -> list[str]:
    rows = _select(result.get("tables", []), view, "path", "kind")
    if not rows:
        return []
    return long_list(
        "tables", "Tables and collections the code defines (kind, name, where)", rows, view,
        line=_table_line, kind=lambda t: t["kind"], path=lambda t: t["path"],
        values=lambda t: [t["name"]],
    )  # fmt: skip


@section("tree", "Folders (files, lines)")
def _tree(result: dict[str, Any], view: View) -> list[str]:
    rows = _select(result["tree"], view, "path", None)
    out = ["## Folders (files, lines)"]
    most = view.limit * 2
    if view.full or len(rows) <= most * 3 // 2:
        return out + [f"  {t['path']:<50} {t['files']:>5} {t['loc']:>8}" for t in rows]
    view.summarised.append("tree")
    by_path = {t["path"]: t for t in rows}
    children: dict[str, list[str]] = {}
    for t in rows:
        parent = t["path"].rsplit("/", 1)[0] if "/" in t["path"] else ""
        if parent != t["path"]:
            children.setdefault(parent if parent in by_path else "", []).append(t["path"])
    top = view.under.strip("/") if view.under and view.under.strip("/") in by_path else ""
    shown = set(children.get(top, [])) | ({top} if top else set())
    opened = {top}
    while True:
        closed = [p for p in shown if p not in opened and children.get(p)]
        closed.sort(key=lambda p: -by_path[p]["files"])
        grow = next((p for p in closed if len(shown) + len(children[p]) <= most), None)
        if grow is None:
            break
        shown |= set(children[grow])
        opened.add(grow)
    out[0] += f": {len(shown)} of {len(rows)} folders, the biggest opened first"
    for p in sorted(shown):
        hidden = len(children.get(p, [])) if p not in opened else 0
        more = f"  +{hidden} subfolders" if hidden else ""
        out.append(f"  {p:<50} {by_path[p]['files']:>5} {by_path[p]['loc']:>8}{more}")
    biggest = max((p for p in shown if p not in opened and children.get(p)),
                  key=lambda p: by_path[p]["files"], default=None)  # fmt: skip
    if biggest:
        out.append(f"  The rest: {view.hint('tree', '--under', biggest)}")
    return out


@section("largest_files", "Largest code files (non-blank lines)")
def _largest(result: dict[str, Any], view: View) -> list[str]:
    rows = _select(result["largest_files"], view, "path", None)
    return ["## Largest code files (non-blank lines)"] + [
        f"  {f['loc']:>6}  {f['path']}" for f in rows
    ]


@section("ignored", "Left out, and the rule that left it out", rows=False)
def _ignored(result: dict[str, Any], view: View) -> list[str]:
    rows = result["ignored"]
    limit = len(rows) if view.full else max(view.limit, 15)
    out = ["## Left out, and the rule that left it out"]
    out += [
        f"  {d['path']:<44} {d['rule']}" + (f"  ({d['files']} files)" if d["files"] else "")
        for d in rows[:limit]
    ]
    if len(rows) > limit:
        view.summarised.append("ignored")
        out.append(f"  ... and {len(rows) - limit} more: {view.hint('ignored', '--full')}")
    out.append("  To count something back in, add a glob to the source's `include`.")
    kept = result.get("kept") or []
    if kept:
        out.append(
            f"  Kept {len(kept)} manifest(s) an ignore glob matched (a manifest is never ignored):"
        )
        out += [f"    {d['path']}  ({d['rule']})" for d in kept[:10]]
    code = result.get("ignored_code") or []
    if code:
        folders = sorted({p.rsplit("/", 1)[0] if "/" in p else "." for p in code})
        out.append(
            f"  WARNING: the source's ignore removes {len(code)} code file(s) in "
            f"{len(folders)} folder(s): {', '.join(folders[:8])}"
            + (" ..." if len(folders) > 8 else "")
            + ". Code stays in the map, generated code too: drop those globs."
        )
    return out
