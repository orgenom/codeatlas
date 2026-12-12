"""Cloudflare Workers: a wrangler config read as one worker, its ways in and its bindings.

A binding is a name the platform puts on ``env`` (``env.ORDERS_KV``): the config is the
only place that says what store stands behind that name. Named environments
(``[env.staging]``) repeat or override the top level; they are listed, not expanded.
"""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, Runtime, SourceFiles, Unit
from .. import resolver
from ..shared.contract_files import folder_of, join_path
from ..shared.serverless_functions import Node, known_paths, load_config

NAMES = ("wrangler.toml", "wrangler.json", "wrangler.jsonc")
_EXT = ("", ".ts", ".js", ".mjs", ".mts", ".tsx", ".jsx", ".py", ".rs")
#: Handlers of the default export, in either spelling: `async fetch(req, env)` or `fetch: handler`.
_HANDLER = re.compile(r"^\s*(?:async\s+)?(fetch|scheduled|queue|email|tail)\s*(?:\(|:|,\s*$)")
_DEFAULT = re.compile(r"^\s*export\s+default\s+(\w+)?")
#: Config section to ``(name key of a store, engine, role, key of its real name, literal kind)``.
#: The literal kinds carry the product's prefix: no shared kind covers a KV namespace or a bucket.
STORES: dict[str, tuple[str, str, str, str, str]] = {
    "kv_namespaces": ("binding", "cloudflare-kv", "key-value", "", ""),
    "d1_databases": ("binding", "d1", "database", "database_name", "d1-database"),
    "r2_buckets": ("binding", "r2", "object-store", "bucket_name", "r2-bucket"),
    "hyperdrive": ("binding", "hyperdrive", "database", "", ""),
    "vectorize": ("binding", "vectorize", "search", "index_name", "vectorize-index"),
    "analytics_engine_datasets": ("binding", "analytics-engine", "database", "dataset", ""),
}


def _resolve(known: set[str] | frozenset[str], folder: str, written: str) -> str | None:
    base = join_path(folder, written)
    return next((base + ext for ext in _EXT if base + ext in known), None)


def _routes(tree: Node) -> list[tuple[str, int]]:
    """`route = "x"`, `routes = ["x"]` and `routes = [{ pattern = "x" }]`."""
    out: list[tuple[str, int]] = []
    single = tree.get("route")
    if single and (single.value or single.text("pattern")):
        out.append((single.value or single.text("pattern"), single.line))
    many = tree.get("routes")
    for node in many.seq if many else []:
        pattern = node.value or node.text("pattern")
        if pattern:
            out.append((pattern, node.line))
    return out


def handlers_of(files: SourceFiles, path: str | None) -> list[str]:
    """Which platform events the entry module's default export answers, as far as a line shows.

    `export default app` (Hono, itty-router) hands the whole object over: that is `fetch`.
    """
    seen: list[str] = []
    for line in files.lines(path) if path else []:
        match = _HANDLER.match(line)
        if match and match.group(1) not in seen:
            seen.append(match.group(1))
        default = _DEFAULT.match(line)
        if (
            default
            and default.group(1) not in (None, "class", "function", "async")
            and "fetch" not in seen
        ):
            seen.append("fetch")
    return seen


def _bindings(found: Findings, path: str, tree: Node, worker: str) -> dict[str, list[str]]:
    """Runtime rows and literals for everything bound to the worker. Returns names by section."""
    bound: dict[str, list[str]] = {}

    def note(section: str, name: str, line: int) -> None:
        bound.setdefault(section, []).append(name)
        found.literals.append(Literal("cloudflare-binding", name, path, line))

    for section, (key, engine, role, real_key, literal) in STORES.items():
        node = tree.get(section)
        for entry in node.entries() if node else []:
            name, real = entry.text(key), entry.text(real_key) if real_key else ""
            if not name:
                continue
            note(section, name, entry.line)
            found.runtime.append(
                Runtime("datastore", real or name, path, entry.line,
                        {"engine": engine, "role": role, "binding": name})
            )  # fmt: skip
            if real and literal:
                found.literals.append(Literal(literal, real, path, entry.line))
    objects = tree.get("durable_objects", "bindings")
    for entry in objects.entries() if objects else []:
        name, cls = entry.text("name"), entry.text("class_name")
        if name:
            note("durable_objects", name, entry.line)
            detail = {"engine": "durable-object", "role": "state", "binding": name,
                      "script": entry.text("script_name")}  # fmt: skip
            found.runtime.append(
                Runtime(
                    "datastore",
                    cls or name,
                    path,
                    entry.line,
                    {k: v for k, v in detail.items() if v},
                )
            )
    producers = tree.get("queues", "producers")
    for entry in producers.entries() if producers else []:
        if entry.text("queue"):
            note("queue_producers", entry.text("binding") or entry.text("queue"), entry.line)
            found.literals.append(
                Literal("queue", entry.text("queue"), path, entry.line, "producer")
            )
    services = tree.get("services")
    for entry in services.entries() if services else []:
        if entry.text("service"):
            note("services", entry.text("binding") or entry.text("service"), entry.line)
            found.dependencies.append(
                Dependency(worker, entry.text("service"), "service-binding", path, entry.line)
            )
    variables = tree.get("vars")
    for name, node in (variables.map if variables else {}).items():
        found.literals.append(Literal("env", name, path, node.line))
    return bound


