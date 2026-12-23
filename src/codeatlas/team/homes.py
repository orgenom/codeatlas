"""Homes: where one kind of thing lives, as patterns a script can check.

A home says "sound effects go in ``assets/audio/sfx/{area}/`` and are named
``sfx_{area}_{thing}_{nn}.ogg``". This module turns those patterns into regular
expressions, measures how many files already follow them, and finds folders that
look like homes nobody has written down yet.

Pattern words:

* ``{word}``: one folder (in ``where``) or one part of a name (in ``name``). The same
  word used twice must match the same text, so ``sfx/{area}/sfx_{area}_...`` keeps
  the folder and the name in step.
* ``{nn}``, ``{nnn}``...: digits.
* ``*`` one folder or part of a name, ``**`` any number of folders.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any

from ..paths import normalise

_TOKEN = re.compile(r"\{([a-z][a-z0-9_]*)\}|\*\*/?|\*", re.IGNORECASE)
_DIGITS = re.compile(r"^n+$")
#: Outliers kept per home. The count is always exact; the list is a sample.
MAX_OUTLIERS = 50


def base(where: str) -> str:
    """The literal folder a pattern starts in.

    `assets/audio/sfx/{area}/` gives `assets/audio/sfx`.
    """
    parts: list[str] = []
    for segment in normalise(where).strip("/").split("/"):
        if not segment or _TOKEN.search(segment):
            break
        parts.append(segment)
    return "/".join(parts)


def _translate(pattern: str, in_name: bool, seen: set[str]) -> str:
    out: list[str] = []
    pos = 0
    for match in _TOKEN.finditer(pattern):
        out.append(re.escape(pattern[pos : match.start()]))
        word, token = match.group(1), match.group(0)
        if word:
            if _DIGITS.match(word):
                out.append(r"\d+")
            elif word in seen:
                out.append(f"(?P={word})")
            else:
                seen.add(word)
                out.append(f"(?P<{word}>[^/]+?)" if in_name else f"(?P<{word}>[^/]+)")
        elif token.startswith("**"):
            out.append("(?:[^/]+/)*")
        else:
            out.append("[^/]*?" if in_name else "[^/]*")
        pos = match.end()
    out.append(re.escape(pattern[pos:]))
    return "".join(out)


def extension(path: str) -> str:
    suffix = PurePosixPath(path).suffix
    return suffix[1:].lower() if suffix else ""


@dataclass
class Pattern:
    """A home's patterns, compiled."""

    where: str
    name: str | None
    formats: list[str]
    folder: re.Pattern[str] = field(init=False)
    full: re.Pattern[str] = field(init=False)
    alone: re.Pattern[str] | None = field(init=False)
    base: str = field(init=False)

    def __post_init__(self) -> None:
        where = normalise(self.where).strip("/")
        seen: set[str] = set()
        # Translated with its closing slash, so a trailing `**` (any depth, none included)
        # takes the slash itself instead of leaving a second one to match.
        prefix = _translate(f"{where}/", False, seen) if where else ""
        self.base = base(self.where)
        self.folder = re.compile(f"^{prefix}[^/]+$")
        if self.name:
            name = _translate(self.name, True, set(seen))
            self.full = re.compile(f"^{prefix}{name}$")
            # The name alone, so a file that follows the naming in the wrong folder is found.
            self.alone = re.compile(f"(?:^|/){_translate(self.name, True, set())}$")
        else:
            self.full = self.folder
            self.alone = None
        if (
            not self.formats
            and self.name
            and extension(self.name)
            and "{" not in extension(self.name)
        ):
            self.formats = [extension(self.name)]
        self.formats = [f.lower().lstrip(".") for f in self.formats]

    def has_format(self, path: str) -> bool:
        return not self.formats or extension(path) in self.formats

    def in_scope(self, path: str) -> bool:
        """A file this home has an opinion about: in its folder with its format, or named so."""
        if not self.has_format(path):
            return False
        if not self.base or path.startswith(self.base + "/"):
            return True
        return self._named_like(path)

    def _named_like(self, path: str) -> bool:
        if self.alone is None or not self.name:
            return False
        literal = _TOKEN.sub("", self.name).replace(".", "").strip("_-")
        # A name pattern that is only words and an extension says nothing outside its folder.
        if len(literal) - len(extension(self.name)) < 2:
            return False
        return bool(self.alone.search(path))

    def why_not(self, path: str, kb: float | None, max_kb: float | None) -> str | None:
        """Why a file in scope does not follow the home, or None when it does."""
        if not self.folder.match(path) and not (self.name and self.full.match(path)):
            return "folder"
        if self.name and not self.full.match(path):
            return "name"
        if max_kb is not None and kb is not None and kb > max_kb:
            return f"size {kb:.0f} KB > {max_kb:g} KB"
        return None


