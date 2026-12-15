"""Placing runtime events on atlas entities.

A span says ``service.name=api, http.route=/games/{id}``; the atlas says
``api/routes/games``. The resolver joins them. It tries one method after
another, from the most precise to the least, and the first that matches wins:

    rule      a rule in the live file                         1.0
    explicit  the event names an entity (codeatlas.entity)    1.0
    frame     the deepest in-app stack frame's file           0.95
    code      code.file.path or code.function.name            0.9
    route     http.route or the request path, server side     0.85
    attribute an attribute hint                               0.8
    logger    logger name or module prefix                    0.75
    store     a client span that names a database or broker   0.7
    peer      a client span to a host an outside service has  0.7
    span      span name glob                                  0.6
    service   service.name only: lands on the deployable      0.4

Within a method the most specific match wins (the longest path, the longest
prefix), so an event lands on the deepest entity it can. Anything left is
unplaced and counted, never dropped silently. No model runs here: placement
happens thousands of times a second and must be repeatable and free.
"""

from __future__ import annotations

import fnmatch
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import Any

from ..paths import is_glob
from .config import Rule
from .events import Event, peer_of

CONFIDENCE = {
    "rule": 1.0,
    "explicit": 1.0,
    "frame": 0.95,
    "code": 0.9,
    "route": 0.85,
    "attribute": 0.8,
    "logger": 0.75,
    "store": 0.7,
    "peer": 0.7,
    "span": 0.6,
    "service": 0.4,
}

#: Attribute names for the same fact across semantic-convention versions, newest first.
FILE_KEYS = ("code.file.path", "code.filepath")
FUNCTION_KEYS = ("code.function.name", "code.function")
LINE_KEYS = ("code.line.number", "code.lineno")
ROUTE_KEYS = ("http.route",)
PATH_KEYS = ("url.path", "http.target")
METHOD_KEYS = ("http.request.method", "http.method")
LOGGER_KEYS = ("logger.name", "log.logger", "logger")
#: What a client span says it talks to: the system, then the thing inside it.
STORE_SYSTEM_KEYS = ("db.system.name", "db.system", "messaging.system")
STORE_PART_KEYS = (
    "messaging.destination.name",
    "db.collection.name",
    "db.sql.table",
    "db.namespace",
    "db.name",
)
#: Kinds a client span can land on.
STORE_KINDS = frozenset({"datastore", "table", "collection", "queue", "topic"})
#: Names a system goes by in an atlas, beyond the one OpenTelemetry gives it.
STORE_ALIASES = {
    "redis": ("redis", "valkey", "keydb", "dragonfly"),
    "postgresql": ("postgresql", "postgres", "pg", "timescale", "cockroach"),
    "mysql": ("mysql", "mariadb"),
    "mariadb": ("mariadb", "mysql"),
    "mssql": ("mssql", "sqlserver", "sql-server"),
    "microsoft.sql_server": ("mssql", "sqlserver", "sql-server"),
    "mongodb": ("mongodb", "mongo"),
    "kafka": ("kafka", "redpanda"),
    "rabbitmq": ("rabbitmq", "rabbit", "amqp"),
    "aws_sqs": ("sqs",),
    "aws.dynamodb": ("dynamodb", "dynamo"),
    "dynamodb": ("dynamodb", "dynamo"),
    "elasticsearch": ("elasticsearch", "elastic", "opensearch"),
    "opensearch": ("opensearch", "elasticsearch"),
    "other_sql": ("sqlite", "sql"),
    "sqlite": ("sqlite",),
}

#: Kinds that describe data or contracts. A stack frame in a file they cite belongs to the
#: code beside them.
NOT_RUNNING = frozenset(
    {
        "datastore",
        "table",
        "collection",
        "queue",
        "topic",
        "interface",
        "artifact",
        "actor",
        "external_service",
        "document",
    }
)
_PARAM = re.compile(r"\{[^}]*\}|<[^>]*>|:[A-Za-z_][\w]*|\[[^\]]*\]")
_SLUG = re.compile(r"[^a-z0-9]+")
#: Folders that hold other people's packages. A path through one is not the project's code,
#: however its tail reads: `.../site-packages/requests/internal/x.py` is not `internal/`.
VENDORED = frozenset({"site-packages", "dist-packages", "node_modules", ".cargo"})
#: A Go module at a version (`exporterhelper@v0.166.0`), as the module cache and -trimpath
#: builds both write it. The main module never carries a version in its paths.
_GO_MODULE_AT = re.compile(r"@v\d")


