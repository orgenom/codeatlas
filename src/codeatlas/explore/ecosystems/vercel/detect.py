"""Vercel: what ``vercel.json`` says, and the functions the ``api/`` folder holds.

On Vercel a file under ``api/`` is a function and its path is its route. The config adds
what no file shows: crons (the platform requests a path on a schedule), rewrites and
per-function settings. Framework projects (Next.js, SvelteKit, Astro) get their routes
from their own pack; this one does not repeat them.
"""

from __future__ import annotations

import json
import re

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, SourceFiles, Unit
from .. import resolver
from ..shared.contract_files import folder_of, is_url, join_path
from ..shared.serverless_functions import Node, data_tree, strip_jsonc

#: Runtimes Vercel builds from `api/` without configuration.
_EXT = (".ts", ".js", ".mjs", ".mts", ".tsx", ".jsx", ".py", ".go", ".rb")
_NOT_A_FUNCTION = re.compile(r"(?:^|/)[_.]|\.d\.ts$|\.(?:test|spec)\.\w+$")
_MIDDLEWARE = ("middleware.ts", "middleware.js", "middleware.mjs")


def _config(files: SourceFiles, path: str) -> Node | None:
    text = files.text(path) or ""
    try:
        return data_tree(json.loads(strip_jsonc(text)), text)
    except ValueError:
        return None


def is_next(known: set[str] | frozenset[str], folder: str) -> bool:
    """A Next.js app in this folder: its routes belong to the `nextjs` pack."""
    prefix = "" if folder == "." else folder + "/"
    return any(p.startswith(prefix + "next.config.") for p in known)


def api_route(relative: str) -> str | None:
    """`api/users/[id].ts` is `/api/users/[id]`; `index` stands for its folder. None if not a function."""
    if not relative.lower().endswith(_EXT) or _NOT_A_FUNCTION.search(relative):
        return None
    stem = relative.rsplit(".", 1)[0]
    if stem.endswith("/index"):
        stem = stem[: -len("/index")]
    return "/" + stem


def _api(found: Findings, files: SourceFiles, folder: str) -> int:
    prefix = "" if folder == "." else folder + "/"
    functions = []
    for path in files.files:
        if not path.startswith(prefix + "api/"):
            continue
        route = api_route(path[len(prefix) :])
        if route:
            functions.append(path)
            found.literals.append(Literal("route", route, path, 1))
    if functions:
        name = (
            f"{len(functions)} functions under {prefix}api" if len(functions) > 1 else functions[0]
        )
        found.entry_points.append(
            EntryPoint("api-routes", name, functions[0], 1,
                       "A request to /api/<file path>: each file is one function.",
                       len(functions), "request", "vercel functions")
        )  # fmt: skip
    for name in _MIDDLEWARE:
        if prefix + name in files.files:
            found.entry_points.append(
                EntryPoint("http-middleware", prefix + name, prefix + name, 1,
                           "Runs at the edge before every matching request.", 1, "request", "vercel")
            )  # fmt: skip
    return len(functions)


def _crons(found: Findings, path: str, tree: Node) -> list[str]:
    out: list[str] = []
    crons = tree.get("crons")
    for cron in crons.seq if crons else []:
        target, schedule = cron.text("path"), cron.text("schedule")
        if not target or not schedule:
            continue
        out.append(f"{schedule} {target}")
        found.entry_points.append(
            EntryPoint("schedule", target, path, cron.line,
                       f"Cron (UTC) {schedule}: the platform sends a GET to {target}.", 1, "timer", "vercel cron")
        )  # fmt: skip
    return out


def _rewrites(found: Findings, path: str, tree: Node) -> tuple[int, list[str]]:
    """Rewrite sources are routes this project answers; a destination on another host is a proxy."""
    count, proxies = 0, []
    for section, source_key, target_key in (
        ("rewrites", "source", "destination"),
        ("routes", "src", "dest"),
    ):
        node = tree.get(section)
        for rule in node.seq if node else []:
            source, target = rule.text(source_key), rule.text(target_key)
            if not source:
                continue
            count += 1
            found.literals.append(Literal("route", source, path, rule.line))
            if is_url(target):
                proxies.append(target)
    return count, proxies


def _project(found: Findings, files: SourceFiles, path: str, known: set[str]) -> None:
    folder = folder_of(path)
    tree = _config(files, path) or Node()
    functions = 0 if is_next(known, folder) else _api(found, files, folder)
    rewrites, proxies = _rewrites(found, path, tree)
    settings, redirects, regions = tree.get("functions"), tree.get("redirects"), tree.get("regions")
    detail = {
        "framework": tree.text("framework"),
        "api_functions": functions,
        "crons": _crons(found, path, tree),
        "rewrites": rewrites,
        "proxies_to": sorted(set(proxies)),
        "redirects": len(redirects.seq) if redirects else 0,
        "function_settings": sorted(settings.map) if settings else [],
        "regions": regions.strings() if regions else [],
        "output": tree.text("outputDirectory"),
    }
    name = tree.text("name") or (folder.rsplit("/", 1)[-1] if folder != "." else files.root.name)
    found.units.append(
        Unit(
            "vercel-project", name, folder, path, ["vercel"], {k: v for k, v in detail.items() if v}
        )
    )


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    known = set(files.files) | set(files.all_files)
    for path in files.named("vercel.json"):
        _project(found, files, path, known)
    return found


def _candidates(route: str) -> list[str]:
    """Where a function answering ``route`` can live: Vercel `api/`, then both Next.js routers."""
    stem = route.strip("/")
    out = [f"{stem}{ext}" for ext in _EXT] + [f"{stem}/index{ext}" for ext in _EXT]
    for root in ("", "src/"):
        out += [f"{root}pages/{stem}{ext}" for ext in _EXT[:6]]
        out += [f"{root}pages/{stem}/index{ext}" for ext in _EXT[:6]]
        out += [f"{root}app/{stem}/route{ext}" for ext in _EXT[:4]]
    return out


@resolver("vercel-route")
def vercel_route(index: RefIndex, origin: str, target: str) -> str | None:
    if not target.startswith("/api/") and target != "/api":
        return None
    folder = folder_of(origin)
    return next(
        (p for p in (join_path(folder, c) for c in _candidates(target)) if index.exists(p)), None
    )


@resolver("vercel-file")
def vercel_file(index: RefIndex, origin: str, target: str) -> str | None:
    path = join_path(folder_of(origin), target)
    return path if index.exists(path) else None
