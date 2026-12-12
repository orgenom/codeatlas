"""Glossary candidates: the team's words, from files it keeps and names it repeats.

Reads glossary files in three common shapes (definition lines, headings with a
paragraph, two-column tables) as ``read`` terms with their meaning. Words that come
up again and again in entity names are offered as candidates with no meaning: a
model defines them with evidence, and a person agrees.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

#: File names (any folder) read as glossaries.
NAMES = re.compile(r"(^|/)(glossary|terms|terminology|vocabulary)\.(md|markdown|txt|rst)$", re.I)
#: Words too common in code names to be the team's own.
COMMON = set(
    """a an and the of for to in on by with app apps api core common shared util utils utility
    helper helpers service services manager managers handler handlers controller controllers model
    models view views test tests spec specs main index base lib libs src source sources data type
    types config configs settings module modules package packages client clients server servers
    impl interface interfaces abstract default internal public private new old misc tools tool
    script scripts build dist assets asset resources resource file files ui web http json
    db sql""".split()
)


@dataclass
class Found:
    term: str
    means: str | None
    file: str | None = None
    count: int = 0

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"term": self.term}
        if self.means:
            out["means"] = self.means
        if self.file:
            out["file"] = self.file
        if self.count:
            out["count"] = self.count
        return out


_DEF = re.compile(r"^\s*[-*]?\s*\*\*(?P<t>[^*]{1,60})\*\*\s*[:—–-]+\s*(?P<m>.+)$")
_PLAIN = re.compile(r"^\s*[-*]\s+(?P<t>[A-Z][\w' -]{0,40}?)\s*[:—–]\s+(?P<m>.{8,})$")
_ROW = re.compile(r"^\s*\|\s*(?P<t>[^|]{1,60}?)\s*\|\s*(?P<m>[^|]{4,}?)\s*\|")
_HEAD = re.compile(r"^#{2,4}\s+(?P<t>.{1,60}?)\s*$")


def _clean(text: str) -> str:
    text = re.sub(r"[*_`]", "", text).strip()
    return text[:200]


def parse(text: str, file: str | None = None) -> list[Found]:
    """Terms in one glossary file."""
    out: list[Found] = []
    lines = text.splitlines()
    heading: str | None = None
    for i, line in enumerate(lines):
        for pattern in (_DEF, _PLAIN):
            match = pattern.match(line)
            if match:
                out.append(Found(_clean(match["t"]), _clean(match["m"]), file))
                break
        else:
            row = _ROW.match(line)
            if (
                row
                and not set(row["t"]) <= set("-: ")
                and row["t"].lower() not in ("term", "word", "name")
            ):
                if i + 1 < len(lines) and set(lines[i + 1].replace("|", "").strip()) <= set("-: "):
                    continue  # a header row
                out.append(Found(_clean(row["t"]), _clean(row["m"]), file))
                continue
            head = _HEAD.match(line)
            if head:
                heading = _clean(head["t"])
                continue
            if heading and line.strip():
                out.append(Found(heading, _clean(line), file))
                heading = None
    seen: set[str] = set()
    unique = []
    for found in out:
        key = found.term.lower()
        if key not in seen:
            seen.add(key)
            unique.append(found)
    return unique


def read(root: Path, files: Iterable[str]) -> list[Found]:
    out: list[Found] = []
    for path in files:
        if NAMES.search(path):
            try:
                out.extend(parse((root / path).read_text(encoding="utf-8", errors="replace"), path))
            except OSError:
                continue
    return out


def _words(name: str) -> list[str]:
    spaced = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", name)
    return [w for w in re.split(r"[^A-Za-z0-9]+", spaced.lower()) if len(w) > 2 and not w.isdigit()]


def repeated(names: Iterable[str], known: Iterable[str] = (), limit: int = 20) -> list[Found]:
    """Words that keep coming up in entity names and are not code's common words."""
    known_words = {w for k in known for w in _words(k)}
    counts: Counter[str] = Counter()
    for name in names:
        for word in set(_words(name)):
            if word not in COMMON and word not in known_words:
                counts[word] += 1
    return [Found(w, None, count=n) for w, n in counts.most_common(limit) if n >= 2]
