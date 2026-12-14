"""Which folders matter most: signals a script can measure, folded into one score.

A signal is a function ``(skeleton, folders, context) -> {folder: number}``,
registered with :func:`signal` under a name and a weight. Raw numbers are turned
into each folder's standing among the folders being ranked (0 to 1), so a signal
counted in thousands cannot drown one counted in units. The score is the
weighted mean of the standings.

The four here are the ones that have held up: who leans on a folder, where work
enters, how much it changes, and how big it is. Add a signal for a codebase that
knows more (crash counts, traffic, page views of its docs) by registering one.
"""

from __future__ import annotations

import subprocess
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field

from ...registry import Registry
from .interface import Digest
from .skeleton import Skeleton, parent_of


@dataclass
class Context:
    """What signals may use beyond the skeleton."""

    #: folder -> the digests of its files, when the plan has made them.
    digests: dict[str, list[Digest]] = field(default_factory=dict)
    #: file -> commits that touched it, when history is known.
    churn: dict[str, int] = field(default_factory=dict)


Signal = Callable[[Skeleton, list[str], Context], dict[str, float]]
#: Ranking signals with their default weights. Plugins: ``codeatlas.lazy.signals``.
SIGNALS: Registry[tuple[float, Signal]] = Registry("ranking signal", group="codeatlas.lazy.signals")


def signal(name: str, weight: float) -> Callable[[Signal], Signal]:
    """Register a ranking signal. ``weight`` is its share of the score before normalising."""

    def register(fn: Signal) -> Signal:
        SIGNALS.register(name, (weight, fn))
        return fn

    return register


def signals() -> dict[str, float]:
    """Registered signal names and their default weights."""
    return {name: weight for name, (weight, _) in SIGNALS.items()}


@signal("fan_in", 0.45)
def fan_in(sk: Skeleton, folders: list[str], ctx: Context) -> dict[str, float]:
    """Files elsewhere that link to this folder's files: what breaks if it changes."""
    return {f: float(sk.folder_fan_in(f)) for f in folders}


@signal("entries", 0.25)
def entries(sk: Skeleton, folders: list[str], ctx: Context) -> dict[str, float]:
    """Places where work starts here: system calls, init hooks, mains, registrations."""
    return {f: float(sum(len(d.entries) for d in ctx.digests.get(f, []))) for f in folders}


@signal("churn", 0.2)
def churn(sk: Skeleton, folders: list[str], ctx: Context) -> dict[str, float]:
    """Commits that touched this folder's files. Nothing when history is not known."""
    return {f: float(sum(ctx.churn.get(p, 0) for p in sk.files.get(f, []))) for f in folders}


@signal("size", 0.1)
def size(sk: Skeleton, folders: list[str], ctx: Context) -> dict[str, float]:
    return {f: float(sk.folder_loc(f)) for f in folders}


def _standing(values: dict[str, float]) -> dict[str, float]:
    """Each value's place among the others, 0 to 1. Ties share a place; all-zero gives zeros."""
    distinct = sorted(set(values.values()))
    if len(distinct) < 2:
        return dict.fromkeys(values, 0.0)
    place = {v: i / (len(distinct) - 1) for i, v in enumerate(distinct)}
    return {k: place[v] for k, v in values.items()}


@dataclass
class Ranked:
    folder: str
    score: float
    #: Raw value of each signal, to show why a folder stands where it does.
    why: dict[str, float]


def rank(
    sk: Skeleton, folders: list[str], ctx: Context, weights: dict[str, float] | None = None
) -> list[Ranked]:
    """Folders from most to least important. A signal that is zero everywhere is left out."""
    chosen = {**signals(), **(weights or {})}
    raw = {name: fn(sk, folders, ctx) for name, (_, fn) in SIGNALS.items() if chosen.get(name)}
    live = {name: values for name, values in raw.items() if any(values.values())}
    total = sum(chosen[name] for name in live) or 1.0
    standing = {name: _standing(values) for name, values in live.items()}
    out = [
        Ranked(
            folder,
            round(sum(chosen[n] * standing[n][folder] for n in live) / total, 4),
            {n: raw[n][folder] for n in raw},
        )
        for folder in folders
    ]
    out.sort(key=lambda r: (-r.score, r.folder))
    return out


def git_churn(sk: Skeleton, since: str = "1 year ago") -> dict[str, int]:
    """Commits per file from git. Empty for a shallow clone, where it would mean nothing."""
    try:
        shallow = subprocess.run(
            ["git", "-C", str(sk.root), "rev-parse", "--is-shallow-repository"],
            capture_output=True, text=True, timeout=30,
        ).stdout.strip()  # fmt: skip
        if shallow != "false":
            return {}
        log = subprocess.run(
            ["git", "-C", str(sk.root), "log", f"--since={since}", "--name-only", "--format="],
            capture_output=True, text=True, timeout=600,
        ).stdout  # fmt: skip
    except (OSError, subprocess.SubprocessError):
        return {}
    counts = Counter(line for line in log.splitlines() if line)
    return {path: n for path, n in counts.items() if parent_of(path) in sk.files}
