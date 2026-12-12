"""Folders built the same way: read one in full, ask the rest only what differs.

A file system, a network driver, a codec: big codebases repeat a shape dozens of
times. Each instance fills the same tables and makes the same registration
calls, which the interface reader reports as ``markers``. Sibling folders whose
markers mostly agree are one pattern. The most important one becomes the
exemplar. Its look-alikes get a short packet that carries the exemplar's answer.
"""

from __future__ import annotations

from dataclasses import dataclass

from .skeleton import parent_of

#: How alike two folders' markers must be (shared / all) to be one pattern.
ALIKE = 0.5
#: Fewer markers than this say too little to compare.
MIN_MARKERS = 3


@dataclass
class Family:
    exemplar: str
    alikes: list[str]
    markers: list[str]


def _alike(a: set[str], b: set[str]) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def families(
    ordered: list[str], markers: dict[str, set[str]], scope: str = "parent"
) -> list[Family]:
    """Group look-alike folders. ``ordered`` runs from most to least important.

    ``scope`` says who may be compared: ``parent`` (siblings only, the default, since
    look-alikes nearly always sit side by side) or ``all``.
    """
    found: list[Family] = []
    by_scope: dict[str, list[Family]] = {}
    for folder in ordered:
        mine = markers.get(folder, set())
        if len(mine) < MIN_MARKERS:
            continue
        key = parent_of(folder) if scope == "parent" else ""
        best, best_score = None, ALIKE
        for family in by_scope.get(key, []):
            score = _alike(mine, set(family.markers))
            if score >= best_score:
                best, best_score = family, score
        if best:
            best.alikes.append(folder)
        else:
            family = Family(folder, [], sorted(mine))
            by_scope.setdefault(key, []).append(family)
            found.append(family)
    return [f for f in found if f.alikes]
