"""Remix / React Router framework mode: which files are route modules, and what they export.

Two ways to say what the routes are. The file convention (Remix v2, and
``flatRoutes()`` in React Router 7): every file directly in ``app/routes`` is a route and
its name is its URL, dots for slashes (``concerts.$city.tsx`` is ``/concerts/:city``).
Or ``app/routes.ts``, a list of ``route(path, file)`` calls. A route module's exports
are what the framework calls: ``loader`` and ``action`` on the server, the default
export to render. A module with no default export is a resource route (an endpoint).
"""

from __future__ import annotations

import re
from typing import Any

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, SourceFiles, Unit
from .. import resolver
from ..shared.js_paths import resolve_relative
from ..shared.routed_apps import (
    NOT_PROGRAM,
    dependencies,
    env_literals,
    folder,
    group,
    join,
    manifest,
    own_files,
    package_name,
    stem,
)

CODE = (".tsx", ".jsx", ".ts", ".js")
MODULE = CODE + (".mdx", ".md")
REMIX = ("dev", "react", "node", "serve", "cloudflare", "deno", "express")

_CONFIGS = ("react-router.config.ts", "react-router.config.js", "react-router.config.mjs",
            "remix.config.js", "remix.config.mjs", "remix.config.cjs", "remix.config.ts",
            "vite.config.ts", "vite.config.js", "vite.config.mts", "vite.config.mjs")  # fmt: skip
_APP_DIR = re.compile(r"""\bappDirectory\s*:\s*['"]\.?/?([^'"]+?)/?['"]""")
_SSR_OFF = re.compile(r"\bssr\s*:\s*false\b")
_EXPORT = re.compile(
    r"^export\s+(?:async\s+)?(?:function|const|let)\s+(loader|action|clientLoader|clientAction)\b"
)
_DEFAULT = re.compile(r"^export\s+default\b|^export\s*\{[^}]*\bas\s+default\b")
_REEXPORT = re.compile(r"^export\s*\{([^}]*)\}")
_ROUTE = re.compile(r"""\broute\(\s*['"]([^'"]*)['"]\s*,\s*['"]([^'"]+)['"]""")
_INDEX = re.compile(r"""\b(index|layout)\(\s*['"]([^'"]+)['"]""")
_PREFIX = re.compile(r"""\bprefix\(\s*['"]([^'"]*)['"]""")
_FLAT = re.compile(r"\bflatRoutes\(")


def app_roots(files: SourceFiles) -> list[tuple[str, str, str]]:
    """``(folder, app folder, flavor)`` for each package that is a Remix or React Router app.

    The package lists the framework, and its app folder holds a ``root`` module. A
    workspace root that only lists the dependency for its members is not an app.
    """
    known = set(files.files)
    out = []
    for path in files.named("package.json"):
        root = folder(path)
        listed = dependencies(manifest(root, files))
        if "@react-router/dev" in listed:
            flavor = "react-router"
        elif any(f"@remix-run/{name}" in listed for name in REMIX):
            flavor = "remix"
        else:
            continue
        app = join(root, "app")
        for config in _CONFIGS:
            if match := _APP_DIR.search(files.text(join(root, config)) or ""):
                app = join(root, match.group(1))
                break
        if any(join(app, "root" + ext) in known for ext in CODE):
            out.append((root, app, flavor))
    return sorted(out)


# -- the file convention ---------------------------------------------------------------------


def _segments(name: str) -> list[tuple[str, bool]]:
    """A route file name split on dots. ``[x.y]`` is literal text: ``(text, escaped)``."""
    out: list[tuple[str, bool]] = []
    text, escaped, inside = "", False, False
    for char in name:
        if char == "[" and not inside:
            inside = escaped = True
        elif char == "]" and inside:
            inside = False
        elif char == "." and not inside:
            out.append((text, escaped))
            text, escaped = "", False
        else:
            text += char
    return out + [(text, escaped)]


