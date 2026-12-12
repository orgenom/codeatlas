"""Hono: routes and mounts, and the app handed to a runtime as its ``fetch``.

What ``pack.toml`` cannot say: rows that need the names a file bound to ``new Hono()``.
They run only in the packages whose ``package.json`` depends on ``hono``, tests aside,
and only in files that build an app or import Hono.
"""

from __future__ import annotations

import re

from ...survey import Findings, SourceFiles
from ..shared.node_packages import Row, bound_names, code_using, entries, literals

DEPENDENCIES = ("hono",)
#: ``const app = new Hono()``, ``const api = new OpenAPIHono<Env>()``.
BINDING = re.compile(r"\b(\w+)\s*=\s*new\s+(?:OpenAPI)?Hono\b")
_VERBS = "get|post|put|patch|delete|all|options"

ENTRIES: list[Row] = [
    # A bound name, or a line that continues a chain: `new Hono()` then `.get("/x", ...)`.
    (rf"(?:\b(?:{{names}})|^\s*)\.(?:{_VERBS})\(\s*['\"`]", "http-routes", "A client sends a request.", "request"),
    # Workers, Bun and Deno take the app, or its fetch, as the module's default export.
    # `fetch: app.fetch` alone is not enough: it is also the argument of the Node `serve`.
    # Left out: a default export object whose `fetch` is on a later line.
    (r"^export\s+default\s+(?:(?:{names})\b|\{.*\bfetch\b)|\b(?:Deno|Bun)\.serve\(", "fetch-handler",
     "The runtime (Workers, Bun, Deno) calls fetch for each request.", "request"),
    (r"\b(?:{names})\.onError\(", "error-handler", "A handler or middleware throws.", "event"),
]  # fmt: skip

LITERALS = [
    (
        rf"(?:\b(?:{{names}})|^\s*)\.(?P<method>{_VERBS})\(\s*['\"`](?P<value>[^'\"`]+)['\"`]",
        "route",
    ),
    # Where a sub-app is mounted, and a base path given to the app itself.
    (r"\.(?:route|basePath)\(\s*['\"`](/[^'\"`]*)['\"`]", "route-prefix"),
]


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in code_using(files, DEPENDENCIES):
        lines = files.lines(path)
        names = bound_names(lines, BINDING)
        if names == r"(?!)" and not any("hono" in line for line in lines):
            continue  # nothing here was made by Hono or imports it
        names = bound_names(lines, BINDING, ("app",))
        found.entry_points.extend(entries(files, path, ENTRIES, names))
        found.literals.extend(literals(files, path, LITERALS, names))
    return found
