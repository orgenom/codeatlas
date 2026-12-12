"""Next.js: what the folder layout of an app says is a route, and what runs around it.

The framework reads structure from file names. Under ``app/`` a folder is a URL
segment and ``page`` / ``route`` files make it reachable. Under ``pages/`` every
file is a route and ``pages/api`` holds the handlers. ``middleware`` (``proxy``
from Next 16) and ``instrumentation`` sit beside them. All of this is the same
in every Next.js app, so a script can state it. Which components render on the
server and which in the browser is only counted here, never decided.
"""

from __future__ import annotations

import json
import re
from collections import Counter
from typing import Any

from ...survey import EntryPoint, Findings, Literal, SourceFiles, Unit

CODE = (".tsx", ".ts", ".jsx", ".js", ".mjs")
PAGE = CODE + (".mdx", ".md")
#: App-router files that shape a segment without being a way in.
SPECIAL = (
    "layout", "template", "loading", "error", "global-error", "not-found", "default",
    "forbidden", "unauthorized", "sitemap", "robots", "manifest", "opengraph-image",
    "twitter-image", "icon", "apple-icon",
)  # fmt: skip
#: Pages-router files that wrap or replace pages and have no URL of their own.
WRAPPERS = ("_app", "_document", "_error")

_CONFIG = re.compile(r"next\.config\.(?:mjs|js|ts|mts|cjs)")
_OUTPUT = re.compile(r"""\boutput\s*:\s*['"](standalone|export)['"]""")
_DIRECTIVE = re.compile(r"""^\s*['"]use (client|server)['"]""")
_GROUP = re.compile(r"\([^.)][^)]*\)")  # (marketing): organises files, adds no URL segment
_INTERCEPT = re.compile(r"\(\.{1,3}\)")  # (.)photo: shows another route in place


def _folder(path: str) -> str:
    return path.rpartition("/")[0]


def _under(folder: str, path: str) -> bool:
    return not folder or path.startswith(folder + "/")


def _join(*parts: str) -> str:
    return "/".join(p for p in parts if p)


def _nearest(path: str, folders: list[str]) -> str | None:
    """The deepest of ``folders`` that contains ``path``."""
    inside = [f for f in folders if _under(f, path)]
    return max(inside, key=len) if inside else None


def app_roots(paths: list[str]) -> list[tuple[str, str]]:
    """``(folder, config file)`` for every ``next.config.*``. ``""`` is the source root."""
    return sorted((_folder(p), p) for p in paths if _CONFIG.fullmatch(p.rsplit("/", 1)[-1].lower()))


def _stem(name: str, extensions: tuple[str, ...]) -> str | None:
    lower = name.lower()
    return name[: name.rfind(".")] if lower.endswith(extensions) else None


def app_route(relative: str) -> tuple[str, str] | None:
    """``(role, URL pattern)`` of a file under ``app/``. The role is its file name.

    ``(shop)/cart/page.tsx`` is ``/cart``: route groups and ``@slot`` folders add no
    segment. None for a file Next gives no meaning, and for what has no URL of
    its own: a private ``_folder`` or an intercepting ``(.)segment``.
    """
    *folders, name = relative.split("/")
    role = _stem(name, PAGE)
    if role is None and name.lower() == "route.go":  # Next 16.5, experimental.goRoutes
        role = "route"
    if role is None or role not in ("page", "route", *SPECIAL):
        return None
    if any(f.startswith("_") or _INTERCEPT.match(f) for f in folders):
        return None
    kept = [f for f in folders if not _GROUP.fullmatch(f) and not f.startswith("@")]
    return role, "/" + "/".join(kept)


def pages_route(relative: str) -> str | None:
    """The URL pattern of a file under ``pages/``. None for ``_app`` and friends."""
    parts = relative.split("/")
    stem = _stem(parts[-1], PAGE)
    if stem is None or stem in WRAPPERS or parts[-1].lower().endswith(".d.ts"):
        return None
    parts[-1] = stem
    if stem == "index":
        parts.pop()
    return "/" + "/".join(parts)


def _name(root: str, files: SourceFiles) -> str:
    """The package name beside the config, or the folder."""
    try:
        data = json.loads(files.text(_join(root, "package.json")) or "")
    except json.JSONDecodeError:
        data = None
    if isinstance(data, dict) and isinstance(data.get("name"), str) and data["name"]:
        return data["name"]
    return root.rsplit("/", 1)[-1] if root else files.root.name


def _group(what: str, noun: str, paths: list[str], trigger: str, kind: str) -> EntryPoint:
    """One candidate for a whole surface: forty pages are one line with a count."""
    name = paths[0] if len(paths) == 1 else f"{len(paths)} {noun}"
    return EntryPoint(what, name, paths[0], 1, trigger, count=len(paths), trigger_kind=kind)


def _router_dir(root: str, name: str, mine: list[str]) -> str | None:
    """``app`` or ``pages`` at the root, or under ``src/``. The root one wins, as in Next."""
    for folder in (_join(root, name), _join(root, "src", name)):
        if any(f.startswith(folder + "/") for f in mine):
            return folder
    return None


