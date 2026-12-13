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
    regex = glob_to_regex(pattern)
    if regex.fullmatch(file_path):
        return True
    parts = file_path.split("/")
    return any(regex.fullmatch("/".join(parts[:n])) for n in range(1, len(parts)))


def ignored(patterns: list[str], file_path: str) -> bool:
    """True if any ignore glob matches the path or one of its directories."""
    file_path = normalise(file_path)
    parts = file_path.split("/")
    for pattern in patterns:
        pattern = normalise(pattern)
        if "/" not in pattern and not pattern.startswith("**"):
            if any(glob_to_regex(pattern).fullmatch(part) for part in parts):
                return True
        elif covers(pattern, file_path):
            return True
    return False