@dataclass(frozen=True)
class Placement:
    entity: str | None
    confidence: float
    method: str
    detail: str = ""
    #: Placed by a coarse method (service only): drawn soft, on a container.
    coarse: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "entity": self.entity,
            "confidence": self.confidence,
            "method": self.method,
            "detail": self.detail,
            "coarse": self.coarse,
        }


UNPLACED = Placement(None, 0.0, "unplaced")
IGNORED = Placement(None, 0.0, "ignored")


def first(event: Event, keys: tuple[str, ...]) -> Any:
    for key in keys:
        value = event.get(key)
        if value not in (None, ""):
            return value
    return None


def normalise_template(route: str) -> str:
    """``/games/:id``, ``/games/<int:id>`` and ``/games/{id}`` all become ``/games/{}``."""
    route = route.split("?")[0].strip()
    route = _PARAM.sub("{}", route)
    if len(route) > 1:
        route = route.rstrip("/")
    return route or "/"


def split_route(text: str) -> tuple[str | None, str]:
    """``GET /a/{b}`` gives ``("GET", "/a/{b}")``. A bare path gives ``(None, path)``."""
    head, _, rest = text.strip().partition(" ")
    if rest and head.isalpha() and head.upper() == head:
        return head, rest.strip()
    return None, text.strip()


def slug(text: str) -> str:
    return _SLUG.sub("-", text.lower()).strip("-")


def path_parts(path: str) -> list[str]:
    """A file path from anywhere (Windows, a container, a URL) as plain parts."""
    path = path.replace("\\", "/")
    if "://" in path:
        path = path.split("://", 1)[1].split("/", 1)[-1]
    return [p for p in path.split("/") if p and p != "."]


def vendored(parts: list[str]) -> bool:
    """Whether a runtime path runs through someone else's package."""
    return any(p in VENDORED or _GO_MODULE_AT.search(p) for p in parts)


def module_of(path: str) -> str | None:
    """``src/pkg/mod.py`` gives ``pkg.mod``; a folder gives its dotted path. Python only."""
    parts = path_parts(path)
    if not parts:
        return None
    last = parts[-1]
    if last.endswith(".py"):
        parts[-1] = last[:-3]
        if parts[-1] == "__init__":
            parts.pop()
    elif "." in last or any(ch in last for ch in "*?"):
        return None
    while parts and parts[0] in ("src", "lib", "python"):
        parts.pop(0)
    if not parts or not all(p.isidentifier() for p in parts):
        return None
    return ".".join(parts)


class _Globs:
    """Name patterns to entities. A plain name also matches as a dotted or `::` prefix."""

    def __init__(self) -> None:
        self.exact: dict[str, list[str]] = {}
        self.prefixes: list[tuple[str, str]] = []
        self.patterns: list[tuple[re.Pattern[str], int, str]] = []

    def add(self, pattern: str, entity: str) -> None:
        if any(ch in pattern for ch in "*?["):
            literal = len(re.split(r"[*?\[]", pattern, maxsplit=1)[0])
            self.patterns.append((re.compile(fnmatch.translate(pattern)), literal, entity))
        else:
            self.exact.setdefault(pattern, []).append(entity)
            self.prefixes.append((pattern, entity))

    def find(self, name: str) -> tuple[str, str] | None:
        """``(entity, the pattern that matched)`` for the most specific match."""
        if name in self.exact:
            return self.exact[name][-1], name
        best: tuple[int, str, str] | None = None
        for prefix, entity in self.prefixes:
            if name.startswith(prefix) and name[len(prefix) : len(prefix) + 1] in (".", ":", "/"):
                if best is None or len(prefix) > best[0]:
                    best = (len(prefix), entity, prefix)
        for regex, literal, entity in self.patterns:
            if regex.match(name) and (best is None or literal > best[0]):
                best = (literal, entity, regex.pattern)
        return (best[1], best[2]) if best else None


@dataclass
class _PathEntry:
    entity: str
    parts: tuple[str, ...]
    is_file: bool
    glob: re.Pattern[str] | None
    lines: tuple[int, int] | None
    depth: int
    tail: str


