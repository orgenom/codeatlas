"""Recipe candidates mined from git: what else changes when a new file is added.

"The last five endpoints each touched the same four places" is a recipe nobody wrote
down. For each folder where files keep being added, this finds the other files that
changed in most of those same commits. The model turns a candidate into steps; a
person agrees. Needs the ``git`` program; without it there are no candidates.
"""

from __future__ import annotations

import subprocess
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any

from ..paths import normalise

#: Commits read, newest first.
DEPTH = 600
#: Additions to a folder before it can have a recipe.
MIN_ADDS = 3
#: Share of those commits a file must also change in.
MIN_SHARE = 0.6
#: Commits that touch more files than this are sweeps (renames, formatting), not recipes.
MAX_FILES = 40


@dataclass
class Recipe:
    folder: str
    adds: int
    also: list[tuple[str, float]]
    examples: list[str]

    def to_dict(self) -> dict[str, Any]:
        return {
            "adds_in": self.folder,
            "commits": self.adds,
            "also_changes": [{"path": p, "share": round(s, 2)} for p, s in self.also],
            "example_commits": self.examples,
        }


def _log(root: Path) -> str | None:
    try:
        done = subprocess.run(
            ["git", "-C", str(root), "log", "--no-merges", f"-n{DEPTH}", "--name-status",
             "--format=\x1e%h"],
            capture_output=True, text=True, timeout=60, check=False,
        )  # fmt: skip
    except (OSError, subprocess.TimeoutExpired):
        return None
    return done.stdout if done.returncode == 0 else None


def parse(text: str) -> list[tuple[str, list[str], list[str]]]:
    """(sha, added, changed) per commit, from ``git log --name-status --format=<RS>%h``."""
    out: list[tuple[str, list[str], list[str]]] = []
    for block in text.split("\x1e")[1:]:
        head, _, rest = block.partition("\n")
        added, changed = [], []
        for line in rest.splitlines():
            parts = line.split("\t")
            if len(parts) < 2:
                continue
            status, path = parts[0], normalise(parts[-1])
            (added if status.startswith("A") else changed).append(path)
        out.append((head.strip(), added, changed))
    return out


def mine(
    commits: list[tuple[str, list[str], list[str]]], keep: set[str] | None = None
) -> list[Recipe]:
    adds: dict[str, list[tuple[str, set[str]]]] = defaultdict(list)
    for sha, added, changed in commits:
        if not added or len(added) + len(changed) > MAX_FILES:
            continue
        touched = set(added) | set(changed)
        for folder in {str(PurePosixPath(p).parent) for p in added}:
            # The new files themselves are the thing; a changed index beside them is a step.
            new_here = {p for p in added if str(PurePosixPath(p).parent) == folder}
            others = touched - new_here
            adds[folder].append((sha, others))
    out: list[Recipe] = []
    for folder, seen in adds.items():
        if len(seen) < MIN_ADDS:
            continue
        counts: Counter[str] = Counter(p for _, others in seen for p in others)
        ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:8]
        also = [
            (p, n / len(seen))
            for p, n in ranked
            if n / len(seen) >= MIN_SHARE and (keep is None or p in keep)
        ]
        if also:
            out.append(
                Recipe(folder if folder != "." else "", len(seen), also, [s for s, _ in seen[:5]])
            )
    out.sort(key=lambda r: (-r.adds, r.folder))
    return out


def recipes(root: Path, files: list[str]) -> list[Recipe]:
    text = _log(root)
    return mine(parse(text), set(files)) if text else []