def home_files(root: Path, source: dict[str, Any]) -> list[str]:
    """The files a home is checked over: every file the source has, ignored ones included.

    A source's `ignore` keeps docs, assets or fixtures off the map, but a home says where such
    files go, so the check must still see them. Build output and dependency folders (the packs'
    and the fallback ignores) stay out.
    """
    from ..coverage import source_files

    return source_files(root, [], source.get("x-include", []))


def compile_home(home: dict[str, Any]) -> Pattern:
    return Pattern(home["where"], home.get("name"), list(home.get("formats", [])))


def check(
    home: dict[str, Any], files: Iterable[str], size_kb: Callable[[str], float | None]
) -> dict[str, Any]:
    """How the files already there follow a home: the atlas's `HomeHealth`, as a dict."""
    pattern = compile_home(home)
    max_kb = (home.get("limits") or {}).get("max_kb")
    total = follow = 0
    outliers: list[tuple[int, str, str]] = []
    rank = {"folder": 0, "name": 1}
    for path in files:
        if not pattern.in_scope(path):
            continue
        total += 1
        why = pattern.why_not(path, size_kb(path) if max_kb is not None else None, max_kb)
        if why is None:
            follow += 1
        else:
            outliers.append((rank.get(why, 2), path, why))
    outliers.sort()
    kept = outliers[:MAX_OUTLIERS]
    return {
        "files": total,
        "follow": follow,
        "outliers": [p for _, p, _ in kept],
        "why": {p: w for _, p, w in kept},
    }


def fill(pattern: str, words: dict[str, str]) -> str:
    """A pattern with some words filled in: `sfx_{area}_{thing}.ogg` with area=ui."""
    return re.sub(r"\{([a-z][a-z0-9_]*)\}", lambda m: words.get(m.group(1), m.group(0)), pattern)


# -- finding homes nobody wrote down -------------------------------------------------------

_SPLIT = re.compile(r"[_\-. ]+")
#: Files a folder needs before its naming says anything.
MIN_FILES = 4
#: Share of files a name shape must cover to be proposed.
MIN_SHARE = 0.7


@dataclass
class Candidate:
    """A folder that looks like a home: one format, one naming shape."""

    where: str
    name: str | None
    formats: list[str]
    files: int
    follow: int
    example: str
    folders: int = 1

    def to_dict(self) -> dict[str, Any]:
        return {
            "where": self.where,
            "name": self.name,
            "formats": self.formats,
            "files": self.files,
            "follow": self.follow,
            "example": self.example,
            "folders": self.folders,
        }


def _shape(stems: list[str]) -> str | None:
    """A name pattern most stems share, word by word.

    `sfx_ui_click_01` and its siblings give `sfx_ui_{name}_{nn}`.
    """
    split = [_SPLIT.split(s) for s in stems]
    lengths = Counter(len(parts) for parts in split)
    length, n = lengths.most_common(1)[0]
    if n / len(stems) < MIN_SHARE:
        return None
    same = [parts for parts in split if len(parts) == length]
    seps = _SPLIT.findall(next(s for s in stems if len(_SPLIT.split(s)) == length))
    out: list[str] = []
    words = 0
    for i in range(length):
        column = [parts[i] for parts in same]
        if all(c.isdigit() for c in column):
            out.append("{" + "n" * max(2, min(len(c) for c in column)) + "}")
        elif len(set(column)) == 1:
            out.append(column[0])
        else:
            words += 1
            out.append("{name}" if words == 1 else f"{{part{words}}}")
    if words == 0 and all("{n" not in p for p in out):
        return None  # every file has the same name: not a naming rule
    if out == ["{name}"]:
        return None  # any one-word name: says nothing
    return "".join(part + (seps[i] if i < len(seps) else "") for i, part in enumerate(out))


