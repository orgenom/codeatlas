"""Astro: what the folder layout of a site says runs, and when.

Astro's structure is in file names: a file under ``src/pages`` is a route, a
code file there is an endpoint, ``src/middleware`` sees every request,
``src/actions`` holds the server functions and the content config declares the
collections. All of it is fixed by the framework, so it is the same in every
Astro site. Whether a page runs at build time or at request time is in the
config (``output``) and in ``prerender`` lines, and is reported, not decided.
"""

from __future__ import annotations

import json
import re
from typing import Any

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, Runtime, SourceFiles, Unit
from .. import resolver

CODE = (".ts", ".js", ".mjs", ".mts", ".cjs")
#: What Astro turns into a page. Any other file under ``pages`` is not a route.
PAGES = (".astro", ".md", ".mdx", ".html", ".markdown", ".mdoc")
ADAPTERS = ("node", "vercel", "netlify", "cloudflare", "deno")

_CONFIG = re.compile(r"astro\.config\.(?:mjs|js|ts|mts|cjs|cts)")
_IMPORT = re.compile(r"""\bfrom\s+['"]([^'"]+)['"]""")
_OUTPUT = re.compile(r"""\boutput\s*:\s*['"](static|server|hybrid)['"]""")
_SITE = re.compile(r"""\bsite\s*:\s*['"]([^'"]+)['"]""")
_SRC_DIR = re.compile(r"""\bsrcDir\s*:\s*['"]\.?/?([^'"]+?)/?['"]""")
_COLLECTIONS = re.compile(r"\bexport\s+const\s+collections\s*=\s*\{")
#: `blog,` or `blog: defineCollection(...)` or `"blog-posts": posts`. A spread is not a key.
_KEY = re.compile(r"""\s*['"]?([\w$-]+)['"]?\s*(?::|$)""")


def _folder(path: str) -> str:
    return path.rpartition("/")[0]


def _under(folder: str, path: str) -> bool:
    return not folder or path.startswith(folder + "/")


def _join(*parts: str) -> str:
    return "/".join(p for p in parts if p)


def site_roots(paths: list[str]) -> list[tuple[str, str]]:
    """``(folder, config file)`` for every ``astro.config.*``. ``""`` is the source root."""
    return sorted((_folder(p), p) for p in paths if _CONFIG.fullmatch(p.rsplit("/", 1)[-1].lower()))


def _nearest(path: str, folders: list[str]) -> str | None:
    """The deepest of ``folders`` that contains ``path``."""
    inside = [f for f in folders if _under(f, path)]
    return max(inside, key=len) if inside else None


def route_of(relative: str) -> str | None:
    """The URL pattern a file under ``pages`` answers, in Astro's own spelling.

    ``blog/[slug].astro`` is ``/blog/[slug]`` and ``rss.xml.ts`` is ``/rss.xml``.
    None for what Astro leaves out: a ``_`` file or folder, or an unknown extension.
    """
    parts = relative.split("/")
    if any(part.startswith("_") for part in parts):
        return None
    name = parts[-1]
    lower = name.lower()
    if not lower.endswith(PAGES + CODE):
        return None
    parts[-1] = name[: name.rfind(".")]
    if parts[-1] == "index":
        parts.pop()
    return "/" + "/".join(parts)


def _first(folder: str, files: SourceFiles, *stems: str) -> str | None:
    """The first existing ``folder/stem.ext`` for a code extension."""
    known = set(files.files)
    for stem in stems:
        for ext in CODE:
            if (path := _join(folder, stem + ext)) in known:
                return path
    return None


def content_config(src: str, files: SourceFiles) -> str | None:
    """``src/content.config.*`` (Astro 5 and later) or the older ``src/content/config.*``."""
    return _first(src, files, "content.config", "content/config")


def collection_names(lines: list[str]) -> list[tuple[str, int]]:
    """The keys of ``export const collections = { ... }``, each with its line."""
    out: list[tuple[str, int]] = []
    depth, item, item_line, started = 0, "", 0, False
    for number, line in enumerate(lines, start=1):
        if not started:
            match = _COLLECTIONS.search(line)
            if not match:
                continue
            started, line = True, line[match.end() - 1 :]
        elif line.lstrip().startswith("//"):
            continue
        for char in line + "\n":
            if char in "{([":
                depth += 1
                if depth == 1:
                    continue  # the brace that opens the table
            elif char in "})]":
                depth -= 1
            if depth == 0 or (depth == 1 and char == ","):
                if key := _KEY.match(item):
                    out.append((key.group(1), item_line))
                item = ""
                if depth == 0:
                    return out
                continue
            if not item.strip():
                item_line = number
            item += char
    return out


