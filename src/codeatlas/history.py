"""History overlay: where the code keeps changing, mined from git.

Reads ``git log`` for each source that has a local root and writes an overlay
file next to the atlas. The overlay carries two things the code itself cannot
show:

* per entity: how many commits touched it (``churn``), how many people, how
  long ago, and a ``hotspot`` score (churn weighted by size when ``loc`` is known);
* ``couplings``: pairs of entities that keep changing in the same commits.
  When no relationship joins such a pair, that is a dependency nobody wrote down.

These numbers go stale with every commit, so they live beside the atlas and
not in it. The viewer merges ``<name>.overlay.json`` when it finds one. The
file's shape is :class:`codeatlas.model.overlay.Overlay`.
"""

from __future__ import annotations

import json
import math
import re
import subprocess
import sys
from bisect import bisect_right
from collections import Counter
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from itertools import combinations
from pathlib import Path
from typing import Any, Literal

from .model import Atlas, MetricDef
from .model.overlay import OVERLAY_VERSION, Coupling, EntityFacts, FactDef, Overlay, Timeline
from .ownership import Owners
from .paths import covers, ignored, normalise

_MARK = "\x1e"


def _def(**kw: object) -> MetricDef:
    return MetricDef.model_validate(kw)


METRIC_DEFS: dict[str, MetricDef] = {
    "churn": _def(label="Commits", unit="commits", kind="count", better="low", source="git",
                  description="How often this changed, over the history read."),
    "churn_90d": _def(label="Commits, last 90 days", unit="commits", kind="count", better="low",
                      source="git",
                      description="How busy this is now: changes in the 90 days before the date "
                                  "shown."),
    "churn_1y": _def(label="Commits, last year", unit="commits", kind="count", better="low",
                     source="git", description="Changes in the year before the date shown."),
    "authors": _def(label="Authors", unit="people", kind="count", source="git",
                    description="How many people changed this."),
    "owner_share": _def(label="Main author's share", kind="ratio", source="git",
                        description="Share of the commits made by the person who made most of "
                                    "them. 1 means one person; low means many hands."),
    "age_days": _def(label="Last changed", unit="days ago", kind="duration", source="git",
                     description="Days since the last change."),
    "first_days": _def(label="Age", unit="days", kind="duration", source="git",
                       description="Days since the first change git has for it, within the "
                                   "history read."),
    "growth": _def(label="Lines added, net", unit="lines", kind="count", source="git",
                   description="Lines added minus lines removed, over the history read."),
    "hotspot": _def(label="Hotspot", kind="count", better="low", source="git",
                    description="Change frequency weighted by size. High means busy and big."),
}  # fmt: skip

#: What each kind of fact in the overlay is called, for the viewer's "where from" line.
FACT_DEFS: dict[str, FactDef] = {
    "owner": FactDef(label="Main author", source="git",
                     description="Who made most of the commits. Leave out with --counts-only."),
}  # fmt: skip


@dataclass
class Commit:
    sha: str
    author: str
    when: datetime
    files: list[str]
    #: Display name, for the main-author fact. Empty when the log did not carry it.
    name: str = ""
    #: Lines added and removed per file, from ``--numstat``. Empty for a name-only log.
    changes: dict[str, tuple[int, int]] = field(default_factory=dict)


def parse_log(text: str) -> list[Commit]:
    """Parse ``git log --numstat --format=<mark>%H|%ae|%aI|%an``.

    A plain ``--name-only`` log parses too: then no line counts are known.
    """
    commits: list[Commit] = []
    for block in text.split(_MARK)[1:]:
        head, _, rest = block.partition("\n")
        parts = head.split("|")
        sha, author, when = (parts + ["", "", ""])[:3]
        name = "|".join(parts[3:]).strip()
        try:
            stamp = datetime.fromisoformat(when.strip())
        except ValueError:
            continue
        files: list[str] = []
        changes: dict[str, tuple[int, int]] = {}
        for line in rest.splitlines():
            if not line.strip():
                continue
            cells = line.split("\t")
            if len(cells) == 3 and _COUNT.fullmatch(cells[0]) and _COUNT.fullmatch(cells[1]):
                path = normalise(cells[2].strip())
                added = int(cells[0]) if cells[0] != "-" else 0
                removed = int(cells[1]) if cells[1] != "-" else 0
                changes[path] = (added, removed)
                files.append(path)
            else:
                files.append(normalise(line.strip()))
        commits.append(Commit(sha, author, stamp, files, name, changes))
    return commits


_COUNT = re.compile(r"\d+|-")


