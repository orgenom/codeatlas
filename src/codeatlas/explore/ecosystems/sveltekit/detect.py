"""SvelteKit: what the files under ``src/routes`` are, and what runs around them.

A folder under ``src/routes`` is a URL segment, and the ``+`` files in it say what the
segment does: ``+page.svelte`` is a page, ``+server.ts`` an endpoint, ``+page.server.ts``
its server-side ``load`` and form ``actions``, ``+layout*`` wraps everything below.
``src/hooks.server.ts`` sees every request. The same in every SvelteKit app, so a script
can state it. The default folders are assumed (``kit.files`` can move them).
"""

from __future__ import annotations

import re
from collections import Counter
from typing import Any

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, SourceFiles, Unit
from .. import resolver
from ..shared.js_paths import resolve_relative
from ..shared.routed_apps import (
    config_roots,
    group,
    join,
    nearest,
    own_files,
    package_name,
)
from ..shared.tsconfig import alias_target as resolve_alias

_CONFIG = re.compile(r"svelte\.config\.(?:js|ts|mjs|cjs)")
_KIT = re.compile(r"@sveltejs/(?:kit|adapter-)|svelte-adapter-|\bkit\s*:")
_ADAPTER = re.compile(r"""\bfrom\s+['"]((?:@[\w-]+/)?(?:svelte-)?adapter-[\w-]+)['"]""")
#: ``+page.svelte``, ``+page@.svelte``, ``+layout.server.ts``, ``+server.js``, ``+error.svelte``.
_ROUTE_FILE = re.compile(r"\+(page|layout|server|error)(?:@[^.]*)?(\.server)?\.(svelte|ts|js)")
_GROUP = re.compile(r"\([^)]+\)")  # (app)/dashboard is /dashboard
_ACTIONS = re.compile(r"^export\s+const\s+actions\b")
_METHOD = re.compile(
    r"^export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|fallback)\b"
)


def kit_roots(files: SourceFiles) -> list[tuple[str, str]]:
    """``(folder, config)`` for each svelte.config that configures the kit."""
    return [
        (root, config)
        for root, config in config_roots(files.files, _CONFIG)
        if _KIT.search(files.text(config) or "")
    ]


def route_of(relative: str) -> tuple[str, str] | None:
    """``(role, route id)`` of a file under ``src/routes``, in SvelteKit's own spelling.

    ``(app)/blog/[slug]/+page.svelte`` is ``("+page.svelte", "/blog/[slug]")``: a group
    adds no segment. The role is the file name with ``.js`` read as ``.ts`` and a layout
    reset (``+page@.svelte``) dropped. None for a file with no ``+`` meaning.
    """
    *folders, name = relative.split("/")
    match = _ROUTE_FILE.fullmatch(name)
    if match is None:
        return None
    kind, server, ext = match.groups()
    role = f"+{kind}{server or ''}.{'svelte' if ext == 'svelte' else 'ts'}"
    return role, "/" + "/".join(f for f in folders if not _GROUP.fullmatch(f))


def _first(base: str, known: set[str], *stems: str) -> str | None:
    for name in stems:
        for ext in (".ts", ".js"):
            for path in (join(base, name + ext), join(base, name, "index" + ext)):
                if path in known:
                    return path
    return None


def _methods(path: str, files: SourceFiles) -> str:
    """The HTTP methods a ``+server`` file exports, as ``GET,POST``."""
    found = [m.group(1) for line in files.lines(path) if (m := _METHOD.match(line))]
    return ",".join(dict.fromkeys(found))


