"""Fastify: routes, and where an instance listens.

What ``pack.toml`` cannot say. A plugin is a function that is handed the instance, so the
receiver of a route is whatever the file bound to ``fastify()`` or one of the names a plugin
parameter usually has. These rows run only in the packages whose ``package.json`` depends
on ``fastify``, tests aside.
"""

from __future__ import annotations

import re

from ...survey import Findings, SourceFiles
from ..shared.node_packages import Row, bound_names, code_using, entries, literals

DEPENDENCIES = ("fastify",)
#: ``const app = Fastify({...})``, ``const server = fastify()``.
BINDING = re.compile(r"\b(\w+)\s*=\s*(?:await\s+)?[Ff]astify\(")
USUAL = ("fastify", "app", "server", "instance")
_VERBS = "get|post|put|patch|delete|all|head|options"

ENTRIES: list[Row] = [
    # The short form with a path, and the full form `.route({ method, url, handler })`.
    (rf"\b(?:{{names}})\.(?:(?:{_VERBS})\(\s*['\"`]|route\(\s*\{{)", "http-routes", "A client sends a request.", "request"),
    (r"\b(?:{names})\.listen\(", "http-start", "The server process starts listening on its port.", "lifecycle"),
]  # fmt: skip

LITERALS = [
    (rf"\b(?:{{names}})\.(?P<method>{_VERBS})\(\s*['\"`](?P<value>[^'\"`]+)['\"`]", "route"),
    # `url:` of a full route declaration. Only the line form `url: "/x"`, with a leading slash.
    # Not a table row: `url:` is in every HTTP client's options too.
    (r"^\s*url:\s*['\"`](/[^'\"`]*)['\"`]", "route"),
]


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in code_using(files, DEPENDENCIES):
        names = bound_names(files.lines(path), BINDING, USUAL)
        found.entry_points.extend(entries(files, path, ENTRIES, names))
        found.literals.extend(literals(files, path, LITERALS, names))
    return found
