"""Vite: the page a visit starts on, and the module that page loads.

A Vite app has no ``main``: ``index.html`` is the entry, and its
``<script type="module" src>`` names the first module. Everything else is
ordinary imports, which the node pack follows. A ``vite.config`` with no such
page (a library build, a test runner, a framework that only uses Vite
underneath) gets no unit from here: the framework's own pack speaks for it.
"""

from __future__ import annotations

import json
import re
from typing import Any

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, SourceFiles, Unit
from .. import resolver
from ..shared.js_paths import resolve_relative
from ..shared.tsconfig import alias_target

#: Plugins that say which UI library the app is written in.
PLUGINS = {
    "@vitejs/plugin-react": "react", "@vitejs/plugin-react-swc": "react",
    "@vitejs/plugin-vue": "vue", "@sveltejs/vite-plugin-svelte": "svelte",
    "vite-plugin-solid": "solid", "@preact/preset-vite": "preact",
}  # fmt: skip

_CONFIG = re.compile(r"vite\.config\.(?:mjs|js|ts|mts|cjs|cts)")
_IMPORT = re.compile(r"""\bfrom\s+['"]([^'"]+)['"]""")
_SCRIPT = re.compile(r"""<script\b[^>]*\bsrc=["']([^"']+)["']""")
_MODULE = re.compile(r"""\btype=["']module["']""")
_LIB = re.compile(r"^\s*lib\s*:")
#: `'@': path.resolve(__dirname, './src')` or `fileURLToPath(new URL('./src', import.meta.url))`.
_ALIAS = re.compile(
    r"""(?:^|[{,\s])['"]?([@~#$][\w/-]*|\w[\w-]*)['"]?\s*:\s*(?:['"]|[\w.]+\([^'"\n]*['"])(\.{0,2}/?[\w./-]+)['"]"""
)
_ALIAS_OPEN = re.compile(r"\balias\s*:\s*\{?")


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


def vite_roots(paths: list[str]) -> list[tuple[str, str]]:
    """``(folder, config file)`` for every ``vite.config.*``. ``""`` is the source root."""
    return sorted((_folder(p), p) for p in paths if _CONFIG.fullmatch(p.rsplit("/", 1)[-1].lower()))


def _served(root: str, target: str, html: str, known: set[str] | None, index: RefIndex | None) -> str | None:  # fmt: skip
    """The source file a ``src`` attribute names. ``/x`` is from the Vite root."""
    if "://" in target or target.startswith("//"):
        return None
    target = target.split("?", 1)[0]
    path = _join(root, target.lstrip("/")) if target.startswith("/") else None
    if path is None:
        parts: list[str] = []
        for part in f"{_folder(html)}/{target}".split("/"):
            if part == ".." and parts:
                parts.pop()
            elif part not in ("", ".", ".."):
                parts.append(part)
        path = "/".join(parts)
    exists = index.exists(path) if index else path in (known or set())
    return path if exists else None


def html_entries(root: str, mine: list[str], files: SourceFiles) -> list[EntryPoint]:
    """Pages of this app that load a module from the source. ``public/`` is copied, not built."""
    known = set(files.files)
    out: list[EntryPoint] = []
    for html in mine:
        if not html.lower().endswith(".html") or html.startswith(_join(root, "public") + "/"):
            continue
        for number, line in enumerate(files.lines(html), start=1):
            match = _SCRIPT.search(line)
            if not match or not _MODULE.search(line):
                continue
            script = _served(root, match.group(1), html, known, None)
            if script:
                out.append(
                    EntryPoint("spa-entry", script, html, number,
                               "A visitor opens the page and the browser loads this module.",
                               trigger_kind="request")
                )  # fmt: skip
    return out


def _name(root: str, files: SourceFiles) -> str:
    """The package name beside the config, or the folder."""
    try:
        data = json.loads(files.text(_join(root, "package.json")) or "")
    except json.JSONDecodeError:
        data = None
    if isinstance(data, dict) and isinstance(data.get("name"), str) and data["name"]:
        return data["name"]
    return root.rsplit("/", 1)[-1] if root else files.root.name


