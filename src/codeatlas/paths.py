"""Matching source reference paths against files."""

from __future__ import annotations

import re
from functools import lru_cache

#: A folder or file named in brackets, as file-based routers do: ``[id]``, ``[...slug]``,
#: ``[[...slug]]``, ``[id].tsx``. It is a name, not a character class.
_BRACKET_NAME = re.compile(r"\[\[?(?:\.\.\.)?[\w-]+\]\]?(?:\.[\w.]+)?")


def bracket_name(segment: str) -> bool:
    """True if a path segment is a bracketed name (``[productId]``), not a glob class."""
    return bool(_BRACKET_NAME.fullmatch(segment))


def is_glob(path: str) -> bool:
    if "*" in path or "?" in path:
        return True
    if "[" not in path:
        return False
    return any("[" in part and not bracket_name(part) for part in path.split("/"))


def normalise(path: str) -> str:
    return path.replace("\\", "/").strip("/")


@lru_cache(maxsize=4096)
def glob_to_regex(pattern: str) -> re.Pattern[str]:
    """Translate a POSIX glob to a regex. ``**`` crosses directories, ``*`` does not."""
    out: list[str] = []
    i = 0
    while i < len(pattern):
        c = pattern[i]
        if c == "[" and (i == 0 or pattern[i - 1] == "/"):
            end = pattern.find("/", i)
            segment = pattern[i:] if end == -1 else pattern[i:end]
            if bracket_name(segment):
                out.append(re.escape(segment))
                i += len(segment)
                continue
        if pattern.startswith("**/", i):
            out.append("(?:.*/)?")
            i += 3
        elif pattern.startswith("**", i):
            out.append(".*")
            i += 2
        elif c == "*":
            out.append("[^/]*")
            i += 1
        elif c == "?":
            out.append("[^/]")
            i += 1
        elif c == "[":
            end = pattern.find("]", i + 1)
            if end == -1:
                out.append(re.escape(c))
                i += 1
            else:
                out.append(pattern[i : end + 1])
                i = end + 1
        else:
            out.append(re.escape(c))
            i += 1
    return re.compile("".join(out))


def _reach(pattern: str, anywhere: bool) -> str:
    """The regex source for a pattern and all beneath it, for paths already normalised."""
    if anywhere:  # a bare name: any folder or file called that
        name = glob_to_regex(pattern.replace("**", "*")).pattern
        return rf"(?:(?s:.*)/)?(?:{name})(?:/(?s:.*))?"
    if not pattern or pattern == ".":
        return r"(?s:.*)"
    own = glob_to_regex(pattern).pattern if is_glob(pattern) else re.escape(pattern)
    return rf"(?:{own})(?:/(?s:.*))?"


@lru_cache(maxsize=4096)
def _reaches(patterns: tuple[str, ...], pinned: bool) -> re.Pattern[str]:
    """One regex for a whole ignore list, so a path that nothing matches is one test."""
    each: list[str] = []
    for raw in patterns:
        pattern = normalise(raw)
        bare = "/" not in pattern and not pattern.startswith("**")
        each.append(_reach(pattern, bare and not (pinned and raw.startswith("/"))))
    return re.compile("|".join(f"(?:{one})" for one in each) or r"(?!)")


def first_match(patterns: tuple[str, ...], path: str) -> str | None:
    """The first ignore glob that matches a normalised path or one of its folders.

    A glob with no ``/`` is a name, matched at any depth. A leading ``/`` pins it to the root.
    """
    if _reaches(patterns, True).fullmatch(path) is None:
        return None
    return next((p for p in patterns if _reaches((p,), True).fullmatch(path)), None)


def covers(pattern: str, file_path: str) -> bool:
    """True if a reference path accounts for a file.

    A reference may be the file itself, a directory above it, or a glob. A glob
    also covers everything beneath a directory it matches.
    """
    pattern, file_path = normalise(pattern), normalise(file_path)
    if not pattern or pattern == ".":
        return True
    if not is_glob(pattern):
        return file_path == pattern or file_path.startswith(pattern + "/")
    return _covering(pattern).fullmatch(file_path) is not None


@lru_cache(maxsize=4096)
def _covering(pattern: str) -> re.Pattern[str]:
    return re.compile(_reach(pattern, False))


def ignored(patterns: list[str], file_path: str) -> bool:
    """True if any ignore glob matches the path or one of its directories."""
    return _reaches(tuple(patterns), False).fullmatch(normalise(file_path)) is not None
