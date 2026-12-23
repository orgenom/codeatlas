"""Links between files that never name each other.

A Go package, a Java package or a Ruby library with autoload is many files that use each
other's types and functions with no import line, so :mod:`.refs` finds nothing between them.
:func:`symbol_refs` reads the names each file defines and the files that use them.

It is a guess by name, and it says so: every reference has basis ``name``. Only a name that
exactly one file defines counts, and a caller asks for more than one line of proof.

To add a language, add a row to :data:`LANGUAGES`.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass

from .refs import Ref

_WORD = re.compile(r"[A-Za-z_]\w*")
_STRING = re.compile(r"\"(?:[^\"\\\n]|\\.)*\"|'(?:[^'\\\n]|\\.)*'|`[^`\n]*`")
#: Names shorter than this are too common to mean one thing.
SHORTEST = 4


@dataclass(frozen=True)
class Language:
    """How a language defines names that other files use without naming the file."""

    endings: tuple[str, ...]
    #: Group 1 is the name defined.
    define: re.Pattern[str]
    comment: str
    #: Names reach only the files of the same folder.
    same_folder: bool = False


_TYPES = r"^\s*(?:[\w@()\"]+\s+)*?(?:{words})\s+(?:\w+(?:::|\.))*([A-Z]\w+)"
LANGUAGES: tuple[Language, ...] = (
    Language((".go",), re.compile(r"^(?:func|type|var|const)\s+([A-Za-z_]\w*)", re.M), "//", True),
    Language((".rb",), re.compile(_TYPES.format(words="class|module"), re.M), "#"),
    Language((".java", ".kt", ".kts", ".scala", ".groovy"), re.compile(
        _TYPES.format(words="class|interface|enum|record|object|trait"), re.M), "//"),
    Language((".cs", ".swift"), re.compile(
        _TYPES.format(words="class|interface|enum|record|struct|protocol|actor"), re.M), "//"),
    Language((".php",), re.compile(_TYPES.format(words="class|interface|trait|enum"), re.M), "//"),
)  # fmt: skip


def _language(path: str) -> Language | None:
    return next((x for x in LANGUAGES if path.endswith(x.endings)), None)


def symbol_refs(files: Iterable[str], read: Callable[[str], str]) -> list[Ref]:
    """References from each file to the files whose names it uses, by name alone."""
    texts: dict[str, tuple[Language, str]] = {}
    defined: dict[tuple[tuple[str, ...], str, str], set[str]] = {}
    for path in sorted(set(files)):
        language = _language(path)
        if language is None or not (text := read(path)):
            continue
        texts[path] = (language, text)
        for name in set(language.define.findall(text)):
            if len(name) >= SHORTEST:
                scope = path.rpartition("/")[0] if language.same_folder else ""
                defined.setdefault((language.endings, scope, name), set()).add(path)
    only = {key: next(iter(at)) for key, at in defined.items() if len(at) == 1}
    out: list[Ref] = []
    for path, (language, text) in texts.items():
        scope = path.rpartition("/")[0] if language.same_folder else ""
        found: dict[str, Ref] = {}
        for number, line in enumerate(text.splitlines(), start=1):
            code = _STRING.sub("", line).split(language.comment, 1)[0]
            targets = {only.get((language.endings, scope, w)) for w in _WORD.findall(code)}
            for target in sorted(t for t in targets if t and t != path):
                if target in found:
                    found[target].count += 1
                else:
                    found[target] = Ref(path, target, number, "name")
        out += found.values()
    return out
