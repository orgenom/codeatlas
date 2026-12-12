"""Which Node packages depend on a library, and rows that need the names a file binds.

A framework pack is switched on by a ``[[present]]`` row on ``package.json``. That says the
framework is somewhere in the source, not where, and a table row cannot ask which package a
file is in or what the file named its app. The rows that need either run from the pack's
``detect`` over :func:`code_using`: the code files, tests aside, of the packages that depend
on the library.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Iterator

from ...survey import EntryPoint, Literal, SourceFiles
from .. import scan

CODE = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts")
#: Not the program: declarations, tests and mocks register routes and queues of their own.
_NOT_PROGRAM = re.compile(
    r"\.d\.[cm]?ts$|\.(?:test|spec|e2e-spec)\.\w+$|(?:^|/)__(?:tests|mocks)__/"
)
_SECTIONS = ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies")

#: ``(regex, what, trigger, trigger_kind)``: the same shape as an ``[[entries]]`` row.
Row = tuple[str, str, str, str]


def depending_on(files: SourceFiles, names: Iterable[str]) -> list[str]:
    """Folders of the ``package.json`` files that depend on one of ``names``. ``""`` is the root."""
    wanted = set(names)
    folders: list[str] = []
    for manifest in files.named("package.json"):
        try:
            data = json.loads(files.text(manifest) or "")
        except json.JSONDecodeError:
            continue
        if not isinstance(data, dict):
            continue
        listed = {dep for key in _SECTIONS if isinstance(data.get(key), dict) for dep in data[key]}
        if wanted & listed:
            folders.append(manifest.rpartition("/")[0])
    return folders


def code_using(files: SourceFiles, names: Iterable[str]) -> list[str]:
    """Code files, tests aside, in or under a package that depends on one of ``names``.

    A workspace root that lists the framework covers its member packages too.
    """
    folders = depending_on(files, names)
    if not folders:
        return []
    return [
        path
        for path in files.with_suffix(*CODE)
        if not _NOT_PROGRAM.search(path)
        and any(not folder or path.startswith(folder + "/") for folder in folders)
    ]


def bound_names(lines: list[str], binding: re.Pattern[str], usual: Iterable[str] = ()) -> str:
    """A regex alternation of the names a file binds to an app, router or queue.

    Group 1 of ``binding`` is the name. ``usual`` adds the names such an object has by
    convention when it arrives as a parameter (``app``, ``router``).
    """
    names = set(usual)
    for line in lines:
        names.update(match.group(1) for match in binding.finditer(line))
    return "|".join(sorted(re.escape(name) for name in names)) or r"(?!)"


def entries(
    files: SourceFiles, path: str, rows: list[Row], names: str = ""
) -> Iterator[EntryPoint]:
    """Entry candidates in one file. ``{names}`` in a row stands for the bound names."""
    filled: list[tuple[str, str, str | None, str | None]] = [
        (row[0].replace("{names}", names), row[1], row[2], row[3]) for row in rows
    ]
    return scan(files, [path], filled)


def literals(
    files: SourceFiles, path: str, rows: list[tuple[str, ...]], names: str = ""
) -> Iterator[Literal]:
    """``(regex, kind)`` or ``(regex, kind, role)`` rows over one file, read as the loader
    reads a ``[[literals]]`` row: the value is the group named ``value``, else the first
    group that matched, and every other named group goes to the literal's detail."""
    compiled = [
        (re.compile(row[0].replace("{names}", names)), row[1], row[2] if len(row) > 2 else None)
        for row in rows
    ]
    for number, line in enumerate(files.lines(path), start=1):
        for pattern, kind, role in compiled:
            for match in pattern.finditer(line):
                named = match.groupdict()
                value = named.pop("value", None) if "value" in named else None
                if value is None and "value" not in pattern.groupindex:
                    value = next((group for group in match.groups() if group), None)
                if value:
                    detail = {key: text for key, text in named.items() if text}
                    yield Literal(kind, value, path, number, role, detail)
