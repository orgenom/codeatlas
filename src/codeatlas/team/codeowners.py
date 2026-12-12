"""Reading a CODEOWNERS file the way GitHub reads it.

- The file is ``.github/CODEOWNERS``, ``CODEOWNERS`` or ``docs/CODEOWNERS``; the first found wins.
- Patterns follow ``.gitignore`` rules, except that ``!`` negation and ``[ ]`` ranges do not
  work. Such lines are skipped and reported, as GitHub skips them.
- The last matching line wins. A line with a pattern and no owners means nobody owns it.
- ``docs/*`` owns the files directly in ``docs`` but not the ones in folders below it.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

#: Where GitHub looks, in the order it looks.
LOCATIONS = (".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS")


@dataclass(frozen=True)
class Line:
    pattern: str
    owners: tuple[str, ...]
    line: int


@dataclass
class CodeOwners:
    file: str
    lines: list[Line] = field(default_factory=list)
    #: ``(line number, why)`` for lines that were skipped.
    skipped: list[tuple[int, str]] = field(default_factory=list)

    def owners_of(self, path: str) -> tuple[Line | None, tuple[str, ...]]:
        """The line that decides a file's owners, and those owners. Last match wins."""
        for entry in reversed(self.lines):
            if matches(entry.pattern, path):
                return entry, entry.owners
        return None, ()


def find(root: Path) -> Path | None:
    for name in LOCATIONS:
        candidate = root / name
        if candidate.is_file():
            return candidate
    return None


def parse(text: str, file: str = "CODEOWNERS") -> CodeOwners:
    result = CodeOwners(file=file)
    for number, raw in enumerate(text.splitlines(), start=1):
        line = raw.split(" #", 1)[0].strip() if not raw.lstrip().startswith("#") else ""
        if not line:
            continue
        # A backslash escapes a space or a leading `#` in a pattern.
        parts = re.split(r"(?<!\\)\s+", line)
        pattern = parts[0].replace("\\ ", " ").replace("\\#", "#")
        if pattern.startswith("!"):
            result.skipped.append((number, "negation (!) does not work in CODEOWNERS"))
            continue
        if "[" in pattern and "]" in pattern:
            result.skipped.append((number, "character ranges ([ ]) do not work in CODEOWNERS"))
            continue
        result.lines.append(Line(pattern, tuple(parts[1:]), number))
    return result


def read(root: Path) -> CodeOwners | None:
    path = find(root)
    if path is None:
        return None
    rel = path.relative_to(root).as_posix()
    return parse(path.read_text(encoding="utf-8", errors="replace"), rel)


@lru_cache(maxsize=2048)
def _regex(pattern: str) -> re.Pattern[str]:
    anchored = pattern.startswith("/") or "/" in pattern.rstrip("/")
    dir_only = pattern.endswith("/")
    body = pattern.strip("/")
    last = body.rsplit("/", 1)[-1]
    out: list[str] = []
    i = 0
    while i < len(body):
        if body.startswith("**/", i):
            out.append("(?:.*/)?")
            i += 3
        elif body.startswith("/**", i) and i + 3 == len(body):
            out.append("/.*")
            i += 3
        elif body.startswith("**", i):
            out.append(".*")
            i += 2
        elif body[i] == "*":
            out.append("[^/]*")
            i += 1
        elif body[i] == "?":
            out.append("[^/]")
            i += 1
        else:
            out.append(re.escape(body[i]))
            i += 1
    prefix = "" if anchored else "(?:.*/)?"
    if dir_only:
        tail = "/.*"
    elif "*" in last or "?" in last:
        # `docs/*` names the files in docs, not the folders below it.
        tail = ""
    else:
        tail = "(?:/.*)?"
    return re.compile(f"^{prefix}{''.join(out)}{tail}$")


def matches(pattern: str, path: str) -> bool:
    """True if a CODEOWNERS pattern applies to a file path (POSIX, relative to the root)."""
    if pattern == "*":
        return True
    return _regex(pattern).match(path.strip("/")) is not None
