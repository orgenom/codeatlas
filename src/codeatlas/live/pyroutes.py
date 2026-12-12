"""Full paths of Python web routes: a router's own prefix, and where it is mounted.

FastAPI and Flask split a route's path over three places: the decorator
(`@router.get("/{id}")`), the router (`APIRouter(prefix="/shares")`,
`Blueprint(url_prefix=...)`) and the line that mounts it
(`app.include_router(shares.router, prefix="/api/v1")`, also from a loop over a
tuple of modules, and `parent.include_router(child)` for nested routers). A
request's path is all three joined, so live data only matches a hint that has
them all.

This reads those lines and nothing else: a router it cannot place keeps the
prefix it states itself, as before.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from pathlib import PurePosixPath

_STR = r"""(?P<q>["'])(?P<s>[^"'\n]{0,200})(?P=q)"""
ROUTER = re.compile(
    r"^[ \t]*(?P<v>\w+)\s*(?::[^=\n]+)?=\s*(?:\w+\.)*(?:APIRouter|Blueprint)\(", re.M
)
PREFIX = re.compile(r"\b(?:url_)?prefix\s*=\s*" + _STR)
INCLUDE = re.compile(r"\b(?P<parent>\w+)\.(?:include_router|register_blueprint)\(")
DECORATOR = re.compile(
    r"@(?:\w+\.)*(?P<v>\w+)\."
    r"(?:get|post|put|patch|delete|head|options|route|api_route|websocket)\("
)
LOOP = re.compile(r"^[ \t]*for\s+(?P<loop>\w+)\s+in\s+(?P<seq>\w+)\s*:", re.M)
IMPORT = re.compile(r"^[ \t]*from\s+(?P<mod>[\w.]+)\s+import\s+(?P<names>\([^)]*\)|[^\n]+)", re.M)

Key = tuple[str, str]  # (file, router variable)


def _call_args(text: str, start: int) -> str:
    """The text between the parenthesis just before ``start`` and its partner."""
    depth, i = 1, start
    while i < len(text) and depth:
        depth += {"(": 1, ")": -1}.get(text[i], 0)
        i += 1
    return text[start : i - 1]


def _first_arg(args: str) -> str:
    depth = 0
    for i, ch in enumerate(args):
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        elif ch == "," and depth == 0:
            return args[:i].strip()
    return args.strip()


def _imports(text: str) -> dict[str, tuple[str, str]]:
    """Local name -> (module, name in that module), from `from x import a, b as c`."""
    out: dict[str, tuple[str, str]] = {}
    for m in IMPORT.finditer(text):
        for part in m.group("names").strip("() \n").split(","):
            bits = part.strip().split()
            if not bits or bits[0].startswith("#"):
                continue
            name = bits[0]
            local = bits[2] if len(bits) >= 3 and bits[1] == "as" else name
            out[local] = (m.group("mod"), name)
    return out


def _sequence(text: str, name: str) -> list[str]:
    m = re.search(rf"^[ \t]*{re.escape(name)}\s*(?::[^=\n]+)?=\s*[\(\[]", text, re.M)
    if not m:
        return []
    body = _call_args(text.replace("[", "(").replace("]", ")"), m.end())
    return [w for w in re.findall(r"\b[A-Za-z_]\w*\b", re.sub(r"#[^\n]*", "", body))]


class _Files:
    def __init__(self, paths: Iterable[str]) -> None:
        self.paths = sorted(paths)

    def module(self, dotted: str, here: str, also: str | None = None) -> str | None:
        """The file a module name points at, judged from where it is imported."""
        names = [dotted + "." + also if also else dotted] if dotted else []
        if also and not dotted:
            names = [also]
        for name in names:
            tail = name.lstrip(".").replace(".", "/")
            for ending in (f"{tail}.py", f"{tail}/__init__.py"):
                hits = [p for p in self.paths if p == ending or p.endswith("/" + ending)]
                if len(hits) > 1:
                    near = [p for p in hits if p.startswith(str(PurePosixPath(here).parent))]
                    hits = near or hits
                if len(hits) == 1:
                    return hits[0]
        return None


def prefixes(texts: dict[str, str]) -> dict[Key, str]:
    """Every router's full prefix, keyed by (file, variable), for the given Python files."""
    files = _Files(texts)
    own: dict[Key, str] = {}
    for path, text in texts.items():
        for m in ROUTER.finditer(text):
            found = PREFIX.search(_call_args(text, m.end()))
            own[(path, m.group("v"))] = found.group("s") if found else ""
    parent_of: dict[Key, tuple[Key | None, str]] = {}
    for path, text in texts.items():
        imports = _imports(text)
        loops = {m.group("loop"): m.group("seq") for m in LOOP.finditer(text)}
        for m in INCLUDE.finditer(text):
            args = _call_args(text, m.end())
            found = PREFIX.search(args)
            mount = found.group("s") if found else ""
            parent: Key | None = (path, m.group("parent"))
            if parent not in own:
                parent = None  # mounted on the app itself
            for child in _children(_first_arg(args), path, imports, loops, text, files):
                if child in own and child not in parent_of:
                    parent_of[child] = (parent, mount)
    out: dict[Key, str] = {}

    def full(key: Key, seen: frozenset[Key] = frozenset()) -> str:
        if key in out:
            return out[key]
        parent, mount = parent_of.get(key, (None, ""))
        above = full(parent, seen | {key}) if parent and parent not in seen else ""
        out[key] = _join(above, mount, own.get(key, ""))
        return out[key]

    for key in own:
        full(key)
    return out


def _children(
    arg: str,
    path: str,
    imports: dict[str, tuple[str, str]],
    loops: dict[str, str],
    text: str,
    files: _Files,
) -> list[Key]:
    if "." in arg:
        head, var = arg.rsplit(".", 1)
        head = head.split(".")[-1]
        modules = _sequence(text, loops[head]) if head in loops else [head]
        out: list[Key] = []
        for name in modules:
            mod, real = imports.get(name, ("", name))
            target = files.module(mod, path, real) or files.module("", path, name)
            if target:
                out.append((target, var))
        return out
    if arg in imports:
        mod, real = imports[arg]
        target = files.module(mod, path)
        return [(target, real)] if target else []
    return [(path, arg)]


def _join(*parts: str) -> str:
    joined = "/".join(p.strip("/") for p in parts if p and p.strip("/"))
    return "/" + joined if joined else ""


def decorated(text: str) -> dict[int, str]:
    """Line number -> the router variable a route decorator on that line belongs to."""
    out: dict[int, str] = {}
    for m in DECORATOR.finditer(text):
        out[text.count("\n", 0, m.start()) + 1] = m.group("v")
    return out


def full_route(value: str, prefix: str) -> str:
    """`GET /{id}` with prefix `/api/v1/shares` gives `GET /api/v1/shares/{id}`."""
    if not prefix:
        return value
    method, _, path = value.rpartition(" ")
    joined = _join(prefix, path) or "/"
    if path.endswith("/") and joined != "/":
        joined += "/"
    return f"{method} {joined}" if method else joined
