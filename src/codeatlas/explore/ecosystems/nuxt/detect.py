"""Nuxt: what the folder layout of an app says runs, and the names it makes global.

Nuxt reads structure from folders. ``pages/`` is the route table, ``server/api`` and
``server/routes`` are Nitro handlers, ``middleware/`` runs on navigation and
``server/middleware/`` on every request, ``plugins/`` at app start, ``modules/`` at
build. ``components/``, ``composables/`` and ``utils/`` are imported for you. All of
that is the same in every Nuxt app, so a script can state it.

Nuxt 4 keeps the app's own folders in ``app/`` and Nuxt 3 at the root; ``srcDir``
overrides both. ``server/``, ``modules/`` and ``shared/`` stay at the root.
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
    env_literals,
    group,
    join,
    nearest,
    own_files,
    package_name,
    stem,
)
from ..shared.tsconfig import alias_target as resolve_alias

CODE = (".ts", ".js", ".mjs", ".mts", ".cjs")
PAGE = (".vue", ".tsx", ".jsx", ".ts", ".js")
COMPONENT = (".vue", ".tsx", ".jsx")
#: Folders (and files) that mark ``app/`` as the Nuxt 4 source folder.
APP_MARKS = ("pages/", "layouts/", "components/", "composables/", "middleware/", "plugins/",
             "app.vue", "error.vue", "app.config.ts")  # fmt: skip

_CONFIG = re.compile(r"nuxt\.config\.(?:ts|js|mjs|mts|cjs)")
_SRC_DIR = re.compile(r"""\bsrcDir\s*:\s*['"]\.?/?([^'"]+?)/?['"]""")
_SSR_OFF = re.compile(r"\bssr\s*:\s*false\b")
_PRESET = re.compile(r"""\bpreset\s*:\s*['"]([\w-]+)['"]""")
_METHOD = re.compile(r"\.(get|post|put|patch|delete|head|options|connect|trace)$", re.I)
_GROUP = re.compile(r"\([^)]+\)")  # pages/(marketing)/about.vue is /about
_EXPORT = re.compile(r"^export\s+(?:async\s+)?(?:const|function\*?|let|class)\s+([A-Za-z_$][\w$]*)")
_DEFAULT = re.compile(r"^export\s+default\b")
_WORDS = re.compile(r"[A-Z]+(?![a-z])|[A-Z]?[a-z0-9]+")
_QUOTED = re.compile(r"""['"]([\w-]+)['"]""")
#: Strings, comments, brackets, names. Enough to walk an object literal.
_TOKEN = re.compile(
    r"""(?P<str>'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`)|//[^\n]*|/\*.*?\*/"""
    r"""|(?P<name>[A-Za-z_$][\w$]*)|(?P<op>[{}\[\](),:])""",
    re.S,
)


# -- where things are ------------------------------------------------------------------------


def source_dir(root: str, config_text: str, mine: list[str]) -> str:
    """``srcDir`` if the config sets it, ``app/`` when it holds the app (Nuxt 4), else the root."""
    if match := _SRC_DIR.search(config_text):
        return join(root, match.group(1))
    app = join(root, "app") + "/"
    return app[:-1] if any(f.startswith(tuple(app + m for m in APP_MARKS)) for f in mine) else root


def page_route(relative: str) -> str | None:
    """The URL pattern of a file under ``pages/``: ``users/[id].vue`` is ``/users/[id]``."""
    parts = relative.split("/")
    name = stem(parts[-1], PAGE)
    if name is None or parts[-1].lower().endswith(".d.ts"):
        return None
    parts[-1] = name
    if name == "index":
        parts.pop()
    return "/" + "/".join(p for p in parts if not _GROUP.fullmatch(p))


def server_route(relative: str) -> tuple[str, str | None] | None:
    """``(URL pattern, method)`` of a Nitro handler: ``api/users/[id].get.ts`` is GET /api/users/[id]."""
    parts = relative.split("/")
    name = stem(parts[-1], CODE)
    if name is None or parts[-1].lower().endswith(".d.ts"):
        return None
    method = None
    if match := _METHOD.search(name):
        method, name = match.group(1).upper(), name[: match.start()]
    parts[-1] = name
    if name == "index":
        parts.pop()
    return "/" + "/".join(parts), method


def _children(folder: str, mine: list[str], extensions: tuple[str, ...]) -> list[str]:
    """Files directly in ``folder``, and each sub-folder's ``index``: what Nuxt scans by default."""
    out = []
    for path in mine:
        if not path.startswith(folder + "/") or not path.lower().endswith(extensions):
            continue
        rest = path[len(folder) + 1 :].split("/")
        if len(rest) == 1 or (len(rest) == 2 and rest[1].rsplit(".", 1)[0] == "index"):
            out.append(path)
    return out