def _directives(mine: list[str], files: SourceFiles) -> Counter[str]:
    """How many files open with ``"use client"`` or ``"use server"``."""
    seen: Counter[str] = Counter()
    for path in mine:
        if not path.lower().endswith(CODE):
            continue
        for line in files.lines(path)[:5]:
            if match := _DIRECTIVE.match(line):
                seen[match.group(1)] += 1
                break
    return seen


def _app_router(folder: str, mine: list[str], found: Findings) -> dict[str, int]:
    """Entries and route literals for ``app/``. Returns the count of each special file."""
    pages: list[str] = []
    handlers: list[str] = []
    special: Counter[str] = Counter()
    for path in mine:
        if not path.startswith(folder + "/"):
            continue
        hit = app_route(path[len(folder) + 1 :])
        if hit is None:
            continue
        role, route = hit
        if role == "page":
            pages.append(path)
        elif role == "route":
            handlers.append(path)
        else:
            special[role] += 1
            continue
        found.literals.append(Literal("route", route, path, 1))
    if pages:
        found.entry_points.append(
            _group("app-pages", f"pages under {folder}", pages,
                   "A visitor opens the URL; the server renders the layouts above it, then the page.",
                   "request")
        )  # fmt: skip
    if handlers:
        found.entry_points.append(
            _group("route-handlers", f"route handlers under {folder}", handlers,
                   "A client calls the URL and the exported GET/POST/... function answers.",
                   "request")
        )  # fmt: skip
    return dict(sorted(special.items()))


def _pages_router(folder: str, mine: list[str], found: Findings) -> None:
    pages: list[str] = []
    api: list[str] = []
    for path in mine:
        if not path.startswith(folder + "/"):
            continue
        route = pages_route(path[len(folder) + 1 :])
        if route is None:
            continue
        is_api = route == "/api" or route.startswith("/api/")
        if is_api and not path.lower().endswith(CODE):
            continue
        (api if is_api else pages).append(path)
        found.literals.append(Literal("route", route, path, 1))
    if api:
        found.entry_points.append(
            _group("api-routes", f"API routes under {folder}/api", api,
                   "A client calls /api/...; the default-exported handler answers.", "request")
        )  # fmt: skip
    # The node pack already reports `src/pages` as "pages". Say it only where it does not.
    if pages and not folder.endswith("src/pages"):
        found.entry_points.append(
            EntryPoint("pages", f"{len(pages)} pages", folder, None,
                       "A visitor opens a page.", count=len(pages), trigger_kind="request")
        )  # fmt: skip


def _singletons(root: str, files: SourceFiles, found: Findings) -> None:
    """Files Next looks for by name at the root or under ``src/``."""
    known = set(files.files)

    def first(*stems: str) -> str | None:
        for base in (root, _join(root, "src")):
            for stem in stems:
                for ext in (".ts", ".js", ".mjs", ".go"):  # proxy.go: Next 16.5, experimental
                    if (path := _join(base, stem + ext)) in known:
                        return path
        return None

    if gate := first("proxy", "middleware"):
        found.entry_points.append(
            EntryPoint("http-middleware", gate, gate, 1,
                       "Every request the matcher covers passes through it before routing.",
                       trigger_kind="request")
        )  # fmt: skip
    if start := first("instrumentation"):
        found.entry_points.append(
            EntryPoint("instrumentation", start, start, 1,
                       "A server instance starts and calls register() once.",
                       trigger_kind="lifecycle")
        )  # fmt: skip
    if client := first("instrumentation-client"):
        found.entry_points.append(
            EntryPoint("instrumentation", client, client, 1,
                       "The browser loads the app, before it hydrates.", trigger_kind="lifecycle")
        )  # fmt: skip


def _app(root: str, config: str, inner: list[str], files: SourceFiles) -> Findings:
    found = Findings()
    mine = [f for f in files.files if _under(root, f) and _nearest(f, inner) == root]
    detail: dict[str, Any] = {}
    routers: list[str] = []
    if app := _router_dir(root, "app", mine):
        routers.append("app")
        special = _app_router(app, mine, found)
        if special:
            detail["special_files"] = special
    if pages := _router_dir(root, "pages", mine):
        routers.append("pages")
        _pages_router(pages, mine, found)
    _singletons(root, files, found)
    detail["routers"] = routers
    if match := _OUTPUT.search(files.text(config) or ""):
        detail["output"] = match.group(1)
    directives = _directives(mine, files)
    if directives["client"]:
        detail["client_files"] = directives["client"]
    if directives["server"]:
        detail["server_action_files"] = directives["server"]
    unit = Unit(
        "next-app", _name(root, files), root or ".", config, ["next", "react"], detail, refines=True
    )
    found.units.append(unit)
    return found


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    roots = app_roots(files.files)
    folders = [folder for folder, _ in roots]
    for folder, config in roots:
        found.extend(_app(folder, config, folders, files))
    return found
