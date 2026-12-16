"""Where a line's comments and string literals are, per language, as a best effort.

``refs`` finds references with patterns that read one line at a time. Without
this, a class name inside a string table or an import in a commented-out line
counted as a dependency. This module knows each language's comment and string
syntax well enough to say which parts of a line are code. It is not a parser:
raw strings, nested comments, heredocs and interpolation are not modelled, and
a file in a language it does not know is all code.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache

#: A part of a line that is not code: ``(start, end, what)``, ``what`` being ``comment`` (to
#: the end of the line), ``block`` (a comment that may span lines) or ``string``. ``start``
#: is -1 when the part began on an earlier line.
Span = tuple[int, int, str]


@dataclass(frozen=True)
class Syntax:
    #: Markers that comment out the rest of the line.
    line: tuple[str, ...] = ()
    #: ``(open, close)`` pairs for comments that may span lines.
    block: tuple[tuple[str, str], ...] = ()
    #: Quotes of strings that end at the line's end, with backslash escapes.
    quotes: tuple[str, ...] = ()
    #: Quotes of strings that may span lines: triple quotes, backticks.
    multi: tuple[str, ...] = ()
    #: A line marker counts only at the start of a line or after a space (YAML, shell).
    marker_after_space: bool = False


_HASH = Syntax(line=("#",), quotes=('"', "'"), multi=('"""', "'''"))
_C = Syntax(line=("//",), block=(("/*", "*/"),), quotes=('"', "'"))
_C_TRIPLE = Syntax(line=("//",), block=(("/*", "*/"),), quotes=('"', "'"), multi=('"""',))
_JS = Syntax(line=("//",), block=(("/*", "*/"),), quotes=('"', "'"), multi=("`",))
#: Data and shell files: paths in quotes are what references read, so only comments count.
_HASH_COMMENTS = Syntax(line=("#",), marker_after_space=True)

SYNTAX: dict[str, Syntax] = {
    **dict.fromkeys((".py", ".pyi", ".gd"), _HASH),
    **dict.fromkeys((".rb", ".rake", ".gemspec"), Syntax(line=("#",), quotes=('"', "'"))),
    **dict.fromkeys(
        (
            ".c",
            ".h",
            ".cc",
            ".cpp",
            ".cxx",
            ".hh",
            ".hpp",
            ".hxx",
            ".inl",
            ".m",
            ".mm",
            ".gdshader",
            ".gdshaderinc",
            ".proto",
            ".hlsl",
            ".glsl",
            ".shader",
            ".cginc",
        ),
        _C,
    ),  # fmt: skip
    **dict.fromkeys((".cs", ".java", ".kt", ".kts", ".scala"), _C_TRIPLE),
    ".swift": Syntax(line=("//",), block=(("/*", "*/"),), quotes=('"',), multi=('"""',)),
    ".dart": Syntax(
        line=("//",), block=(("/*", "*/"),), quotes=('"', "'"), multi=('"""', "'''")
    ),  # fmt: skip
    ".groovy": Syntax(
        line=("//",), block=(("/*", "*/"),), quotes=('"', "'"), multi=('"""', "'''")
    ),  # fmt: skip
    ".gradle": _C_TRIPLE,
    #: A Rust quote may be a lifetime, so only double quotes open a string.
    ".rs": Syntax(line=("//",), block=(("/*", "*/"),), quotes=('"',)),
    ".go": Syntax(line=("//",), block=(("/*", "*/"),), quotes=('"', "'"), multi=("`",)),
    **dict.fromkeys((".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"), _JS),
    #: `#` also starts a PHP comment, but `#[` is an attribute: only `//` is taken.
    ".php": Syntax(line=("//",), block=(("/*", "*/"),), quotes=('"', "'")),
    ".lua": Syntax(line=("--",), block=(("--[[", "]]"),), quotes=('"', "'")),
    ".sql": Syntax(line=("--",), block=(("/*", "*/"),), quotes=("'",)),
    **dict.fromkeys((".graphql", ".gql"), Syntax(line=("#",), quotes=('"',), multi=('"""',))),
    **dict.fromkeys(
        (".yml", ".yaml", ".sh", ".bash", ".zsh", ".toml", ".tf", ".hcl"), _HASH_COMMENTS
    ),
}