def _below(folder: str, mine: list[str], extensions: tuple[str, ...]) -> list[str]:
    return [p for p in mine if p.startswith(folder + "/") and p.lower().endswith(extensions)]


# -- what the config states ------------------------------------------------------------------


def object_keys(text: str, start: int) -> list[tuple[str, int]]:
    """``(dotted key, offset)`` for the leaf keys of the object literal opening at ``start``.

    ``{ a: 1, public: { b: 2 } }`` gives ``a`` and ``public.b``. Objects inside calls and
    arrays are values, not groups, and their keys are left out.
    """
    out: list[tuple[str, int]] = []
    frames: list[str | None] = []  # a key for a group, "" for the root, None for a value
    tokens = [t for t in _TOKEN.finditer(text, start) if t.lastgroup]
    ops = [t.group("op") for t in tokens] + [None, None]
    expect_key = False
    pending: str | None = None  # a key whose value is the object about to open
    for i, token in enumerate(tokens):
        op = ops[i]
        if op == "{":
            frames.append(pending if frames else "")
            expect_key, pending = frames[-1] is not None, None
        elif op in ("[", "("):
            frames.append(None)
            expect_key = False
        elif op in ("}", "]", ")"):
            frames.pop()
            if not frames:
                break
            expect_key = False
        elif op == ",":
            expect_key = frames[-1] is not None
        elif op is None and expect_key and ops[i + 1] in (":", ",", "}"):
            expect_key = False
            if text[max(0, token.start() - 3) : token.start()] == "...":
                continue  # a spread, not a key
            key = token.group("name") or token.group("str")[1:-1]
            if ops[i + 1] == ":" and ops[i + 2] == "{":
                pending = key
            else:
                out.append((".".join([f for f in frames[1:] if f] + [key]), token.start()))
    return out


def runtime_config(text: str) -> list[tuple[str, int]]:
    """``(dotted key, line)`` for every leaf of ``runtimeConfig`` in a config file."""
    match = re.search(r"\bruntimeConfig\s*:\s*\{", text)
    if not match:
        return []
    return [
        (key, text.count("\n", 0, offset) + 1) for key, offset in object_keys(text, match.end() - 1)
    ]