def _is_partial_clone(root: Path) -> bool:
    """True when ``root`` is a promisor / partial clone where ``--numstat`` would fetch blobs."""
    for args in (
        ["config", "--get-regexp", r"^remote\..*\.promisor$"],
        ["config", "--get", "extensions.partialclone"],
        ["config", "--get-regexp", r"^remote\..*\.partialclonefilter$"],
    ):
        try:
            done = subprocess.run(  # noqa: S603 - fixed program and arguments
                ["git", "-C", str(root), *args],  # noqa: S607
                capture_output=True, text=True, check=False,
            )  # fmt: skip
        except OSError:
            return False
        if done.returncode == 0:
            lines = [ln.strip() for ln in done.stdout.splitlines() if ln.strip()]
            if "promisor" in args[-1]:
                if any(ln.lower().endswith("true") for ln in lines):
                    return True
            elif lines:
                return True
    return False


def read_log(root: Path, limit: int) -> list[Commit]:
    partial = _is_partial_clone(root)
    if partial:
        print(
            f"{root}: partial clone detected; reading --name-only to skip network blob fetches.",
            file=sys.stderr,
        )
    stat_flag = "--name-only" if partial else "--numstat"
    try:
        done = subprocess.run(  # noqa: S603 - fixed program and arguments
            ["git", "-C", str(root), "log", f"-n{limit}", "--no-merges",  # noqa: S607
             stat_flag, "--no-renames",
             f"--format={_MARK}%H|%ae|%aI|%an", "--relative", "--", "."],
            capture_output=True, text=True, check=True, encoding="utf-8", errors="replace",
        )  # fmt: skip
    except (OSError, subprocess.CalledProcessError) as exc:
        raise SystemExit(f"{root}: could not read git history ({exc}).") from exc
    return parse_log(done.stdout)