def _routes(base: str, mine: list[str], files: SourceFiles, found: Findings) -> dict[str, int]:
    """Entries and route literals for ``src/routes``. Returns the count of each ``+`` file."""
    by_role: dict[str, list[str]] = {}
    for path in mine:
        hit = route_of(path[len(base) + 1 :]) if path.startswith(base + "/") else None
        if hit is None:
            continue
        role, route = hit
        by_role.setdefault(role, []).append(path)
        if role == "+page.svelte":
            found.literals.append(Literal("route", route, path, 1, "producer"))
        elif role == "+server.ts":
            methods = _methods(path, files)
            detail = {"method": methods} if methods else {}
            found.literals.append(Literal("route", route, path, 1, "producer", detail))
    loads = by_role.get("+page.server.ts", []) + by_role.get("+layout.server.ts", [])
    actions = [
        p for p in by_role.get("+page.server.ts", [])
        if any(_ACTIONS.match(line) for line in files.lines(p))
    ]  # fmt: skip
    surfaces = (
        ("pages", f"pages under {base}", by_role.get("+page.svelte", []),
         "A visitor opens the URL: hooks, then the layouts' and the page's load functions, then the page renders."),
        ("http-routes", f"endpoints under {base}", by_role.get("+server.ts", []),
         "A client calls the URL and the exported GET/POST/... function answers."),
        ("server-load", "server load files", loads,
         "A page request, or a client-side navigation asking for the page's data, runs `load` on the server."),
        ("form-actions", "pages with form actions", actions,
         "A form POSTs to the page (`?/name`) and the matching action runs on the server."),
    )  # fmt: skip
    for what, noun, paths, trigger in surfaces:
        if paths:
            found.entry_points.append(group(what, noun, paths, trigger, "request"))
    special = Counter({role: len(paths) for role, paths in by_role.items()})
    for said in ("+page.svelte", "+server.ts"):
        special.pop(said, None)
    return dict(sorted(special.items()))


def _hooks(src: str, files: SourceFiles, found: Findings) -> None:
    known = set(files.files)
    surfaces = (
        ("hooks.server", "http-middleware", "request",
         "Every request passes through `handle` before any route; `init` runs once at server start."),
        ("hooks.client", "client-hooks", "lifecycle",
         "The app starts in the browser; `handleError` sees client-side errors."),
        ("service-worker", "service-worker", "lifecycle",
         "The browser installs the service worker, which then sees the page's fetches."),
    )  # fmt: skip
    for name, what, kind, trigger in surfaces:
        if path := _first(src, known, name):
            found.entry_points.append(EntryPoint(what, path, path, 1, trigger, trigger_kind=kind))


def _app(root: str, config: str, roots: list[str], files: SourceFiles) -> Findings:
    found = Findings()
    mine = own_files(root, roots, files)
    src = join(root, "src")
    detail: dict[str, Any] = {}
    if match := _ADAPTER.search(files.text(config) or ""):
        detail["adapter"] = match.group(1)
    special = _routes(join(src, "routes"), mine, files, found)
    if special:
        detail["special_files"] = special
    matchers = [p for p in mine if p.startswith(join(src, "params") + "/")]
    if matchers:
        detail["param_matchers"] = len(matchers)
    _hooks(src, files, found)
    found.units.append(
        Unit("sveltekit-app", package_name(root, files), root or ".", config,
             ["sveltekit", "svelte"], detail)
    )  # fmt: skip
    return found


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    roots = kit_roots(files)
    folders = [folder for folder, _ in roots]
    for folder, config in roots:
        found.extend(_app(folder, config, folders, files))
    return found


@resolver("sveltekit-lib")
def sveltekit_lib(index: RefIndex, origin: str, target: str) -> str | None:
    """``$lib/x`` as ``src/lib/x`` of the app the importing file belongs to."""
    if "sveltekit-roots" not in index.cache:
        index.cache["sveltekit-roots"] = [root for root, _ in kit_roots(index.files)]
    root = nearest(origin, index.cache["sveltekit-roots"])
    if root is None or resolve_alias(index, origin, target):
        return None  # not a SvelteKit file, or a tsconfig in the source already resolves it
    hit = resolve_relative(index, "", join(root, "src/lib", target[len("$lib") :].lstrip("/")))
    return hit if isinstance(hit, str) else None