def flat_route(name: str) -> str | None:
    """The URL pattern of a route file name, as the router writes it.

    ``_index`` is ``/``, ``concerts.$city`` is ``/concerts/:city``, ``files.$`` is
    ``/files/*``, ``_auth.login`` is ``/login`` (a leading ``_`` is a layout with no
    segment), ``concerts_.mine`` is ``/concerts/mine`` (a trailing ``_`` leaves the
    parent's layout), ``($lang).about`` is ``/:lang?/about``, ``[sitemap.xml]`` is
    ``/sitemap.xml``. None for a pathless layout itself (``_auth``): it has no URL.
    """
    segments = _segments(name)
    last, last_escaped = segments[-1]
    if last.startswith("_") and last != "_index" and not last_escaped:
        return None
    parts = []
    for text, escaped in segments:
        if not escaped:
            if text.startswith("_"):
                continue  # `_index`, or a pathless layout above this route
            text = text.removesuffix("_")
            optional = text.startswith("(") and text.endswith(")")
            text = text[1:-1] if optional else text
            text = "*" if text == "$" else ":" + text[1:] if text.startswith("$") else text
            text += "?" if optional else ""
        parts.append(text)
    return "/" + "/".join(parts)


def file_routes(app: str, mine: list[str]) -> list[tuple[str, str | None]]:
    """``(file, URL pattern or None)`` for the route modules under ``app/routes``.

    A file directly in the folder, or a folder's ``route`` / ``index`` file (the other
    files in such a folder are the route's own helpers). Deeper nesting is the old v1
    convention and is not read.
    """
    base = join(app, "routes") + "/"
    out = []
    for path in mine:
        if not path.startswith(base):
            continue
        parts = path[len(base) :].split("/")
        name = stem(parts[-1], MODULE)
        if name is None or NOT_PROGRAM.search(path):
            continue  # a test beside a route: apps list these in `ignoredRouteFiles`
        if len(parts) == 1:
            out.append((path, flat_route(name)))
        elif len(parts) == 2 and name in ("route", "index"):
            out.append((path, flat_route(parts[0])))
    return out


# -- routes.ts -------------------------------------------------------------------------------


def _module(index_or_known: set[str], app: str, written: str) -> str | None:
    """The file a ``routes.ts`` string names, relative to the app folder."""
    path = join(app, written.removeprefix("./"))
    if path in index_or_known:
        return path
    return next((path + ext for ext in CODE if path + ext in index_or_known), None)


def _path(prefix: str, written: str) -> str:
    return "/" + "/".join(p for p in (prefix.strip("/"), written.strip("/")) if p)


def config_routes(
    lines: list[str], app: str, known: set[str]
) -> tuple[list[tuple[str | None, str | None, int]], list[tuple[str, int]]]:
    """``(file, full URL pattern or None, line)`` rows of a ``routes.ts``, and its prefixes.

    Children are written inside the parent's ``[...]``, so the parent's path is carried
    down by bracket depth: a call that leaves a bracket open on its line owns what
    follows until the bracket closes. One call per line is assumed, as formatters write it.
    """
    routes: list[tuple[str | None, str | None, int]] = []
    prefixes: list[tuple[str, int]] = []
    stack: list[tuple[int, str]] = []  # (bracket depth its children live at, path so far)
    depth = 0
    for number, line in enumerate(lines, start=1):
        above = stack[-1][1] if stack else ""
        mine = above
        if match := _ROUTE.search(line):
            mine = _path(above, match.group(1))
            routes.append((_module(known, app, match.group(2)), mine, number))
        elif match := _INDEX.search(line):
            url = (above or "/") if match.group(1) == "index" else None
            routes.append((_module(known, app, match.group(2)), url, number))
        elif match := _PREFIX.search(line):
            mine = _path(above, match.group(1))
            prefixes.append((mine, number))
        opened = line.count("[") - line.count("]")
        depth += opened
        if match and opened > 0:
            stack.append((depth, mine))
        while stack and depth < stack[-1][0]:
            stack.pop()
    return routes, prefixes


# -- the app ---------------------------------------------------------------------------------


def _exports(path: str, files: SourceFiles) -> set[str]:
    """Which of ``loader``, ``action``, ``clientLoader``, ``clientAction``, ``default`` a module exports."""
    out: set[str] = set()
    for line in files.lines(path):
        if match := _EXPORT.match(line):
            out.add(match.group(1))
        if _DEFAULT.match(line):
            out.add("default")
        if match := _REEXPORT.match(line):
            out.update(n for n in ("loader", "action") if re.search(rf"\b{n}\b", match.group(1)))
    return out