def _config_facts(text: str) -> dict[str, Any]:
    """What the config file states in plain text. A computed value is simply absent."""
    imports = [m for m in _IMPORT.findall(text) if not m.startswith((".", "node:", "astro/"))]
    detail: dict[str, Any] = {"output": "static"}
    if match := _OUTPUT.search(text):
        detail["output"] = match.group(1)
    adapter = next((i for i in imports if i.split("/")[-1] in ADAPTERS and "astro" in i), None)
    if adapter:
        detail["adapter"] = adapter
    integrations = [i for i in imports if i != adapter]
    if integrations:
        detail["integrations"] = integrations
    if match := _SITE.search(text):
        detail["site"] = match.group(1)
    return detail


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
    """One candidate for a whole surface: forty endpoints are one line with a count."""
    name = paths[0] if len(paths) == 1 else f"{len(paths)} {noun}"
    return EntryPoint(what, name, paths[0], 1, trigger, count=len(paths), trigger_kind=kind)


def _site(root: str, config: str, inner: list[str], files: SourceFiles) -> Findings:
    found = Findings()
    text = files.text(config) or ""
    detail = _config_facts(text)
    src = _join(root, match.group(1) if (match := _SRC_DIR.search(text)) else "src")
    mine = [f for f in files.files if _under(root, f) and _nearest(f, inner) == root]
    tech = ["astro"] + [
        i.rsplit("/", 1)[-1] for i in detail.get("integrations", []) if i.startswith("@astrojs/")
    ]
    found.units.append(
        Unit("astro-site", _name(root, files), root or ".", config, tech, detail, refines=True)
    )

    pages = _join(src, "pages") + "/"
    endpoints: list[str] = []
    for path in mine:
        if not path.startswith(pages):
            continue
        route = route_of(path[len(pages) :])
        if route is None:
            continue
        found.literals.append(Literal("route", route, path, 1))
        if path.lower().endswith(CODE):
            endpoints.append(path)
    if endpoints:
        found.entry_points.append(
            _group("endpoints", "endpoints", endpoints,
                   "A client requests the URL and the exported GET/POST/ALL function answers "
                   "(once, at build time, when the route is prerendered).", "request")
        )  # fmt: skip
    if middleware := _first(src, files, "middleware", "middleware/index"):
        found.entry_points.append(
            EntryPoint("http-middleware", middleware, middleware, 1,
                       "Every page and endpoint render passes through onRequest first.",
                       trigger_kind="request")
        )  # fmt: skip
    if actions := _first(src, files, "actions/index", "actions"):
        found.entry_points.append(
            EntryPoint("server-actions", actions, actions, 1,
                       "A form or client script calls an action; it runs on the server.",
                       trigger_kind="request")
        )  # fmt: skip
    if content := content_config(src, files):
        names = collection_names(files.lines(content))
        label = ", ".join(n for n, _ in names) or content
        found.entry_points.append(
            EntryPoint("content-collections", label, content, names[0][1] if names else 1,
                       "The build (or dev server) loads and validates the content entries.",
                       count=max(1, len(names)), trigger_kind="data")
        )  # fmt: skip
        found.literals += [
            Literal("astro-content-collection", n, content, line) for n, line in names
        ]
    if db := _first(root, files, "db/config"):
        found.runtime.append(
            Runtime(
                "datastore", "astro:db", db, 1, {"engine": "libsql", "declared_by": "db/config"}
            )
        )
    return found


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    roots = site_roots(files.files)
    folders = [folder for folder, _ in roots]
    for folder, config in roots:
        found.extend(_site(folder, config, folders, files))
    return found


# -- references -----------------------------------------------------------------------------
# Alias imports are the tsconfig pack's. Only the collection name is Astro's own.


@resolver("astro-collection")
def astro_collection(index: RefIndex, origin: str, target: str) -> str | None:
    """A collection name is declared in the content config of the site the file is in."""
    if "astro-collections" not in index.cache:
        table: dict[str, dict[str, str]] = {}
        for root, config in site_roots(index.files.files):
            text = index.files.text(config) or ""
            src = _join(root, match.group(1) if (match := _SRC_DIR.search(text)) else "src")
            content = content_config(src, index.files)
            if content:
                names = collection_names(index.files.lines(content))
                table[root] = {name: content for name, _ in names}
        index.cache["astro-collections"] = table
    table = index.cache["astro-collections"]
    root = _nearest(origin, list(table))
    return table[root].get(target) if root is not None else None
