"""Angular: what the workspace file, the decorators and the route tables say.

Read: ``angular.json`` projects (kind, entry files, targets, file replacements, locales),
``ng-package.json`` (a library's public entry), ``@NgModule`` literals (the module graph),
route ``path:`` values in files that hold a route table, dev proxies, base URLs in
``environment*.ts`` and schematics or builders collections named by a ``package.json``.
Not read: what is injected where. That is decided by constructor types and ``inject()``
at run time; the import of the injected class is the only trace, and ``refs`` has it.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from typing import Any

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, SourceFiles, Unit
from .. import resolver
from ..shared.js_paths import resolve_relative
from ..shared.jsonc import read_jsonc

KINDS = {"application": "angular-application", "library": "angular-library"}
_PAIRS = {"(": ")", "[": "]", "{": "}"}
_NG_MODULE = re.compile(r"^\s*@NgModule\(", re.MULTILINE)
_CLASS = re.compile(r"\bclass\s+(\w+)")
_KEY = re.compile(r"\b(declarations|imports|providers|exports|bootstrap)\s*:\s*\[")
_NAME = re.compile(r"[A-Za-z_$][\w$]*")
_PROVIDE = re.compile(r"\bprovide\s*:\s*([\w$.]+)")
_USE = re.compile(r"\buse(?:Class|Existing|Factory|Value)\s*:\s*([\w$]+)")
_LINE_COMMENT = re.compile(r"^\s*//.*$", re.MULTILINE)
_QUOTED = re.compile(r"""['"`]([^'"`]+)['"`]""")
_SELECTOR = re.compile(r"""\bselector\s*:\s*['"`]([^'"`]+)['"`]""")
_ELEMENT = re.compile(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)+")
_ANGULAR_EXECUTOR = re.compile(r'"executor"\s*:\s*"[^"]*angular')
#: A file that holds a route table. `path:` in any other file is some other object's key.
_ROUTE_FILE = re.compile(
    r"\bRoutes\b|\bRoute\[\]|\bRouterModule\.for(?:Root|Child)\(|\bprovideRouter\("
)
_ROUTE_PATH = re.compile(r"""(?:^|[{,])\s*path\s*:\s*['"`]([^'"`]+)['"`]""")
_ENVIRONMENT = re.compile(r"environment(?:\.[\w-]+)?\.ts", re.IGNORECASE)
_BASE_URL = re.compile(
    r"""^\s*(\w*(?:api|url|base|endpoint|host)\w*)\s*:\s*['"`]((?:https?|wss?)://[^'"`$]+|/[\w./-]*)['"`]""",
    re.IGNORECASE,
)
_PROXY_FILES = ("proxy.conf.json", "proxy.config.json")


def _base(path: str) -> str:
    return path.rsplit("/", 1)[-1].lower()


def _folder(path: str) -> str:
    return path.rpartition("/")[0]


def _join(*parts: str) -> str:
    """Path parts as one path from the source root, with ``./`` and empty parts dropped."""
    out: list[str] = []
    for part in parts:
        out += [p for p in part.replace("\\", "/").split("/") if p not in ("", ".")]
    return "/".join(out)


def _dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _line_of(lines: list[str], needle: str) -> int | None:
    return next((i for i, text in enumerate(lines, 1) if needle in text), None)


# --- angular.json -------------------------------------------------------------------


def _targets(project: dict[str, Any]) -> dict[str, Any]:
    """``architect`` is the name the CLI writes, ``targets`` the newer alias."""
    return _dict(project.get("architect")) or _dict(project.get("targets"))


def _replacements(build: dict[str, Any], root: str) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    for name, config in _dict(build.get("configurations")).items():
        rows = _dict(config).get("fileReplacements")
        for row in rows if isinstance(rows, list) else []:
            if isinstance(row, dict) and isinstance(row.get("replace"), str):
                out.append(
                    {
                        "configuration": str(name),
                        "replace": _join(root, row["replace"]),
                        "with": _join(root, str(row.get("with", ""))),
                    }
                )
    return out


def _entries_of(targets: dict[str, Any], root: str) -> dict[str, str]:
    """The entry files a project's targets name: browser, server bundle, SSR server."""
    build = _dict(_dict(targets.get("build")).get("options"))
    out: dict[str, str] = {}
    entry = build.get("browser") or build.get("main")
    if isinstance(entry, str):
        out["entry"] = _join(root, entry)
    # The `application` builder (v17+) keeps the server in `build`; older projects have a
    # separate `server` target whose `main` is the server bundle.
    server = build.get("server") or _dict(_dict(targets.get("server")).get("options")).get("main")
    if isinstance(server, str):
        out["server_entry"] = _join(root, server)
    ssr = _dict(build.get("ssr")).get("entry")
    if isinstance(ssr, str):
        out["ssr_entry"] = _join(root, ssr)
    if isinstance(build.get("index"), str):
        out["index"] = _join(root, build["index"])
    return out


def _locales(project: dict[str, Any]) -> list[str]:
    i18n = _dict(project.get("i18n"))
    source = i18n.get("sourceLocale")
    code = source.get("code") if isinstance(source, dict) else source
    return [*([code] if isinstance(code, str) else []), *_dict(i18n.get("locales"))]


def _public_api(files: SourceFiles, folder: str) -> str | None:
    """The file ``ng-package.json`` in ``folder`` names as the library's entry, if it exists."""
    data = read_jsonc(files.text(_join(folder, "ng-package.json")))
    if data is None:
        return None
    written = _dict(data.get("lib")).get("entryFile")
    path = _join(folder, written if isinstance(written, str) else "src/public-api.ts")
    return path if path in files.files else None


def _project_unit(files: SourceFiles, manifest: str, name: str, project: dict[str, Any]) -> Unit:
    root = _folder(manifest)
    folder = _join(root, str(project.get("root") or ""))
    targets = _targets(project)
    build = _dict(targets.get("build"))
    detail: dict[str, Any] = {}
    if isinstance(project.get("sourceRoot"), str):
        detail["source_root"] = _join(root, project["sourceRoot"])
    if isinstance(project.get("prefix"), str):
        detail["prefix"] = project["prefix"]
    if targets:
        detail["targets"] = list(targets)
    if isinstance(build.get("builder"), str):
        detail["builder"] = build["builder"]
    detail.update(_entries_of(targets, root))
    if "entry" not in detail and project.get("projectType") != "library":
        default = _join(detail.get("source_root", _join(folder, "src")), "main.ts")
        if default in files.files:
            detail["entry"] = default
    replaced = _replacements(build, root)
    if replaced:
        detail["file_replacements"] = replaced
    if _locales(project):
        detail["locales"] = _locales(project)
    public = _public_api(files, folder)
    if public:
        detail["public_api"] = public
    tech = ["typescript", "angular"]
    if "server_entry" in detail or "ssr_entry" in detail:
        tech.append("ssr")
    kind = KINDS.get(str(project.get("projectType")), "angular-project")
    return Unit(kind, name, folder or ".", manifest, tech, detail)


def _workspace_units(files: SourceFiles) -> Iterator[Unit]:
    for manifest in files.named("angular.json"):
        data = read_jsonc(files.text(manifest)) or {}
        for name, project in _dict(data.get("projects")).items():
            if isinstance(project, dict):  # a string here is a path to a project.json (Nx)
                yield _project_unit(files, manifest, str(name), project)


def _package_units(files: SourceFiles, taken: set[str]) -> Iterator[Unit]:
    """Libraries known only by ``ng-package.json``: no angular.json project, no Nx project.

    A second ``ng-package.json`` under a library is a secondary entry point of the same
    package (``@acme/ui/testing``), not a unit.
    """
    folders = sorted(_folder(p) for p in files.named("ng-package.json"))
    for folder in folders:
        inside = any(folder.startswith(f"{other}/") for other in [*folders, *taken] if other)
        if folder in taken or inside or _join(folder, "project.json") in files.files:
            continue
        package = read_jsonc(files.text(_join(folder, "package.json"))) or {}
        name = package.get("name")
        fallback = folder.rsplit("/", 1)[-1] or files.root.name
        public = _public_api(files, folder)
        yield Unit(
            "angular-library",
            name if isinstance(name, str) else fallback,
            folder or ".",
            _join(folder, "ng-package.json"),
            ["typescript", "angular"],
            {"public_api": public} if public else {},
        )


# --- @NgModule ----------------------------------------------------------------------


def _closing(text: str, start: int) -> int:
    """The index of the bracket that closes the one at ``start``, or the end of the text."""
    stack: list[str] = []
    quote = ""
    for i in range(start, len(text)):
        c = text[i]
        if quote:
            quote = "" if c == quote and text[i - 1] != "\\" else quote
        elif c in "'\"`":
            quote = c
        elif c in _PAIRS:
            stack.append(_PAIRS[c])
        elif stack and c == stack[-1]:
            stack.pop()
            if not stack:
                return i
    return len(text) - 1


def _items(body: str) -> Iterator[str]:
    """The top-level, comma-separated items of a list literal's inside."""
    depth = 0
    start = 0
    for i, c in enumerate(body):
        if c in _PAIRS:
            depth += 1
        elif c in ")]}":
            depth -= 1
        elif c == "," and depth == 0:
            yield body[start:i].strip()
            start = i + 1
    yield body[start:].strip()


def _named(item: str) -> str | None:
    """What one list item names: ``Users``, ``Router`` of ``Router.forRoot()``, ``TOKEN: Class``."""
    if not item or item.startswith("..."):
        return None
    if item.startswith("{"):
        provide, use = _PROVIDE.search(item), _USE.search(item)
        if not provide:
            return None
        return f"{provide.group(1)}: {use.group(1)}" if use else provide.group(1)
    match = _NAME.match(item)
    return match.group(0) if match else None


def read_modules(text: str) -> Iterator[tuple[str, int, dict[str, list[str]]]]:
    """``(class name, line, {declarations, imports, providers, exports, bootstrap})`` per NgModule."""
    for match in _NG_MODULE.finditer(text):
        open_at = match.end() - 1
        close_at = _closing(text, open_at)
        declared = _CLASS.search(text, close_at)
        if not declared:
            continue
        literal = _LINE_COMMENT.sub("", text[open_at : close_at + 1])
        parts: dict[str, list[str]] = {}
        for key in _KEY.finditer(literal):
            inside = literal[key.end() : _closing(literal, key.end() - 1)]
            parts[key.group(1)] = [name for item in _items(inside) if (name := _named(item))]
        yield declared.group(1), text.count("\n", 0, match.start()) + 1, parts


def _modules(files: SourceFiles, found: Findings) -> None:
    for path in files.with_suffix(".ts"):
        text = files.text(path) or ""
        if "@NgModule(" not in text or path.endswith(".spec.ts"):
            continue
        for name, line, parts in read_modules(text):
            imports = parts.pop("imports", [])
            detail = {key: names for key, names in parts.items() if names}
            folder = _folder(path) or "."
            found.units.append(Unit("angular-module", name, folder, path, ["angular"], detail))
            for imported in imports:
                found.dependencies.append(Dependency(name, imported, "ng-import", path, line))


# --- literals -----------------------------------------------------------------------


def _routes(files: SourceFiles) -> Iterator[Literal]:
    """Route paths as the router table writes them: no leading slash, ``:id``, ``**``."""
    for path in files.with_suffix(".ts"):
        if path.endswith(".spec.ts") or not _ROUTE_FILE.search(files.text(path) or ""):
            continue
        for number, line in enumerate(files.lines(path), start=1):
            for match in _ROUTE_PATH.finditer(line):
                yield Literal("route", match.group(1), path, number)


def _environments(files: SourceFiles) -> Iterator[Literal]:
    """The backend an ``environment*.ts`` names: a full URL, or a root-relative prefix."""
    for path in files.with_suffix(".ts"):
        if not _ENVIRONMENT.fullmatch(_base(path)):
            continue
        for number, line in enumerate(files.lines(path), start=1):
            match = _BASE_URL.search(line)
            if match:
                value = match.group(2)
                kind = "route-prefix" if value.startswith("/") else "angular-api-base"
                yield Literal(kind, value, path, number)


def _proxy_files(files: SourceFiles) -> list[str]:
    named = set(files.named(*_PROXY_FILES))
    for manifest in files.named("angular.json"):
        for match in re.finditer(
            r'"proxyConfig"\s*:\s*"([^"]+\.json)"', files.text(manifest) or ""
        ):
            path = _join(_folder(manifest), match.group(1))
            if path in files.files:
                named.add(path)
    return sorted(named)


def _proxies(files: SourceFiles) -> Iterator[Literal]:
    """`ng serve` forwards these prefixes to a backend. The kinds are the vite pack's."""
    for path in _proxy_files(files):
        lines = files.lines(path)
        for prefix, rule in (read_jsonc(files.text(path)) or {}).items():
            if not prefix.startswith("/"):
                continue
            line = _line_of(lines, f'"{prefix}"')
            yield Literal(
                "route-prefix",
                prefix.rstrip("*").rstrip("/") or "/",
                path,
                line,
                "consumer",
                {"via": "dev-proxy"},
            )
            target = _dict(rule).get("target")
            if isinstance(target, str):
                yield Literal(
                    "http-call",
                    target,
                    path,
                    _line_of(lines, f'"{target}"'),
                    "consumer",
                    {"via": "dev-proxy"},
                )


# --- schematics and builders --------------------------------------------------------


def collections(files: SourceFiles) -> dict[str, str]:
    """Collection file to what it holds, as the ``package.json`` beside it says.

    ``schematics`` (``ng generate``, ``ng add``), ``ng-update.migrations`` (``ng update``)
    and ``builders`` (targets in angular.json).
    """
    out: dict[str, str] = {}
    for manifest in files.named("package.json"):
        data = read_jsonc(files.text(manifest)) or {}
        update = _dict(data.get("ng-update")).get("migrations")
        named = (("schematics", data.get("schematics")), ("schematics", update),
                 ("builders", data.get("builders")))  # fmt: skip
        for key, written in named:
            path = _join(_folder(manifest), written) if isinstance(written, str) else ""
            if path in files.files:
                out.setdefault(path, key)
    return out


def _collection_entries(files: SourceFiles) -> Iterator[EntryPoint]:
    for path, key in sorted(collections(files).items()):
        names = list(_dict((read_jsonc(files.text(path)) or {}).get(key)))
        if not names:
            continue
        shown = ", ".join(names[:8]) + (", ..." if len(names) > 8 else "")
        if key == "schematics":
            yield EntryPoint(
                "angular-schematics", shown, path, 1,
                "Someone runs `ng generate`, `ng add` or `ng update` naming this package.",
                count=len(names), trigger_kind="person",
            )  # fmt: skip
        else:
            yield EntryPoint(
                "angular-builders", shown, path, 1,
                "The Angular CLI runs a target whose `builder` names this package.",
                count=len(names), trigger_kind="pipeline",
            )  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings(units=list(_workspace_units(files)))
    taken = {unit.path for unit in found.units if unit.path != "."}
    found.units.extend(_package_units(files, taken))
    _modules(files, found)
    found.literals.extend(_routes(files))
    found.literals.extend(_environments(files))
    found.literals.extend(_proxies(files))
    found.entry_points.extend(_collection_entries(files))
    return found


# --- resolvers ----------------------------------------------------------------------


@resolver("angular-asset")
def resolve_asset(index: RefIndex, origin: str, target: str) -> list[str]:
    """``templateUrl`` / ``styleUrl`` (one path) or the inside of a ``styleUrls`` list."""
    written = _QUOTED.findall(target) or [target]
    folder = _folder(origin)
    paths = [index.join(folder, path) for path in written]
    return [path for path in paths if index.exists(path)]


def _selectors(index: RefIndex) -> dict[str, str]:
    """Element selector to the one file that declares it. Shared selectors are dropped."""
    if "angular-selectors" not in index.cache:
        owners: dict[str, set[str]] = {}
        for path in index.files.with_suffix(".ts"):
            text = index.files.text(path) or ""
            if "@Component(" not in text and "@Directive(" not in text:
                continue
            for match in _SELECTOR.finditer(text):
                for part in match.group(1).split(","):
                    if _ELEMENT.fullmatch(part.strip()):
                        owners.setdefault(part.strip(), set()).add(path)
        index.cache["angular-selectors"] = {
            name: next(iter(paths)) for name, paths in owners.items() if len(paths) == 1
        }
    return index.cache["angular-selectors"]


@resolver("angular-selector")
def resolve_selector(index: RefIndex, origin: str, target: str) -> str | None:
    return _selectors(index).get(target)


def _workspace_root(index: RefIndex, origin: str) -> str | None:
    """The folder paths in a workspace file are written from, or None if it is not one."""
    base = _base(origin)
    if base == "angular.json":
        return _folder(origin)
    if base != "project.json" or not _ANGULAR_EXECUTOR.search(index.files.text(origin) or ""):
        return None
    folder = _folder(origin)
    while folder and not index.exists(_join(folder, "nx.json")):
        folder = _folder(folder)
    return folder


@resolver("angular-workspace")
def resolve_workspace(index: RefIndex, origin: str, target: str) -> str | None:
    root = _workspace_root(index, origin)
    if root is None:
        return None
    path = _join(root, target)
    return path if index.exists(path) else None


@resolver("angular-package")
def resolve_package(index: RefIndex, origin: str, target: str) -> str | list[str] | None:
    """``entryFile`` of an ng-package.json, or a factory, implementation or schema of a collection."""
    if _base(origin) != "ng-package.json":
        if "angular-collections" not in index.cache:
            index.cache["angular-collections"] = set(collections(index.files))
        if origin not in index.cache["angular-collections"]:
            return None
    return resolve_relative(index, origin, target if target.startswith(".") else f"./{target}")