def timeline_dates(first: datetime, now: datetime, most: int = 80) -> list[datetime]:
    """Ends of the buckets a history is cut into: weeks, months or quarters, oldest first.

    The last one is ``now``, so the last point of every series is the present.
    """
    span = max(1, (now - first).days)
    step_months = 0 if span <= 120 else 1 if span <= 3 * 365 else 3
    out: list[datetime] = []
    if step_months == 0:
        at = first + timedelta(days=7)
        while at < now:
            out.append(at)
            at += timedelta(days=7)
    else:
        year, month = first.year, first.month
        while True:
            month += step_months
            year, month = year + (month - 1) // 12, (month - 1) % 12 + 1
            at = datetime(year, month, 1, tzinfo=now.tzinfo or UTC)
            if at >= now:
                break
            out.append(at)
    # A bucket ending a few days before now would show the present twice.
    step = timedelta(days=7 if step_months == 0 else 30 * step_months)
    if out and now - out[-1] < step / 4:
        out.pop()
    out.append(now)
    if len(out) > most:  # Too fine for a slider: keep every n-th, always ending on now.
        every = -(-len(out) // most)
        out = out[::-1][::every][::-1]
        if out[-1] != now:
            out.append(now)
    return out


def build_overlay(
    atlas: Atlas,
    logs: dict[str, list[Commit]],
    *,
    now: datetime | None = None,
    max_files: int = 30,
    min_shared: int = 3,
    min_degree: float = 0.3,
    revisions: dict[str, str] | None = None,
    loc: dict[str, float] | None = None,
    names: bool = True,
) -> Overlay:
    """Turn commit logs (one list per source id) into an overlay.

    ``loc`` gives today's lines of code per entity (from the atlas or a metrics
    overlay), so lines at earlier dates can be worked out backwards from the
    line counts git keeps. ``names`` False leaves author names out entirely.
    """
    now = now or datetime.now(UTC)
    entities = {e.id: e for e in atlas.entities}
    parents = {e.id: e.parent for e in atlas.entities}

    def chain(eid: str) -> list[str]:
        out, at, hops = [], eid, 0
        while at and at in entities and hops < 64:
            out.append(at)
            at, hops = parents.get(at), hops + 1
        return out

    # Per entity, what touched it or anything inside it: (when, author email, name, net lines).
    touches: dict[str, list[tuple[datetime, str, str, int]]] = {}
    pairs: Counter[tuple[str, str]] = Counter()
    pair_dates: dict[tuple[str, str], list[datetime]] = {}
    own_churn: Counter[str] = Counter()
    oldest: datetime | None = None

    for source in atlas.sources:
        # The tightest claim owns a file; line citations claim nothing (see ownership.py).
        owner = Owners(atlas.entities, source.id)
        log = logs.get(source.id, [])
        if log:
            first = min(c.when for c in log)
            oldest = first if oldest is None or first < oldest else oldest
        for commit in log:
            net: Counter[str] = Counter()
            touched: set[str] = set()
            for f in commit.files:
                if ignored(list(source.ignore), f):
                    continue
                eid = owner.of(f)
                if eid is None:
                    continue
                touched.add(eid)
                added, removed = commit.changes.get(f, (0, 0))
                for target in chain(eid):
                    net[target] += added - removed
            reach = {target for eid in touched for target in chain(eid)}
            for target in reach:
                touches.setdefault(target, []).append(
                    (commit.when, commit.author, commit.name, net[target])
                )
            for eid in touched:
                own_churn[eid] += 1
            # A sweeping commit (a rename, a reformat) says nothing about coupling.
            if 2 <= len(touched) <= max_files and len(commit.files) <= max_files:
                for a, b in combinations(sorted(touched), 2):
                    pairs[(a, b)] += 1
                    pair_dates.setdefault((a, b), []).append(commit.when)

    def ancestors(x: str) -> list[str]:
        out: list[str] = []
        at = entities[x].parent
        while at and at in entities and at not in out:
            out.append(at)
            at = entities[at].parent
        return out

    def paths(x: str) -> list[tuple[str, str]]:
        return [(r.source, normalise(r.path)) for r in entities[x].source if r.path]

    def nested(inner: str, outer: str) -> bool:
        """Every file ``inner`` cites lies inside something ``outer`` cites."""
        mine, theirs = paths(inner), paths(outer)
        return bool(mine) and all(
            any(s == t and p not in ("", ".") and covers(p, q) for t, p in theirs) for s, q in mine
        )

    def related(a: str, b: str) -> bool:
        """One holds the other, by parent or by files, so changing together is expected."""
        return a in ancestors(b) or b in ancestors(a) or nested(a, b) or nested(b, a)

    holds: dict[str, set[str]] = {eid: {eid} for eid in entities}
    for eid in entities:
        for up in ancestors(eid):
            holds[up].add(eid)
    pending = {a for pair in pairs for a in pair}
    for a in pending:
        holds[a] |= {x for x in entities if x != a and nested(x, a)}
    ends = [(r.from_, r.to) for r in atlas.relationships]

    def linked(a: str, b: str) -> bool:
        """A relationship joins them, or something each of them holds."""
        one, two = holds[a], holds[b]
        return any((f in one and t in two) or (f in two and t in one) for f, t in ends)

    made = {r.to for r in atlas.relationships if r.kind in ("generates", "publishes")}
    tests = {r.from_ for r in atlas.relationships if r.kind == "verifies"}

    def marked(x: str) -> set[str]:
        """The tags of an entity and everything above it."""
        out: set[str] = set()
        for e in (x, *ancestors(x)):
            out |= set(entities[e].tags)
        return out

    def expected(a: str, b: str) -> Literal["tests", "tooling", "generated"] | None:
        """Why two things may change together with no link: the atlas says what one is for."""
        for x in (a, b):
            if x in tests or "tests" in marked(x) or entities[x].kind == "test":
                return "tests"
        for x in (a, b):
            if marked(x) & {"tooling", "ci"}:
                return "tooling"
        for x in (a, b):
            if x in made or "generated" in marked(x):
                return "generated"
        return None

    dates = timeline_dates(oldest, now) if oldest else []
    loc = loc or {}

    def at(rows: list[tuple[datetime, str, str, int]], when: datetime) -> dict[str, float] | None:
        """The metrics as they stood on ``when``. None before the first commit."""
        upto = rows[: bisect_right([r[0] for r in rows], when)]
        if not upto:
            return None
        recent = [r for r in upto if (when - r[0]).days < 90]
        year = [r for r in upto if (when - r[0]).days < 365]
        out: dict[str, float] = {
            "churn": len(upto),
            "churn_90d": len(recent),
            "churn_1y": len(year),
            "authors": len({r[1] for r in upto}),
            "age_days": max(0, (when - upto[-1][0]).days),
        }
        return out

    out_entities: dict[str, EntityFacts] = {}
    for eid in sorted(touches):
        rows = sorted(touches[eid], key=lambda r: r[0])
        current = at(rows, now) or {}
        by_author = Counter(r[1] for r in rows)
        top, top_count = by_author.most_common(1)[0]
        size = loc.get(eid, entities[eid].metrics.get("loc"))
        metrics: dict[str, float] = {
            **current,
            "owner_share": round(top_count / len(rows), 2),
            "first_days": max(0, (now - rows[0][0]).days),
            "growth": sum(r[3] for r in rows),
            "hotspot": round(current["churn"] * (math.log10(size + 10) if size else 1.0), 2),
        }
        entry = EntityFacts(metrics=metrics)
        if names:
            name = next((r[2] for r in rows if r[1] == top and r[2]), "") or top.split("@")[0]
            entry.facts = {"owner": name}
        # Born inside the history read: before that date it did not exist.
        if oldest and rows[0][0] > oldest:
            entry.born = rows[0][0].isoformat(timespec="seconds")
        series: dict[str, list[float | None]] = {
            k: [] for k in ("churn", "churn_90d", "churn_1y", "authors", "age_days", "hotspot")
        }
        if size is not None:
            series["loc"] = []
        for when in dates:
            point = at(rows, when)
            later = sum(r[3] for r in rows if r[0] > when)
            lines = max(0.0, float(size) - later) if size is not None else None
            for key in ("churn", "churn_90d", "churn_1y", "authors", "age_days"):
                series[key].append(point[key] if point else None)
            series["hotspot"].append(
                round(point["churn"] * (math.log10(lines + 10) if lines else 1.0), 2)
                if point
                else None
            )
            if size is not None:
                series["loc"].append(round(lines or 0) if point or lines else 0)
        if dates:
            entry.series = series
        out_entities[eid] = entry

    couplings: list[Coupling] = []
    for (a, b), shared in pairs.items():
        degree = shared / min(own_churn[a], own_churn[b])
        if shared < min_shared or degree < min_degree or related(a, b):
            continue
        when = sorted(pair_dates[(a, b)])[min_shared - 1]
        joined = linked(a, b)
        couplings.append(
            Coupling(a=a, b=b, shared=shared, degree=round(degree, 2),
                     linked=joined, expected=None if joined else expected(a, b),
                     since=when.isoformat(timespec="seconds"))
        )  # fmt: skip
    couplings.sort(key=lambda c: (-c.degree, -c.shared, c.a, c.b))

    timeline: Timeline | None = None
    if dates and oldest is not None:
        timeline = Timeline(
            dates=[d.isoformat(timespec="seconds") for d in dates],
            commits=[
                sum(1 for log in logs.values() for c in log if lo < c.when <= hi)
                for lo, hi in zip([oldest - timedelta(seconds=1), *dates[:-1]], dates, strict=True)
            ],
        )
    return Overlay(
        overlay_version=OVERLAY_VERSION,
        kind="history",
        atlas=atlas.meta.title,
        generated_at=now.isoformat(timespec="seconds"),
        revisions=revisions or {},
        commits={source: len(log) for source, log in logs.items()},
        metric_defs=dict(METRIC_DEFS),
        fact_defs=dict(FACT_DEFS) if names else {},
        entities=out_entities,
        couplings=couplings,
        timeline=timeline,
    )


def render_overlay(overlay: Overlay) -> str:
    """The overlay as the file holds it."""
    # Defaults (empty sections, `public: false`) are left out: a reader fills them back in.
    data = overlay.model_dump(mode="json", by_alias=True, exclude_defaults=True)
    return json.dumps(data, indent=2) + "\n"


def overlay_path(atlas_file: Path) -> Path:
    name = atlas_file.name
    stem = name[: -len(".atlas.json")] if name.endswith(".atlas.json") else atlas_file.stem
    return atlas_file.with_name(f"{stem}.overlay.json")


def in_git(root: Path) -> bool:
    """True when ``root`` is inside a git work tree that git can read."""
    try:
        done = subprocess.run(  # noqa: S603 - fixed program and arguments
            ["git", "-C", str(root), "rev-parse", "--is-inside-work-tree"],  # noqa: S607
            capture_output=True, text=True, check=False,
        )  # fmt: skip
    except OSError:
        return False
    return done.returncode == 0 and done.stdout.strip() == "true"


def write_history(
    atlas: Atlas,
    atlas_file: Path,
    roots: dict[str, Path],
    *,
    commits: int = 2000,
    out: str | Path | None = None,
    **options: Any,
) -> tuple[Path, Overlay] | None:
    """Read the git history of every root and write the overlay beside the atlas.

    None, and nothing written, when no root is in a git repository. ``options`` go to
    :func:`build_overlay`.
    """
    from .measure import metrics_path

    logs = {source: read_log(root, commits) for source, root in roots.items() if in_git(root)}
    if not logs:
        return None
    # Today's line counts let the timeline work sizes out backwards.
    # A metrics overlay beside the atlas is fresher than the atlas.
    loc: dict[str, float] = {}
    measured = metrics_path(atlas_file)
    if measured.is_file():
        data = json.loads(measured.read_text(encoding="utf-8"))
        for eid, entry in (data.get("entities") or {}).items():
            value = (entry.get("metrics") or {}).get("loc")
            if isinstance(value, int | float):
                loc[eid] = value
    overlay = build_overlay(atlas, logs, loc=loc, **options)
    target = Path(out) if out else overlay_path(atlas_file)
    target.write_text(render_overlay(overlay), encoding="utf-8")
    return target, overlay