def _queues(found: Findings, path: str, tree: Node) -> list[tuple[str, int]]:
    """Queues this worker consumes, each proven to exist by being named here."""
    out: list[tuple[str, int]] = []
    seen: set[str] = set()
    for side in ("producers", "consumers"):
        node = tree.get("queues", side)
        for entry in node.entries() if node else []:
            queue = entry.text("queue")
            if not queue:
                continue
            if side == "consumers":
                out.append((queue, entry.line))
                found.literals.append(Literal("queue", queue, path, entry.line, "consumer"))
            if queue not in seen:
                seen.add(queue)
                found.runtime.append(
                    Runtime("datastore", queue, path, entry.line,
                            {"engine": "cloudflare-queues", "role": "queue"})
                )  # fmt: skip
    return out


def _entries(
    found: Findings, path: str, tree: Node, name: str, target: str, handlers: list[str],
    queues: list[tuple[str, int]],
) -> tuple[list[str], list[str]]:  # fmt: skip
    routes = _routes(tree)
    crons_node = tree.get("triggers", "crons")
    crons = crons_node.strings() if crons_node else []
    for route, line in routes:
        found.literals.append(Literal("route", route, path, line))
    main = tree.get("main")
    if routes or "fetch" in handlers:
        where = (
            "; ".join(r for r, _ in routes[:4])
            or "the workers.dev address or a route set elsewhere"
        )
        found.entry_points.append(
            EntryPoint("http-routes", name, path, routes[0][1] if routes else (main.line if main else 1),
                       f"Request to {where} -> {target} `fetch`.", max(len(routes), 1), "request", "cloudflare worker")
        )  # fmt: skip
    if crons and crons_node:
        found.entry_points.append(
            EntryPoint("schedule", name, path, crons_node.line,
                       f"Cron (UTC): {'; '.join(crons)} -> {target} `scheduled`.", len(crons), "timer", "cloudflare worker")
        )  # fmt: skip
    for queue, line in queues:
        found.entry_points.append(
            EntryPoint("queue-worker", f"{name}: {queue}", path, line,
                       f"Messages on queue {queue} -> {target} `queue`.", 1, "event", "cloudflare worker")
        )  # fmt: skip
    return [r for r, _ in routes], crons


def _worker(found: Findings, files: SourceFiles, path: str, known: set[str]) -> None:
    tree = load_config(files, path)
    if tree is None:
        return
    folder = folder_of(path)
    name = tree.text("name") or (folder.rsplit("/", 1)[-1] if folder != "." else files.root.name)
    main = _resolve(known, folder, tree.text("main")) if tree.text("main") else None
    handlers = handlers_of(files, main)
    queues = _queues(found, path, tree)
    routes, crons = _entries(
        found, path, tree, name, main or tree.text("main") or "the worker", handlers, queues
    )
    environments = tree.get("env")
    assets = (
        tree.text("assets", "directory")
        or tree.text("site", "bucket")
        or tree.text("pages_build_output_dir")
    )
    detail = {
        "main": main or tree.text("main"),
        "handlers": handlers,
        "routes": routes,
        "crons": crons,
        "environments": sorted(environments.map) if environments else [],
        "bindings": _bindings(found, path, tree, name),
        "static_assets": assets,
        "compatibility_date": tree.text("compatibility_date"),
    }
    found.units.append(
        Unit("cloudflare-worker", name, folder, path, ["cloudflare-workers"],
             {k: v for k, v in detail.items() if v})
    )  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    known = known_paths(files)
    for path in files.named(*NAMES):
        _worker(found, files, path, known)
    return found


@resolver("wrangler-main")
def wrangler_main(index: RefIndex, origin: str, target: str) -> str | None:
    return _resolve(frozenset(index.all), folder_of(origin), target)


@resolver("wrangler-class")
def wrangler_class(index: RefIndex, origin: str, target: str) -> str | None:
    """The one code file under the worker's folder that exports a class of this name."""
    folder = folder_of(origin)
    prefix = "" if folder == "." else folder + "/"
    declares = re.compile(
        rf"^\s*export\s+(?:default\s+)?class\s+{re.escape(target)}\b", re.MULTILINE
    )
    hits = [
        p for p in index.files.with_suffix(".ts", ".js", ".mjs", ".mts", ".tsx")
        if p.startswith(prefix) and declares.search(index.files.text(p) or "")
    ]  # fmt: skip
    return hits[0] if len(hits) == 1 else None