def syntax_of(path: str) -> Syntax | None:
    """The syntax for a file, by its suffix. None for a language this module does not know."""
    name = path.rsplit("/", 1)[-1].lower()
    dot = name.rfind(".")
    return SYNTAX.get(name[dot:]) if dot > 0 else None


@lru_cache(maxsize=64)
def _openers(syntax: Syntax) -> tuple[re.Pattern[str], dict[str, tuple[str, str]]]:
    """One pattern for every token that opens a comment or string, longest first."""
    what: dict[str, tuple[str, str]] = {}
    for marker in syntax.line:
        what[marker] = ("line", "")
    for start, end in syntax.block:
        what[start] = ("block", end)
    for quote in syntax.multi:
        what[quote] = ("multi", quote)
    for quote in syntax.quotes:
        what.setdefault(quote, ("quote", quote))
    tokens = sorted(what, key=len, reverse=True)
    return re.compile("|".join(re.escape(t) for t in tokens)), what


def _close(line: str, at: int, end: str, escapes: bool) -> int:
    """Where a string or comment that is open at ``at`` ends (just past ``end``), or -1."""
    if not escapes:
        found = line.find(end, at)
        return -1 if found < 0 else found + len(end)
    i = at
    while i < len(line):
        if line[i] == "\\":
            i += 2
        elif line.startswith(end, i):
            return i + len(end)
        else:
            i += 1
    return -1


def scan(lines: list[str], syntax: Syntax | None) -> list[list[Span]]:
    """The comment and string spans of each line."""
    out: list[list[Span]] = []
    if syntax is None:
        return [[] for _ in lines]
    pattern, what = _openers(syntax)
    #: What is still open from an earlier line: (kind, closing token, escapes).
    open_: tuple[str, str, bool] | None = None
    for line in lines:
        spans: list[Span] = []
        i = 0
        if open_ is not None:
            kind, end, escapes = open_
            j = _close(line, 0, end, escapes)
            if j < 0:
                out.append([(-1, len(line), kind)])
                continue
            spans.append((-1, j, kind))
            open_, i = None, j
        while True:
            match = pattern.search(line, i)
            if match is None:
                break
            token, start = match.group(0), match.start()
            role, end = what[token]
            if role == "line":
                if syntax.marker_after_space and start > 0 and not line[start - 1].isspace():
                    i = start + len(token)
                    continue
                spans.append((start, len(line), "comment"))
                break
            kind = "block" if role == "block" else "string"
            escapes = role != "block"
            j = _close(line, start + len(token), end, escapes)
            if j < 0:
                spans.append((start, len(line), kind))
                if role != "quote":
                    open_ = (kind, end, escapes)
                break
            spans.append((start, j, kind))
            i = j
        out.append(spans)
    return out


def blank(line: str, spans: list[Span]) -> str:
    """The line with its comments and strings replaced by spaces, so positions still match."""
    if not spans:
        return line
    chars = list(line)
    for start, end, _ in spans:
        chars[max(start, 0) : end] = " " * (end - max(start, 0))
    return "".join(chars)


def commented_out(spans: list[Span], at: int) -> bool:
    """True when position ``at`` is past the marker of a line comment, or in a string that
    began on an earlier line (a docstring).

    Only these. A pattern that starts on the marker itself (``//go:embed``) meant to read the
    comment. A quoted path on the same line is what most reference patterns read, and block
    comments hold annotations that are real references (``@ORM``, JSDoc imports).
    """
    for start, end, kind in spans:
        if kind == "comment" and start < at < end:
            return True
        if kind == "string" and start < 0 and at < end:
            return True
    return False


def in_glob(line: str, spans: list[Span], at: int) -> bool:
    """True when position ``at`` is inside a quoted string that is a file pattern.

    ``'**/[!demo_pb2]*.py'`` names files to skip, not the module ``demo_pb2``.
    """
    for start, end, kind in spans:
        if kind == "string" and start <= at < end:
            text = line[max(start, 0) : end]
            # ``*`` or a ``[...]`` class; a ``?`` alone is more often a URL's query.
            return "*" in text or "[" in text
    return False
