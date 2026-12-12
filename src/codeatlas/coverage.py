"""Coverage: which files in a source does no entity account for?

"Exhaustive" is measured, not claimed. A file is covered when some entity's
source reference names it, a directory above it, or a glob matching it.

A reference to the whole source (``.``) is not counted: it accounts for
everything, so with it coverage would read 100% whatever the other entities
miss. Percentages are never rounded up to 100.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from pathlib import Path

from .files import ALWAYS_IGNORE, FALLBACK_IGNORE, list_files
from .files import _walk as walk
from .model import Atlas
from .ownership import is_catch_all
from .paths import covers

#: Kept for callers that still import it: the names ignored when a source has no git.
DEFAULT_IGNORE = ALWAYS_IGNORE + FALLBACK_IGNORE


def shown(percent: float) -> float:
    """A percentage to one decimal, rounded down, so 99.96 reads 99.9 and only 100 reads 100."""
    return 100.0 if percent >= 100 else math.floor(percent * 10) / 10


def percent_text(percent: float) -> str:
    """``100%`` only when it is, else one decimal rounded down: ``99.9%``."""
    value = shown(percent)
    return "100%" if value >= 100 else f"{value:.1f}%"


@dataclass
class SourceCoverage:
    source: str
    total: int = 0
    uncovered: list[str] = field(default_factory=list)
    #: Entities whose ``.`` reference was not counted.
    catch_all: list[str] = field(default_factory=list)

    @property
    def covered(self) -> int:
        return self.total - len(self.uncovered)

    @property
    def percent(self) -> float:
        return 100.0 if self.total == 0 else 100.0 * self.covered / self.total

    def to_dict(self) -> dict[str, object]:
        return {
            "source": self.source,
            "total": self.total,
            "covered": self.covered,
            "percent": shown(self.percent),
            "uncovered": self.uncovered,
            "catch_all": self.catch_all,
        }


def _walk(root: Path, ignore: list[str]) -> list[str]:
    """Every file under ``root`` that no ignore glob matches."""
    return walk(root, ignore)


def source_files(root: Path, ignore: list[str], include: list[str] | None = None) -> list[str]:
    """The files coverage is measured over: the same list the survey counts."""
    from .explore.ecosystems import pack_ignore

    return list_files(
        root,
        ignore=ignore,
        include=include or [],
        pack_ignore=lambda files: pack_ignore(files, root),
    ).files


def measure(atlas: Atlas, roots: dict[str, Path]) -> list[SourceCoverage]:
    """Measure coverage for every source that was given a local root."""
    results: list[SourceCoverage] = []
    for source in atlas.sources:
        root = roots.get(source.id)
        if root is None:
            continue
        refs = [(e.id, r.path) for e in atlas.entities for r in e.source if r.source == source.id]
        patterns = [path for _, path in refs if not is_catch_all(path)]
        include = (source.model_extra or {}).get("x-include") or []
        files = source_files(root, source.ignore, list(include))
        result = SourceCoverage(source=source.id, total=len(files))
        result.catch_all = sorted({eid for eid, path in refs if is_catch_all(path)})
        result.uncovered = [f for f in files if not any(covers(p, f) for p in patterns)]
        results.append(result)
    return results
