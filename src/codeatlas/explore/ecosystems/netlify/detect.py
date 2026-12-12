"""Netlify: a site's config, and the functions its folders hold.

A function is a file (or a folder with an entry file) in the functions folder; its name
is its URL, ``/.netlify/functions/<name>``. Functions 2.0 may set their own path and
schedule in an exported ``config``. Edge functions run before the origin on the paths
``netlify.toml`` or their own ``config`` give them.
"""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, SourceFiles, Unit
from .. import resolver
from ..shared.contract_files import folder_of, is_url, join_path
from ..shared.serverless_functions import Node, load_config

_EXT = (".ts", ".js", ".mjs", ".mts", ".cjs", ".tsx", ".jsx", ".go", ".rs")
#: `export const config = { path: "/api/items" }` or `path: ["/a", "/b"]`, and a schedule.
_PATH = re.compile(r"""^\s*path\s*:\s*\[?\s*["'](/[^"']*)["']""")
_SCHEDULE = re.compile(r"""(?:^\s*schedule\s*:\s*|\bschedule\(\s*)["']([^"']+)["']""")
_CONFIG = re.compile(r"^\s*export\s+const\s+config\b")


def functions_in(files: list[str], folder: str) -> dict[str, str]:
    """Function name to its entry file: `name.ts`, `name/index.ts` or `name/name.ts`."""
    out: dict[str, str] = {}
    prefix = folder.rstrip("/") + "/"
    for path in sorted(files):
        if not path.startswith(prefix) or not path.lower().endswith(_EXT):
            continue
        parts = path[len(prefix) :].split("/")
        stem = parts[-1].rsplit(".", 1)[0]
        if len(parts) == 1 and not stem.startswith(("_", ".")):
            out.setdefault(stem, path)
        elif len(parts) == 2 and stem in ("index", parts[0], "main"):
            out.setdefault(parts[0], path)
    return out


def _folders(tree: Node, folder: str) -> tuple[str, str]:
    """The functions and edge functions folders: as configured, else Netlify's defaults."""
    functions = tree.text("functions", "directory") or tree.text("build", "functions")
    edge = tree.text("build", "edge_functions")
    return (join_path(folder, functions or "netlify/functions"),
            join_path(folder, edge or "netlify/edge-functions"))  # fmt: skip


def _own_config(files: SourceFiles, path: str) -> tuple[list[str], str | None]:
    """Paths and schedule a function file declares for itself. Only read when it exports `config`."""
    lines = files.lines(path)
    schedule = next((m.group(1) for line in lines if (m := _SCHEDULE.search(line))), None)
    if not any(_CONFIG.match(line) for line in lines):
        return [], schedule
    return [m.group(1) for line in lines if (m := _PATH.match(line))], schedule


def _functions(
    found: Findings, files: SourceFiles, config: str, tree: Node, folder: str
) -> dict[str, int]:
    functions = functions_in(files.files, folder)
    settings = tree.get("functions")
    scheduled = 0
    for name, path in functions.items():
        paths, schedule = _own_config(files, path)
        configured = settings.get(name) if settings else None
        if configured and configured.text("schedule"):
            schedule = configured.text("schedule")
        for route in paths or [f"/.netlify/functions/{name}"]:
            found.literals.append(Literal("route", route, path, 1))
        if schedule:
            scheduled += 1
            found.entry_points.append(
                EntryPoint("schedule", name, path, 1, f"Cron (UTC) {schedule}.", 1, "timer", "netlify scheduled function")
            )  # fmt: skip
    background = [n for n in functions if n.endswith("-background")]
    if functions:
        first = next(iter(functions.values()))
        label = f"{len(functions)} functions under {folder}" if len(functions) > 1 else first
        found.entry_points.append(
            EntryPoint("http-routes", label, first, 1,
                       "A request to /.netlify/functions/<name>, to a path the function's own `config` sets, or to a redirect that points at it.",
                       len(functions), "request", "netlify functions")
        )  # fmt: skip
    for name in background:
        found.entry_points.append(
            EntryPoint("event-function", name, functions[name], 1,
                       "Background function: the caller gets 202 at once and the work runs after.", 1, "event", "netlify")
        )  # fmt: skip
    return {"functions": len(functions), "scheduled": scheduled, "background": len(background)}