class Resolver:
    """Built once from the atlas (and its rules); then ``place`` is cheap and cached."""

    def __init__(self, atlas: dict[str, Any], rules: list[Rule] | None = None) -> None:
        self.rules = rules or []
        self.entities: dict[str, dict[str, Any]] = {}
        self.parent: dict[str, str | None] = {}
        self._paths: dict[str, list[_PathEntry]] = {}
        self._dirs: list[_PathEntry] = []
        self._modules = _Globs()
        self._loggers = _Globs()
        self._functions = _Globs()
        self._spans = _Globs()
        self._services: dict[str, str] = {}
        self._implicit_services: dict[str, str] = {}
        self._routes: list[tuple[str | None, str, re.Pattern[str], str]] = []
        self._attributes: list[tuple[str, re.Pattern[str], str]] = []
        #: Hosts outside services answer on (``runtime.hosts``), and their names, for client
        #: calls that leave the system.
        self._hosts: list[tuple[re.Pattern[str], str]] = []
        self._outside: dict[str, str] = {}
        #: Stores and their parts, by the words in their id, name and technology.
        self._stores: list[tuple[str, frozenset[str]]] = []
        #: What each entity is linked to, for telling two stores of one system apart.
        self._linked: dict[str, set[str]] = {}
        self._cache: dict[tuple[Any, ...], Placement] = {}
        self.unplaced: Counter[tuple[str, str]] = Counter()
        self.placed: Counter[str] = Counter()
        self._index(atlas, prefix="")
        self._index_links(atlas, prefix="")

    # -- building ---------------------------------------------------------------------

    def add_child(self, atlas: dict[str, Any], under: str) -> None:
        """Index a child atlas, whose ids the viewer writes as ``under::id``."""
        self._index(atlas, prefix=f"{under}::", under=under)
        self._index_links(atlas, prefix=f"{under}::")
        self._cache.clear()

    def _index(self, atlas: dict[str, Any], prefix: str, under: str | None = None) -> None:
        for raw in atlas.get("entities", []):
            ident = prefix + raw["id"]
            self.entities[ident] = raw
            self.parent[ident] = prefix + raw["parent"] if raw.get("parent") else under
        for raw in atlas.get("entities", []):
            ident = prefix + raw["id"]
            depth = self.depth(ident)
            for ref in raw.get("source") or []:
                path = str(ref.get("path", ""))
                if not path or path == ".":
                    continue
                parts = tuple(path_parts(path))
                if not parts:
                    continue
                globbed = is_glob(path)
                is_file = "." in parts[-1] and not globbed
                lines = tuple(ref["lines"]) if ref.get("lines") else None
                entry = _PathEntry(
                    ident,
                    parts,
                    is_file or globbed,
                    re.compile(fnmatch.translate(parts[-1])) if globbed else None,
                    lines,  # type: ignore[arg-type]
                    depth,
                    ident.rsplit("/", 1)[-1].rsplit(":", 1)[-1],
                )
                if is_file:
                    self._paths.setdefault(parts[-1], []).append(entry)
                elif globbed:
                    self._dirs.append(entry)
                else:
                    self._dirs.append(entry)
                module = module_of(path)
                if module and not lines:
                    self._modules.add(module, ident)
            runtime = raw.get("runtime") or {}
            if runtime.get("service"):
                self._services[str(runtime["service"])] = ident
            for route in runtime.get("routes") or []:
                method, template = split_route(str(route))
                norm = normalise_template(template)
                regex = re.compile("^" + re.escape(norm).replace(r"\{\}", "[^/]+") + "/?$")
                self._routes.append((method.upper() if method else None, norm, regex, ident))
            for logger in runtime.get("loggers") or []:
                self._loggers.add(str(logger), ident)
            for function in runtime.get("functions") or []:
                self._functions.add(str(function), ident)
            for span in runtime.get("spans") or []:
                self._spans.add(str(span), ident)
            for key, pattern in (runtime.get("attributes") or {}).items():
                self._attributes.append(
                    (str(key), re.compile(fnmatch.translate(str(pattern))), ident)
                )
            for host in runtime.get("hosts") or []:
                self._hosts.append((re.compile(fnmatch.translate(str(host).lower())), ident))
            if raw.get("kind") == "external_service":
                for name in (raw["id"].rsplit("/", 1)[-1], raw.get("name", "")):
                    if name:
                        self._outside.setdefault(slug(str(name)), ident)
            if raw.get("kind") in STORE_KINDS:
                words = [ident.rsplit("/", 1)[-1], str(raw.get("name", ""))]
                words += [str(t) for t in raw.get("tech") or []]
                tokens = {t for w in words for t in slug(w).split("-") if t}
                tokens |= {slug(w) for w in words if w}
                self._stores.append((ident, frozenset(tokens)))
            if raw.get("kind") in (
                "repository",
                "system",
                "service",
                "deployable",
                "external_service",
                "package",
            ):
                for name in (raw["id"].rsplit("/", 1)[-1], raw.get("name", "")):
                    if name:
                        self._implicit_services.setdefault(slug(name), ident)

    def _index_links(self, atlas: dict[str, Any], prefix: str) -> None:
        for rel in atlas.get("relationships", []):
            if rel.get("from") and rel.get("to"):
                self._linked.setdefault(prefix + rel["from"], set()).add(prefix + rel["to"])

    def by_store(self, event: Event) -> tuple[str, str] | None:
        """The datastore, table, queue or topic a client span says it talks to.

        ``db.system.name=redis`` picks the stores whose name, id or technology says
        redis (or a name it goes by, such as valkey). A destination, table or database
        name then picks the part inside. Two stores of one system that the span does
        not tell apart are narrowed to the one its service is linked to; if that still
        leaves two, nothing is picked.
        """
        system = first(event, STORE_SYSTEM_KEYS)
        if system is None:
            return None
        names = STORE_ALIASES.get(str(system).lower(), (slug(str(system)),))
        stores = [i for i, tokens in self._stores if any(n in tokens for n in names)]
        if not stores:
            return None
        why = f"{system}"
        if len(stores) > 1:
            roots = [i for i in stores if not any(a in stores for a in self.ancestors(i))]
            service = self._services.get(event.service or "")
            if len(roots) > 1 and service:
                users = {service, *(e for e in self.entities if service in self.ancestors(e))}
                reached = {t for u in users for t in self._linked.get(u, ())}
                reached |= {a for t in list(reached) for a in self.ancestors(t)}
                roots = [i for i in roots if i in reached] or roots
            if len(roots) != 1:
                return None
            stores = roots
        store = stores[0]
        for key in STORE_PART_KEYS:
            part = event.get(key)
            if part is None:
                continue
            leaf = slug(str(part).rsplit(".", 1)[-1])
            for ident, tokens in self._stores:
                if store in self.ancestors(ident) and (leaf in tokens or slug(str(part)) in tokens):
                    return ident, f"{why} {part}"
        return store, why

    def by_peer(self, event: Event) -> tuple[str, str] | None:
        """The outside service a client call went to: by the hosts it answers on, else by name.

        ``server.address=api.stripe.com`` lands on the service whose ``runtime.hosts`` holds
        ``*.stripe.com``. ``peer.service=stripe`` lands on the outside service called stripe.
        """
        peer = peer_of(event)
        if not peer:
            return None
        host = peer.lower()
        for regex, ident in self._hosts:
            if regex.match(host):
                return ident, peer
        named = event.get("peer.service")
        if named:
            ident = self._outside.get(slug(str(named)))
            if ident:
                return ident, f"peer.service={named}"
        return None

    def depth(self, ident: str) -> int:
        depth = 0
        at = self.parent.get(ident)
        while at:
            depth += 1
            at = self.parent.get(at)
        return depth

    def known(self, ident: str) -> bool:
        return ident in self.entities

    def ancestors(self, ident: str) -> list[str]:
        out = []
        at = self.parent.get(ident)
        while at:
            out.append(at)
            at = self.parent.get(at)
        return out

    # -- matching single facts --------------------------------------------------------

    def by_path(
        self, path: str, function: str | None = None, line: int | None = None
    ) -> str | None:
        """The entity whose source covers a runtime file path most specifically."""
        parts = path_parts(path)
        if not parts or vendored(parts):
            return None
        best: list[_PathEntry] = []
        best_len = 0
        for entry in self._paths.get(parts[-1], []):
            n = len(entry.parts)
            if n <= len(parts) and tuple(parts[-n:]) == entry.parts and n >= best_len:
                if n > best_len:
                    best, best_len = [], n
                best.append(entry)
        if not best:
            folder = parts[:-1]
            for entry in self._dirs:
                n = len(entry.parts)
                if entry.glob is not None:
                    if (
                        n <= len(parts)
                        and tuple(parts[-n:-1]) == entry.parts[:-1]
                        and entry.glob.match(parts[-1])
                    ):
                        score = n
                    else:
                        continue
                else:
                    score = 0
                    for i in range(len(folder) - n + 1):
                        if tuple(folder[i : i + n]) == entry.parts:
                            score = n
                    if not score:
                        continue
                if score > best_len or (score == best_len and best and entry.depth > best[0].depth):
                    best, best_len = [entry], score
                elif score == best_len:
                    best.append(entry)
        if not best:
            return None
        # Code runs in modules and symbols, not in the tables and contracts that cite the same
        # lines.
        running = [e for e in best if self.entities[e.entity].get("kind") not in NOT_RUNNING]
        best = running or best
        if len(best) == 1:
            return best[0].entity
        if line is not None:
            holding = [e for e in best if e.lines and e.lines[0] <= line <= e.lines[1]]
            if holding:
                return min(holding, key=lambda e: e.lines[1] - e.lines[0]).entity  # type: ignore[index]
        if function:
            last = re.split(r"[.:/]", function)[-1].lower()
            named = [
                e
                for e in best
                if e.tail.lower() == last
                or slug(str(self.entities[e.entity].get("name", ""))) == slug(last)
            ]
            if named:
                return max(named, key=lambda e: e.depth).entity
        plain = [e for e in best if not e.lines]
        pool = plain or best
        return max(pool, key=lambda e: e.depth).entity

    def by_route(
        self, method: str | None, route: str | None, path: str | None
    ) -> tuple[str, str] | None:
        method = method.upper() if method else None
        if route:
            norm = normalise_template(route)
            for m, template, _, ident in self._routes:
                if template == norm and (m is None or method is None or m == method):
                    return ident, f"{m or ''} {template}".strip()
        if path:
            clean = path.split("?")[0]
            for m, template, regex, ident in sorted(self._routes, key=lambda r: -len(r[1])):
                if regex.match(clean) and (m is None or method is None or m == method):
                    return ident, f"{m or ''} {template}".strip()
        return None

    # -- placing an event -------------------------------------------------------------

    def place(self, event: Event) -> Placement:
        key = self._key(event)
        hit = self._cache.get(key)
        if hit is None:
            hit = self._place(event)
            if len(self._cache) > 50_000:
                self._cache.clear()
            self._cache[key] = hit
        if hit.entity:
            self.placed[hit.method] += 1
        elif hit.method == "unplaced":
            self.unplaced[self._label(event)] += 1
        return hit

    def _key(self, event: Event) -> tuple[Any, ...]:
        frame = next((f for f in reversed(event.frames) if f.in_app and (f.file or f.module)), None)
        return (
            event.kind,
            event.service,
            event.name,
            event.span_kind,
            first(event, FILE_KEYS),
            first(event, FUNCTION_KEYS),
            first(event, LINE_KEYS) if event.kind == "error" else None,
            first(event, ROUTE_KEYS),
            first(event, PATH_KEYS) if not first(event, ROUTE_KEYS) else None,
            first(event, METHOD_KEYS),
            first(event, LOGGER_KEYS),
            event.get("codeatlas.entity"),
            (frame.file, frame.module, frame.function, frame.line) if frame else None,
            tuple(
                sorted(
                    (k, str(event.get(k)))
                    for k in {r for rule in self.rules for r in rule.match}
                    if event.get(k) is not None
                )
            ),
            tuple(
                sorted(
                    (k, str(event.get(k)))
                    for k, _, _ in self._attributes
                    if event.get(k) is not None
                )
            ),
            (
                *(str(event.get(k)) for k in STORE_SYSTEM_KEYS + STORE_PART_KEYS),
                peer_of(event),
                event.get("peer.service"),
            )
            if event.span_kind in ("client", "producer")
            else None,
        )

    def _label(self, event: Event) -> tuple[str, str]:
        """What to call an unplaced event in the list a person writes rules from."""
        bits = [event.service or "?"]
        route = first(event, ROUTE_KEYS)
        logger = first(event, LOGGER_KEYS)
        if route:
            bits.append(f"route {route}")
        elif logger:
            bits.append(f"logger {logger}")
        elif event.name:
            bits.append(event.name)
        return event.kind, " · ".join(bits)

    def _rule(self, event: Event) -> Placement | None:
        for rule in self.rules:
            if rule.kinds and event.kind not in rule.kinds:
                continue
            ok = True
            for key, pattern in rule.match.items():
                value = event.name if key == "name" else event.get(key)
                if value is None or not fnmatch.fnmatchcase(str(value), pattern):
                    ok = False
                    break
            if ok:
                if rule.ignore:
                    return IGNORED
                if rule.entity and rule.entity in self.entities:
                    return Placement(rule.entity, CONFIDENCE["rule"], "rule", f"rule {rule.index}")
        return None

    def _place(self, event: Event) -> Placement:
        found = self._rule(event)
        if found:
            return found
        explicit = event.get("codeatlas.entity")
        if explicit and str(explicit) in self.entities:
            return Placement(str(explicit), CONFIDENCE["explicit"], "explicit", "codeatlas.entity")

        for frame in reversed(event.frames):
            if not frame.in_app:
                continue
            ident = self.by_path(frame.file, frame.function, frame.line) if frame.file else None
            if not ident and frame.module:
                hit = self._modules.find(frame.module)
                ident = hit[0] if hit else None
            if ident:
                where = (
                    f"{frame.file or frame.module}:{frame.line}"
                    if frame.line
                    else (frame.file or frame.module or "")
                )
                return Placement(ident, CONFIDENCE["frame"], "frame", where)

        file = first(event, FILE_KEYS)
        function = first(event, FUNCTION_KEYS)
        namespace = event.get("code.namespace")
        if function and namespace and "." not in str(function):
            function = f"{namespace}.{function}"
        line = first(event, LINE_KEYS)
        if file:
            ident = self.by_path(
                str(file), str(function) if function else None, int(line) if line else None
            )
            if ident:
                return Placement(ident, CONFIDENCE["code"], "code", str(file))
        if function:
            hit = self._functions.find(str(function))
            if hit:
                return Placement(hit[0], CONFIDENCE["code"], "code", str(function))
            hit = self._modules.find(str(function))
            if hit:
                return Placement(hit[0], CONFIDENCE["code"] - 0.1, "code", str(function))

        if event.kind in ("span", "metric") and event.span_kind not in ("client", "producer"):
            route = first(event, ROUTE_KEYS)
            method = first(event, METHOD_KEYS)
            path = first(event, PATH_KEYS)
            if not route and event.name:
                m, rest = split_route(event.name)
                if m and rest.startswith("/"):
                    # A span named "GET /todos/7" may hold a template or a real path: try it as
                    # both.
                    method, route, path = method or m, rest, path or rest
            if route or path:
                hit = self.by_route(
                    str(method) if method else None,
                    str(route) if route else None,
                    str(path) if path else None,
                )
                if hit:
                    return Placement(hit[0], CONFIDENCE["route"], "route", hit[1])

        for key, regex, ident in self._attributes:
            value = event.get(key)
            if value is not None and regex.match(str(value)):
                return Placement(ident, CONFIDENCE["attribute"], "attribute", f"{key}={value}")

        logger = first(event, LOGGER_KEYS) or (event.name if event.kind == "log" else None)
        if logger:
            hit = self._loggers.find(str(logger))
            if hit:
                return Placement(hit[0], CONFIDENCE["logger"], "logger", str(logger))
            hit = self._modules.find(str(logger))
            if hit:
                return Placement(hit[0], CONFIDENCE["logger"], "logger", str(logger))

        if event.kind == "span" and event.span_kind in ("client", "producer"):
            hit = self.by_store(event)
            if hit:
                return Placement(hit[0], CONFIDENCE["store"], "store", hit[1])
            hit = self.by_peer(event)
            if hit:
                return Placement(hit[0], CONFIDENCE["peer"], "peer", hit[1])

        if event.kind == "span" and event.name:
            hit = self._spans.find(event.name)
            if hit:
                return Placement(hit[0], CONFIDENCE["span"], "span", event.name)

        service = event.service
        if service:
            ident = self._services.get(service)
            if ident:
                return Placement(ident, CONFIDENCE["service"], "service", service, coarse=True)
            ident = self._implicit_services.get(slug(service))
            if ident:
                return Placement(
                    ident,
                    CONFIDENCE["service"] - 0.05,
                    "service",
                    f"{service} (by name)",
                    coarse=True,
                )
        return UNPLACED

    def unplaced_list(self, limit: int = 100) -> list[dict[str, Any]]:
        return [
            {"kind": kind, "name": name, "count": count}
            for (kind, name), count in self.unplaced.most_common(limit)
        ]


def module_path(path: str) -> str:
    return str(PurePosixPath(*path_parts(path)))