def _route_table(
    app: str, mine: list[str], files: SourceFiles, found: Findings
) -> tuple[list[tuple[str, str | None]], str]:
    """Every route module with its URL pattern, and how the app declares them."""
    known = set(mine)
    config = next((join(app, "routes" + e) for e in (".ts", ".js", ".mts", ".mjs")
                   if join(app, "routes" + e) in known), None)  # fmt: skip
    if config is None:
        return file_routes(app, mine), "file names"
    lines = files.lines(config)
    rows, prefixes = config_routes(lines, app, known)
    table = [(path, url) for path, url, _ in rows if path]
    # The path is written in routes.ts, so that line is where the literal is.
    for _, url, line in rows:
        if url:
            found.literals.append(Literal("route", url, config, line, "producer"))
    found.literals += [Literal("route-prefix", p, config, line) for p, line in prefixes]
    if any(_FLAT.search(line) for line in lines):
        return table + file_routes(app, mine), "routes.ts + file names"
    return table, "routes.ts"


def _entries(table: list[tuple[str, str | None]], app: str, files: SourceFiles, found: Findings) -> dict[str, int]:  # fmt: skip
    exports = {path: _exports(path, files) for path, _ in table}
    pages = [p for p, url in table if url and "default" in exports[p]]
    resources = [p for p, _ in table if "default" not in exports[p]]
    surfaces = (
        ("pages", f"route modules under {app}", pages,
         "A visitor opens the URL: the matching routes' loaders run, then root and the nested route components render."),
        ("http-routes", "resource routes", resources,
         "A client requests the URL; the module has no component, so its loader or action is the whole response."),
        ("route-loaders", "route modules with a loader", [p for p in exports if "loader" in exports[p]],
         "A document request, or a client-side navigation fetching data, runs `loader` on the server."),
        ("route-actions", "route modules with an action", [p for p in exports if "action" in exports[p]],
         "A form submit or fetcher POST/PUT/DELETE to the route runs `action` on the server; loaders then run again."),
    )  # fmt: skip
    for what, noun, paths, trigger in surfaces:
        if paths:
            found.entry_points.append(group(what, noun, paths, trigger, "request"))
    counts = {
        "routes": len(table),
        "layouts": sum(1 for p, url in table if url is None),
        "client_loaders": sum(1 for p in exports if {"clientLoader", "clientAction"} & exports[p]),
    }
    return {k: n for k, n in counts.items() if n}


def _entry_files(app: str, known: set[str], found: Findings) -> None:
    surfaces = (
        ("entry.server", "server-entry", "request",
         "Every document request: after the loaders, the default export renders the HTML response."),
        ("entry.client", "spa-mount", "lifecycle",
         "The browser runs the entry module and the app takes over the page."),
    )  # fmt: skip
    for name, what, kind, trigger in surfaces:
        if path := next((join(app, name + e) for e in CODE if join(app, name + e) in known), None):
            found.entry_points.append(EntryPoint(what, path, path, 1, trigger, trigger_kind=kind))


def _app(root: str, app: str, flavor: str, roots: list[str], files: SourceFiles) -> Findings:
    found = Findings()
    mine = own_files(root, roots, files)
    known = set(mine)
    config = next((join(root, c) for c in _CONFIGS if join(root, c) in known), None)
    table, routing = _route_table(app, mine, files, found)
    if routing != "routes.ts":
        for path, url in file_routes(app, mine):
            if url:
                found.literals.append(Literal("route", url, path, 1, "producer"))
    detail: dict[str, Any] = {"routing": routing}
    detail.update(_entries(table, app, files, found))
    if config and _SSR_OFF.search(files.text(config) or ""):
        detail["ssr"] = False
    _entry_files(app, known, found)
    server_side = [p for p in mine if p.lower().endswith(CODE) and ".client." not in p]
    found.literals += env_literals(files, server_side)
    found.units.append(
        Unit("remix-app", package_name(root, files), root or ".",
             config or join(root, "package.json"), [flavor, "react"], detail)
    )  # fmt: skip
    return found


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    roots = app_roots(files)
    folders = [root for root, _, _ in roots]
    for root, app, flavor in roots:
        found.extend(_app(root, app, flavor, folders, files))
    return found


@resolver("remix-route-file")
def remix_route_file(index: RefIndex, origin: str, target: str) -> str | None:
    """A module named in ``routes.ts``: relative to the app folder, with or without ``./``."""
    if "remix-apps" not in index.cache:
        index.cache["remix-apps"] = {app for _, app, _ in app_roots(index.files)}
    if folder(origin) not in index.cache["remix-apps"]:
        return None
    hit = resolve_relative(index, origin, "./" + target.removeprefix("./"))
    return hit if isinstance(hit, str) else None