def _app(root: str, config: str, inner: list[str], files: SourceFiles) -> Findings:
    found = Findings()
    mine = [f for f in files.files if _under(root, f) and _nearest(f, inner) == root]
    lines = files.lines(config)
    imports = [m for line in lines for m in _IMPORT.findall(line)]
    tech = ["vite"] + sorted({PLUGINS[i] for i in imports if i in PLUGINS})
    plugins = [i for i in imports if not i.startswith((".", "node:")) and i != "vite"]
    detail: dict[str, Any] = {"plugins": plugins} if plugins else {}
    entries = html_entries(root, mine, files)
    if entries:
        detail["pages"] = sorted({e.path for e in entries})
        found.units.append(
            Unit("vite-app", _name(root, files), root or ".", config, tech, detail, refines=True)
        )
        found.entry_points += entries
    elif any(_LIB.match(line) for line in lines):
        found.units.append(
            Unit(
                "vite-library", _name(root, files), root or ".", config, tech, detail, refines=True
            )
        )
    return found


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    roots = vite_roots(files.files)
    folders = [folder for folder, _ in roots]
    for folder, config in roots:
        found.extend(_app(folder, config, folders, files))
    return found


# -- references -----------------------------------------------------------------------------


def _roots(index: RefIndex) -> dict[str, str]:
    """``{vite root: config}``, read once."""
    if "vite-roots" not in index.cache:
        index.cache["vite-roots"] = {
            _folder(p): p
            for p in sorted(index.all)
            if _CONFIG.fullmatch(p.rsplit("/", 1)[-1].lower())
        }
    return index.cache["vite-roots"]


@resolver("vite-html")
def vite_html(index: RefIndex, origin: str, target: str) -> str | None:
    """``<script src>`` in a page: ``/src/main.ts`` is from the Vite root, the rest from the page."""
    root = _nearest(origin, list(_roots(index)))
    if root is None:
        return None
    return _served(root, target, origin, None, index)


def config_aliases(lines: list[str]) -> dict[str, list[str]]:
    """``resolve.alias`` rows written as plain strings, in tsconfig ``paths`` form.

    Reads the object form, on one line or one alias per line. The array form
    (``[{ find, replacement }]``) and computed values are not read.
    """
    table: dict[str, list[str]] = {}
    inside = False
    for line in lines:
        opened = _ALIAS_OPEN.search(line)
        if not (inside or opened):
            continue
        rows = line[opened.end() :] if opened else line
        for match in _ALIAS.finditer(rows):
            name, folder = match.group(1), match.group(2).rstrip("/")
            table[name] = [folder]
            table[f"{name}/*"] = [f"{folder}/*"]
        inside = "}" not in rows
    return table


def _from(index: RefIndex, folder: str, relative: str) -> str | None:
    """``relative`` seen from ``folder``, as a file: the node pack's own extension rules."""
    relative = relative if relative.startswith(".") else f"./{relative}"
    path = resolve_relative(index, _join(folder, "_"), relative)
    return path if isinstance(path, str) else None


def _match(index: RefIndex, base: str, table: dict[str, list[str]], target: str) -> str | None:
    for pattern, targets in table.items():
        prefix, star, _ = pattern.partition("*")
        if not (target.startswith(prefix) if star else target == pattern):
            continue
        for candidate in targets:
            path = _from(index, base, candidate.replace("*", target[len(prefix) :]))
            if path:
                return path
    return None


@resolver("vite-alias")
def vite_alias(index: RefIndex, origin: str, target: str) -> str | None:
    """A ``resolve.alias`` from ``vite.config``, for a file of a Vite app.

    None where tsconfig ``paths`` already resolve the import: that reference is the
    tsconfig pack's, and answering here too would count the line twice.
    """
    roots = _roots(index)
    root = _nearest(origin, list(roots))
    if root is None or alias_target(index, origin, target):
        return None
    key = f"vite-alias:{root}"
    if key not in index.cache:
        index.cache[key] = config_aliases(index.files.lines(roots[root]))
    return _match(index, root, index.cache[key], target)