def _edge(found: Findings, files: SourceFiles, config: str, tree: Node, folder: str) -> int:
    functions = functions_in(files.files, folder)
    declared = tree.get("edge_functions")
    paths: dict[str, list[str]] = {}
    for rule in declared.entries() if declared else []:
        if rule.text("function") and (rule.text("path") or rule.text("pattern")):
            paths.setdefault(rule.text("function"), []).append(
                rule.text("path") or rule.text("pattern")
            )
            found.literals.append(
                Literal("route", rule.text("path") or rule.text("pattern"), config, rule.line)
            )
    for name, path in functions.items():
        own, _ = _own_config(files, path)
        for route in own:
            found.literals.append(Literal("route", route, path, 1))
        where = ", ".join(paths.get(name, []) + own) or "paths set elsewhere"
        found.entry_points.append(
            EntryPoint("http-middleware", name, path, 1,
                       f"Edge function: runs before the origin on {where}.", 1, "request", "netlify edge")
        )  # fmt: skip
    return len(functions)


def _redirects(
    found: Findings, files: SourceFiles, config: str, tree: Node, publish: str
) -> dict[str, object]:
    """`[[redirects]]` and the `_redirects` file. Status 200 is a rewrite; another host is a proxy."""
    rules: list[tuple[str, str, str, str, int]] = []
    section = tree.get("redirects")
    for rule in section.entries() if section else []:
        rules.append((rule.text("from"), rule.text("to"), rule.text("status"), config, rule.line))
    for path in (join_path(publish, "_redirects"), join_path(folder_of(config), "_redirects")):
        for number, line in enumerate(files.lines(path) if path in files.files else [], start=1):
            parts = line.split("#", 1)[0].split()
            if len(parts) >= 2 and parts[0].startswith("/"):
                rules.append(
                    (parts[0], parts[1], parts[2] if len(parts) > 2 else "301", path, number)
                )
    proxies = set()
    for source, target, status, path, line in rules:
        if source and (status.startswith("200") or "/.netlify/functions/" in target):
            found.literals.append(Literal("route", source, path, line))
        if is_url(target) and status.startswith("200"):
            proxies.add(target)
    return {"redirects": len(rules), "proxies_to": sorted(proxies)}


def _site(found: Findings, files: SourceFiles, path: str) -> None:
    tree = load_config(files, path) or Node()
    folder = folder_of(path)
    base = join_path(folder, tree.text("build", "base")) or "."
    functions_dir, edge_dir = _folders(tree, base)
    publish = (
        join_path(base, tree.text("build", "publish")) if tree.text("build", "publish") else base
    )
    contexts, plugins = tree.get("context"), tree.get("plugins")
    detail: dict[str, object] = {
        "command": tree.text("build", "command"),
        "publish": tree.text("build", "publish"),
        "contexts": sorted(contexts.map) if contexts else [],
        "plugins": [p.text("package") for p in plugins.entries()] if plugins else [],
        **_functions(found, files, path, tree, functions_dir),
        "edge_functions": _edge(found, files, path, tree, edge_dir),
        **_redirects(found, files, path, tree, publish),
    }
    name = folder.rsplit("/", 1)[-1] if folder != "." else files.root.name
    found.units.append(
        Unit(
            "netlify-site", name, folder, path, ["netlify"], {k: v for k, v in detail.items() if v}
        )
    )


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.named("netlify.toml"):
        _site(found, files, path)
    return found


def _lookup(index: RefIndex, origin: str, target: str, edge: bool) -> str | None:
    """A function by name, in the folders the nearest `netlify.toml` configures."""
    folder = folder_of(origin)
    while True:
        config = join_path(folder, "netlify.toml")
        if index.exists(config):
            tree = load_config(index.files, config) or Node()
            base = join_path(folder, tree.text("build", "base")) or "."
            return functions_in(sorted(index.all), _folders(tree, base)[1 if edge else 0]).get(
                target
            )
        if folder in ("", "."):
            return None
        folder = folder.rpartition("/")[0] or "."


@resolver("netlify-function")
def netlify_function(index: RefIndex, origin: str, target: str) -> str | None:
    return _lookup(index, origin, target, edge=False)


@resolver("netlify-edge-function")
def netlify_edge_function(index: RefIndex, origin: str, target: str) -> str | None:
    return _lookup(index, origin, target, edge=True)
