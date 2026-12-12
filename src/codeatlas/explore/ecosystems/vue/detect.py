"""Vue: where the app mounts and where its route table is, whatever bundles it.

The vite pack reports ``createApp(`` as the mount, ``createRouter(`` as the router and
the ``path:`` rows as routes, for a source that has a ``vite.config.*``. A Vue app built
another way (Vue CLI, webpack, Rspack) has none. This module reports the same three
things with the same names and lines, so where both packs run the loader says each once.

``createApp`` and ``createRouter`` are also the names of h3/Nitro functions, so only
packages that list ``vue`` (or ``vue-router``) are read, and Nuxt apps are left out.
"""

from __future__ import annotations

import re

from ...survey import Findings, Literal, SourceFiles
from .. import scan
from ..shared.routed_apps import NOT_PROGRAM, config_roots, depending_on, under

CODE = (".ts", ".js", ".mjs", ".tsx", ".jsx")
_NUXT = re.compile(r"nuxt\.config\.\w+")
#: The same spelling the vite pack reads: a leading ``/``, a ``:param`` or ``*``.
_ROUTE = re.compile(r"""^\s*(?:\{\s*)?path:\s*['"](/[^'"]*|:[^'"]+|\*)['"]""")

MOUNT = (
    r"\b(?:createApp|createSSRApp)\(", "spa-mount",
    "The browser runs the entry module and the app takes over the page.", "lifecycle",
)  # fmt: skip
ROUTER = (
    r"\bcreateRouter\(", "router",
    "The address changes (a link, the back button, first load) and the router picks a component.",
    "person",
)  # fmt: skip


def _code(files: SourceFiles, folders: list[str]) -> list[str]:
    """Code under ``folders``, tests and Nuxt apps aside."""
    nuxt = [root for root, _ in config_roots(files.files, _NUXT)]
    return [
        path
        for path in files.with_suffix(*CODE)
        if any(under(folder, path) for folder in folders)
        and not any(under(root, path) for root in nuxt)
        and not NOT_PROGRAM.search(path)
    ]


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    found.entry_points += scan(files, _code(files, depending_on(files, ["vue"])), [MOUNT])
    routed = _code(files, depending_on(files, ["vue-router"]))
    found.entry_points += scan(files, routed, [ROUTER])
    for path in routed:
        for number, line in enumerate(files.lines(path), start=1):
            if match := _ROUTE.match(line):
                found.literals.append(Literal("route", match.group(1), path, number))
    return found