def env_name(key: str) -> str:
    """The variable that overrides a runtimeConfig key: ``public.apiBase`` is NUXT_PUBLIC_API_BASE."""
    words = [re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", part).upper() for part in key.split(".")]
    return "NUXT_" + "_".join(words)


def listed_modules(text: str) -> list[str]:
    """The module names in ``modules: [...]``: plain strings, and the first of a ``[name, options]``."""
    match = re.search(r"\bmodules\s*:\s*\[", text)
    if not match:
        return []
    out: list[str] = []
    depth: list[str] = []
    fresh = False  # the last token opened an inner array
    for token in _TOKEN.finditer(text, match.end() - 1):
        op = token.group("op")
        if op in ("[", "{", "("):
            depth.append(op)
            fresh = op == "[" and len(depth) == 2
            continue
        if op in ("]", "}", ")"):
            depth.pop()
            if not depth:
                break
        elif token.group("str") and (depth == ["["] or (fresh and depth == ["[", "["])):
            out.append(token.group("str")[1:-1])
        fresh = False
    return out


def _config_facts(text: str) -> dict[str, Any]:
    detail: dict[str, Any] = {}
    if _SSR_OFF.search(text):
        detail["ssr"] = False
    if match := _PRESET.search(text):
        detail["nitro_preset"] = match.group(1)
    if modules := listed_modules(text):
        detail["modules"] = modules
    return detail


# -- the app ---------------------------------------------------------------------------------


def _pages(src: str, mine: list[str], found: Findings) -> int:
    folder = join(src, "pages")
    pages = []
    for path in mine:
        if path.startswith(folder + "/") and (route := page_route(path[len(folder) + 1 :])):
            pages.append(path)
            found.literals.append(Literal("route", route, path, 1, "producer"))
    # The node pack already reports `src/pages` as "pages". Say it only where it does not.
    if pages and not folder.endswith("src/pages"):
        found.entry_points.append(
            EntryPoint("pages", f"{len(pages)} pages", folder, None,
                       "A visitor opens the URL (server render), or follows a link (client-side navigation).",
                       count=len(pages), trigger_kind="request")
        )  # fmt: skip
    return len(pages)


def _server(root: str, mine: list[str], found: Findings) -> None:
    handlers = []
    for base, prefix in ((join(root, "server/api"), "/api"), (join(root, "server/routes"), "")):
        for path in _below(base, mine, CODE):
            hit = server_route(path[len(base) + 1 :])
            if hit is None:
                continue
            route, method = hit
            value = (prefix + route).rstrip("/") or "/"
            detail = {"method": method} if method else {}
            found.literals.append(Literal("route", value, path, 1, "producer", detail))
            handlers.append(path)
    if handlers:
        found.entry_points.append(
            group("http-routes", f"server handlers under {join(root, 'server')}", handlers,
                  "A client (the app's own $fetch/useFetch, or anyone) calls the URL; Nitro runs the handler.",
                  "request")
        )  # fmt: skip
    surfaces = (
        ("server/middleware", "http-middleware", "server middleware", "request",
         "Every request to the server passes through it, before any route."),
        ("server/plugins", "server-plugins", "Nitro plugins", "lifecycle",
         "The Nitro server starts and runs each plugin once."),
        ("server/tasks", "server-tasks", "Nitro tasks", "timer",
         "A schedule in `nitro.scheduledTasks`, or `runTask()`, runs it."),
    )  # fmt: skip
    for sub, what, noun, kind, trigger in surfaces:
        if paths := _below(join(root, sub), mine, CODE):
            found.entry_points.append(group(what, noun, paths, trigger, kind))


def _app_surfaces(root: str, src: str, mine: list[str], found: Findings) -> None:
    surfaces = (
        (join(src, "middleware"), "route-middleware", "route middleware", "person",
         "A navigation (first render on the server, then each link in the browser) runs it before the page; `.global` files on every route."),
        (join(src, "plugins"), "app-plugins", "app plugins", "lifecycle",
         "The Vue app is created: once per request on the server, once in the browser (`.server` / `.client` limit it)."),
        (join(root, "modules"), "nuxt-modules", "local modules", "pipeline",
         "nuxt dev or nuxt build starts and runs the module's setup."),
    )  # fmt: skip
    for folder, what, noun, kind, trigger in surfaces:
        if paths := _children(folder, mine, CODE):
            found.entry_points.append(group(what, noun, paths, trigger, kind))


def _app(root: str, config: str, roots: list[str], files: SourceFiles) -> Findings:
    found = Findings()
    text = files.text(config) or ""
    mine = own_files(root, roots, files)
    src = source_dir(root, text, mine)
    detail: dict[str, Any] = {"src_dir": src[len(root) :].lstrip("/") or "."}
    detail.update(_config_facts(text))
    counts = {
        "pages": _pages(src, mine, found),
        "layouts": len(_below(join(src, "layouts"), mine, COMPONENT)),
        "components": len(_below(join(src, "components"), mine, COMPONENT)),
        "composables": len(_children(join(src, "composables"), mine, CODE)),
    }
    detail.update({k: n for k, n in counts.items() if n})
    _app_surfaces(root, src, mine, found)
    _server(root, mine, found)
    for key, line in runtime_config(text):
        role = "producer"
        found.literals.append(Literal("config-key", key, config, line, role))
        found.literals.append(Literal("env", env_name(key), config, line, None, {"overrides": key}))
    server = join(root, "server") + "/"
    found.literals += env_literals(files, [p for p in mine if p == config or p.startswith(server)])
    found.units.append(
        Unit("nuxt-app", package_name(root, files), root or ".", config, ["nuxt", "vue"], detail)
    )
    return found


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    roots = config_roots(files.files, _CONFIG)
    folders = [folder for folder, _ in roots]
    for folder, config in roots:
        found.extend(_app(folder, config, folders, files))
    return found


# -- auto-imports ----------------------------------------------------------------------------


def _pascal(words: list[str]) -> str:
    return "".join(w[:1].upper() + w[1:] for w in words)


def _split(name: str) -> list[str]:
    """``app-header``, ``AppHeader`` and ``app_header`` as ``["app", "header"]``."""
    return [w.lower() for w in _WORDS.findall(name)]


def component_name(relative: str) -> str | None:
    """The tag Nuxt gives a file under ``components/``: ``base/foo/Button.vue`` is ``BaseFooButton``.

    A file name that repeats the end of its folder path is not doubled:
    ``base/BaseButton.vue`` is ``BaseButton``. ``index`` takes the folder's name.
    """
    parts = relative.split("/")
    name = stem(parts[-1], COMPONENT)
    if name is None:
        return None
    name = re.sub(r"\.(?:client|server|global)$", "", name)
    folders = parts[:-1]
    if name.lower() == "index" and folders:
        name = folders.pop()
    own = _split(name)
    keep = len(folders)
    tail: list[str] = []
    for i in range(len(folders) - 1, -1, -1):
        tail = _split(folders[i]) + tail
        if own[: len(tail)] == tail:
            keep = i
    return _pascal([w for f in folders[:keep] for w in _split(f)] + own) or None


def _exports(path: str, files: SourceFiles) -> list[str]:
    """The names a composable or util file exports. A default export takes the file's name."""
    names = []
    for line in files.lines(path):
        if match := _EXPORT.match(line):
            names.append(match.group(1))
        elif _DEFAULT.match(line):
            base = path.rsplit("/", 1)[-1].split(".")[0]
            if base == "index":
                base = path.rsplit("/", 2)[-2]
            words = _split(base)
            names.append(words[0] + _pascal(words[1:]) if words else base)
    return names


def global_names(files: SourceFiles) -> dict[str, str]:
    """Auto-imported names, to the file that declares each.

    Components by path, and the exports of ``composables/``, ``utils/``, ``shared/utils``
    and ``server/utils``. Left out, for precision: a component whose name is one word
    (``Button``, ``Logo``: the same token means too many other things), a name under four
    letters, and any name two files declare.
    """
    seen: Counter[str] = Counter()
    names: dict[str, str] = {}

    def add(name: str, path: str) -> None:
        if len(name) >= 4:  # `db`, `api`, `cn`: too short to tell from any other token
            seen[name] += 1
            names[name] = path

    roots = config_roots(files.files, _CONFIG)
    folders = [folder for folder, _ in roots]
    for root, config in roots:
        mine = own_files(root, folders, files)
        src = source_dir(root, files.text(config) or "", mine)
        base = join(src, "components")
        for path in _below(base, mine, COMPONENT):
            name = component_name(path[len(base) + 1 :])
            if name and len(_WORDS.findall(name)) > 1:
                add(name, path)
                add(f"Lazy{name}", path)
        scanned = [join(src, "composables"), join(src, "utils"), join(root, "shared/utils"),
                   join(root, "server/utils")]  # fmt: skip
        for folder in dict.fromkeys(scanned):
            for path in _children(folder, mine, CODE):
                for name in _exports(path, files):
                    add(name, path)
    return {name: path for name, path in names.items() if seen[name] == 1}


# -- references ------------------------------------------------------------------------------


def _apps(index: RefIndex) -> dict[str, str]:
    """Nuxt root to its source folder."""
    if "nuxt-apps" not in index.cache:
        roots = config_roots(sorted(index.all), _CONFIG)
        folders = [folder for folder, _ in roots]
        index.cache["nuxt-apps"] = {
            root: source_dir(root, index.files.text(config) or "",
                             own_files(root, folders, index.files))
            for root, config in roots
        }  # fmt: skip
    return index.cache["nuxt-apps"]


@resolver("nuxt-alias")
def nuxt_alias(index: RefIndex, origin: str, target: str) -> str | None:
    """``~/x`` and ``@/x`` from the source folder, ``~~/x`` and ``@@/x`` from the root, ``#shared/x``."""
    apps = _apps(index)
    root = nearest(origin, apps)
    if root is None or resolve_alias(index, origin, target):
        return None  # not a Nuxt file, or a tsconfig in the source already says where it is
    head, _, rest = target.partition("/")
    base = {"~": apps[root], "@": apps[root], "#shared": join(root, "shared")}.get(head, root)
    hit = resolve_relative(index, "", join(base, rest))
    return hit if isinstance(hit, str) else None


def _named(index: RefIndex, origin: str, folder: str, names: list[str]) -> list[str]:
    """Files in the app's ``folder`` whose kebab-case name is one of ``names``."""
    apps = _apps(index)
    root = nearest(origin, apps)
    if root is None:
        return []
    base = join(apps[root], folder) + "/"
    out = []
    for path in sorted(index.all):
        if not path.startswith(base):
            continue
        parts = path[len(base) :].split("/")
        name = parts[0] if len(parts) == 2 and parts[1].split(".")[0] == "index" else parts[-1]
        if len(parts) <= 2 and "-".join(_split(name.split(".")[0])) in names:
            out.append(path)
    return out


@resolver("nuxt-middleware")
def nuxt_middleware(index: RefIndex, origin: str, target: str) -> list[str]:
    names = ["-".join(_split(n)) for n in _QUOTED.findall(target)]
    return _named(index, origin, "middleware", names)


@resolver("nuxt-layout")
def nuxt_layout(index: RefIndex, origin: str, target: str) -> list[str]:
    return _named(index, origin, "layouts", ["-".join(_split(target))])