def candidates(
    files: Iterable[str], skip: Callable[[str], bool] = lambda p: False
) -> list[Candidate]:
    """Folders where at least MIN_FILES files share a format, with the naming most of them share.

    Sibling folders with the same format and naming are folded into one candidate with a
    ``{folder}`` word, so ``sfx/ui/`` and ``sfx/combat/`` become ``sfx/{folder}/``.
    """
    by_folder: dict[tuple[str, str], list[str]] = defaultdict(list)
    for path in files:
        if skip(path):
            continue
        p = PurePosixPath(path)
        ext = extension(path)
        if not ext:
            continue
        by_folder[(str(p.parent) if str(p.parent) != "." else "", ext)].append(path)

    found: list[Candidate] = []
    for (folder, ext), paths in by_folder.items():
        if len(paths) < MIN_FILES:
            continue
        stems = [PurePosixPath(p).name[: -len(ext) - 1] for p in paths]
        shape = _shape(stems)
        name = f"{shape}.{ext}" if shape else None
        pattern = Pattern(folder + "/" if folder else "", name, [ext])
        follow = sum(1 for p in paths if pattern.full.match(p))
        if name and follow / len(paths) < MIN_SHARE:
            name, follow = None, len(paths)
        found.append(
            Candidate(
                folder + "/" if folder else "", name, [ext], len(paths), follow, sorted(paths)[0]
            )
        )

    # Fold siblings that share a parent, a format and a name shape.
    folded: dict[tuple[str, str, str | None], list[Candidate]] = defaultdict(list)
    for c in found:
        here = PurePosixPath(c.where.rstrip("/"))
        parent = str(here.parent) if c.where else ""
        # A name that repeats its folder's name (sfx/ui/sfx_ui_...) folds on that word.
        key_name = (
            re.sub(rf"(?<![a-z0-9]){re.escape(here.name)}(?![a-z0-9])", "{folder}", c.name)
            if c.name and c.where
            else c.name
        )
        folded[(parent if parent != "." else "", c.formats[0], key_name)].append(c)
    out: list[Candidate] = []
    for (parent, _ext, _name), group in folded.items():  # noqa: B007
        if len(group) < 2:
            out.extend(group)
            continue
        where = f"{parent}/{{folder}}/" if parent else "{folder}/"
        name = _name  # the shared name, with the folder's word as {folder}
        pattern = Pattern(where, name, group[0].formats)
        files_in = [f for c in group for f in by_folder[(c.where.rstrip("/"), c.formats[0])]]
        follow = sum(1 for p in files_in if pattern.full.match(p))
        out.append(
            Candidate(
                where, name, group[0].formats, len(files_in), follow, group[0].example, len(group)
            )
        )
    out.sort(key=lambda c: (-c.files, c.where))
    return out


# -- answering "where does X go" -----------------------------------------------------------


def words_of(text: str) -> list[str]:
    return [w for w in re.split(r"[^a-z0-9]+", text.lower()) if w]


def _stem(word: str) -> str:
    return word[:-1] if len(word) > 3 and word.endswith("s") and not word.endswith("ss") else word


def score(home: dict[str, Any], asked: str) -> float:
    """How well a home matches plain words. 0 is no match."""
    want = {_stem(w) for w in words_of(asked)} - {
        "a",
        "an",
        "the",
        "new",
        "my",
        "where",
        "go",
        "does",
        "do",
        "i",
        "put",
    }
    if not want:
        return 0.0
    best = 0.0
    names = [home.get("for", "")] + list(home.get("aliases", []))
    for i, phrase in enumerate(names):
        have = {_stem(w) for w in words_of(phrase)}
        if not have:
            continue
        both = len(want & have)
        # How much of the question fits, and a little for how much of the phrase it takes up:
        # "service" is not quite "list of the telemetry one service emits".
        hit = both / len(want) * (0.5 + 0.5 * both / len(have))
        if phrase.lower().strip() == asked.lower().strip():
            hit = 1.5
        best = max(best, hit * (1.0 if i == 0 else 0.9))
    if not best:
        others = {
            _stem(w)
            for w in words_of(
                " ".join([home.get("id", ""), home.get("where", ""), *home.get("formats", [])])
            )
        }
        best = 0.5 * len(want & others) / len(want)
    return best


def where(homes: list[dict[str, Any]], asked: str) -> list[tuple[float, dict[str, Any]]]:
    """Homes that answer "where does <asked> go", best first. Agreed homes win ties."""
    rank = {"agreed": 0, "read": 1, "proposed": 2}
    scored = [(score(h, asked), h) for h in homes]
    scored = [(s, h) for s, h in scored if s > 0]
    scored.sort(key=lambda sh: (-sh[0], rank.get(sh[1].get("status", "proposed"), 3), sh[1]["id"]))
    return scored
