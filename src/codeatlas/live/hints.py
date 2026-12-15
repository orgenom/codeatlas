"""``codeatlas live hints``: read the code for the names it will use at run time.

A running program names things the atlas does not: the logger a module writes
to, the routes a web layer answers, the spans it opens. Reading those names out
of the code once, and writing them on the entities as ``runtime`` hints, lets
live data land on the right thing without a rule per name.

This is a script, not a model: every hint comes from a line that says it, and
anything ambiguous is left out. What it finds:

    loggers   Python getLogger(__name__) / getLogger("x"), .NET ILogger<T>,
              Serilog ForContext<T>, Go/JS named loggers, Java and Kotlin
              getLogger(X.class) (the class's full name), Monolog new Logger("x")
    routes    FastAPI/Starlette/Flask decorators (joined with their router's
              prefix and where it is mounted, see pyroutes), Django path(), Express and
              Koa routers, ASP.NET [Http*] and [Route] attributes, Go
              http.HandleFunc (also "POST /x" patterns) and chi/gin/echo, Spring
              @*Mapping, actix #[post("/x")] and web::post(), axum .route("/x", post(..)),
              Slim and Laravel, Sinatra, and Next.js files under pages/api and app/**/route
    spans     start_as_current_span / start_span / StartActivity / tracer.Start /
              spanBuilder / in_span / span_builder / StartSpan, and for gRPC the
              names a server's spans get, ``<package>.<Service>/*``, on the code that
              registers or extends a service a .proto file declares
    service   OTEL_SERVICE_NAME and service.name set in code or config
    hosts     a quoted https:// URL in code or config, on the outside service it
              names (a word of the host is a word of the service's name), else on
              the only outside service the code that holds it links to
"""

from __future__ import annotations

import re
from collections import defaultdict
from pathlib import Path
from typing import Any

from . import pyroutes
from .resolve import Resolver, module_of

CODE = {
    ".py", ".cs", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".go", ".java", ".kt", ".rb", ".php",
    ".rs", ".cc", ".cpp", ".cxx", ".h", ".hpp", ".ex", ".exs",
}  # fmt: skip
CONFIG = {".env", ".yaml", ".yml", ".toml", ".json", ".ini", ".cfg"}
SKIP_DIRS = {
    ".git",
    "node_modules",
    ".venv",
    "venv",
    "__pycache__",
    "dist",
    "build",
    "bin",
    "obj",
    "target",
    ".tox",
    ".mypy_cache",
}
MAX_FILE = 1_000_000

_STR = r"""(?P<q>["'`])(?P<s>[^"'`\n]{1,200})(?P=q)"""
HTTP = "get|post|put|patch|delete|head|options"

#: Quietening somebody else's logger is not writing to it.
_QUIET = r"(?!\s*\.(?:setLevel|disabled|propagate|addFilter)\b)"

PATTERNS: dict[str, list[tuple[str, re.Pattern[str]]]] = {
    "logger": [
        (".py", re.compile(r"getLogger\(\s*__name__\s*\)")),
        (".py", re.compile(r"getLogger\(\s*" + _STR + r"\s*\)" + _QUIET)),
        (".cs", re.compile(r"ILogger<\s*(?P<s>[A-Za-z_][\w.]*)\s*>")),
        (".cs", re.compile(r"ForContext<\s*(?P<s>[A-Za-z_][\w.]*)\s*>")),
        (
            "*",
            re.compile(
                r"(?:getLogger|createLogger|Logger\.named|logger\.child)\(\s*\{?\s*(?:name\s*:\s*)?"
                + _STR
                # Quietening somebody else's logger is not writing to it.
                + r"(?!\s*\)\s*\.(?:setLevel|disabled|propagate|addFilter)\b)"
            ),
        ),
        (".java", re.compile(r"getLogger\(\s*(?P<cls>[A-Z]\w*)(?:\.class|::class(?:\.java)?)")),
        (".php", re.compile(r"new\s+\\?(?:Monolog\\)?Logger\(\s*" + _STR)),
    ],
    "route": [
        (
            ".py",
            re.compile(r"@\w+(?:\.\w+)*\.(?P<m>" + HTTP + r"|websocket|api_route)\(\s*" + _STR),
        ),
        (
            ".py",
            re.compile(
                r"@\w+(?:\.\w+)*\.route\(\s*"
                + _STR
                + r"(?:[^)]*methods\s*=\s*\[\s*[\"'](?P<m2>\w+))?"
            ),
        ),
        (".py", re.compile(r"\b(?:re_)?path\(\s*" + _STR + r"\s*,")),
        (
            ".cs",
            re.compile(
                r"\[Http(?P<m>Get|Post|Put|Patch|Delete|Head|Options)(?:\(\s*" + _STR + r")?"
            ),
        ),
        (".cs", re.compile(r"\[Route\(\s*" + _STR)),
        (".cs", re.compile(r"\.Map(?P<m>Get|Post|Put|Patch|Delete)\(\s*" + _STR)),
        (".js", re.compile(r"\b(?:app|router|server|r)\.(?P<m>" + HTTP + r")\(\s*" + _STR)),
        (".go", re.compile(r"\.(?:HandleFunc|Handle)\(\s*" + _STR)),
        (".rs", re.compile(r"#\[\s*(?:\w+::)*(?P<m>" + HTTP + r")\(\s*" + _STR)),
        (
            ".rs",
            re.compile(r"\.route\(\s*" + _STR + r"\s*,\s*(?:\w+::)*(?P<m>" + HTTP + r")\s*\("),
        ),
        (
            ".php",
            re.compile(r"(?:\$\w+->|Route::)(?P<m>" + HTTP + r")\(\s*" + _STR, re.IGNORECASE),
        ),
        (".rb", re.compile(r"^\s*(?P<m>" + HTTP + r")\s+" + _STR + r"\s+do\b", re.MULTILINE)),
        (
            ".go",
            re.compile(r"\.(?P<m>GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete)\(\s*" + _STR),
        ),
        (
            ".java",
            re.compile(
                r"@(?P<m>Get|Post|Put|Patch|Delete|Request)Mapping\(\s*(?:value\s*=\s*|path\s*=\s*)?"
                + _STR
            ),
        ),
    ],
    "span": [
        (
            "*",
            re.compile(
                r"(?:start_as_current_span|start_span|startActiveSpan|startSpan|StartActivity"
                r"|[Tt]racer\.Start|spanBuilder|span_builder|in_span|StartSpan|tracer\.start)"
                r"\(\s*(?:[\w.]+(?:\(\))?\s*,\s*)?" + _STR
            ),
        ),
    ],
    "service": [
        ("*", re.compile(r"OTEL_SERVICE_NAME\s*[=:]\s*[\"']?(?P<s>[\w.\-]+)")),
        ("*", re.compile(r"[\"']service\.name[\"']\s*[:=,]\s*" + _STR)),
    ],
}
SAME = {".ts": ".js", ".mjs": ".js", ".tsx": ".js", ".jsx": ".js", ".kt": ".java"}
#: A "service name" that is an attribute key: ``case "service.name", "service.instance.id":``.
_ATTRIBUTE_KEY = re.compile(r"^[a-z_]+(?:\.[a-z_]+)+$")
_GO_PATTERN = re.compile(r"^(?:[A-Z]+ )?(?:[\w.-]+)?/")
_JVM_PACKAGE = re.compile(r"^\s*package\s+([\w.]+)", re.MULTILINE)

#: A Next.js file whose path is its route: pages/api/cart.ts, app/api/cart/route.ts.
_NEXT_PAGES = re.compile(r"(?:^|/)pages/(api/.+)\.(?:ts|js|tsx|jsx|mjs)$")
_NEXT_APP = re.compile(r"(?:^|/)app/(.+)/route\.(?:ts|js|mjs)$")
_NEXT_VERB = re.compile(
    r"export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b"
    r"|case\s+[\"'](GET|POST|PUT|PATCH|DELETE)[\"']"
    r"|method\s*===?\s*[\"'](GET|POST|PUT|PATCH|DELETE)[\"']"
)

_PROTO_PACKAGE = re.compile(r"^\s*package\s+([\w.]+)\s*;", re.MULTILINE)
_PROTO_SERVICE = re.compile(r"^\s*service\s+(\w+)\s*\{", re.MULTILINE)
#: Infrastructure services every server registers: a glob for them would land on one at random.
_PROTO_SKIP = ("grpc.health.", "grpc.reflection.", "grpc.channelz.")


#: Generated stubs and tests name everything and run nothing a hint should point at.
_NOT_RUNNING = re.compile(
    r"(?:^|/)(?:tests?|__tests__|spec|testdata|fixtures|mocks?)/"
    r"|_test\.go$|(?:^|/)test_[^/]*\.py$|_test\.py$|Tests?\.(?:java|kt|cs)$"
    r"|\.(?:spec|test)\.[jt]sx?$|_spec\.rb$|Test\.php$"
    r"|\.pb\.(?:go|cc|h)$|_pb2(?:_grpc)?\.py$|Grpc\.(?:java|cs|kt)$|_pb\.[jt]s$"
    r"|\.g\.cs$|\.generated\."
)
#: Routes every service answers: a hint for them would land on one at random.
_COMMON_ROUTES = {"/", "/health", "/healthz", "/ready", "/readyz", "/live", "/livez", "/metrics"}


def next_routes(relative: str, text: str) -> list[str]:
    """The routes a Next.js API file answers, from where it sits."""
    m = _NEXT_PAGES.search(relative) or _NEXT_APP.search(relative)
    if not m:
        return []
    parts = []
    for part in m.group(1).split("/"):
        if part.startswith("(") and part.endswith(")"):
            continue  # a route group: not part of the URL
        if part.startswith("[[...") or part.startswith("[..."):
            part = "{" + part.strip("[].") + "}"
        elif part.startswith("[") and part.endswith("]"):
            part = "{" + part[1:-1] + "}"
        parts.append(part)
    if parts and parts[-1] == "index":
        parts.pop()
    route = "/" + "/".join(parts)
    verbs = sorted({v for found in _NEXT_VERB.findall(text) for v in found if v})
    return [f"{v} {route}" for v in verbs] or [route]


def proto_services(texts: dict[str, str]) -> dict[str, str]:
    """``{Service: package.Service}`` for every service the .proto files declare."""
    out: dict[str, str] = {}
    for text in texts.values():
        package = _PROTO_PACKAGE.search(text)
        prefix = f"{package.group(1)}." if package else ""
        if prefix.startswith(_PROTO_SKIP):
            continue
        for name in _PROTO_SERVICE.findall(text):
            out.setdefault(name, prefix + name)
    return out


def grpc_servers(text: str, services: dict[str, str]) -> list[tuple[str, int]]:
    """``(span glob, line)`` where the text registers or extends a declared gRPC service."""
    found = []
    for name, full in services.items():
        if name not in text:
            continue
        snake = re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower()
        n = re.escape(name)
        pattern = re.compile(
            rf"(?<!func )Register{n}Server\("  # Go
            rf"|\b{n}Grpc\.{n}ImplBase\b|\b{n}ImplBase\b|\b{n}CoroutineImplBase\b"  # Java, Kotlin
            rf"|\b{n}\.{n}Base\b"  # C#
            rf"|add_{n}Servicer_to_server\(|\b{n}Servicer\)"  # Python
            rf"|\b{n}\.service\b"  # Node
            rf"|\b{n}Server::new\(|{re.escape(snake)}_server::{n}\s+for\b"  # Rust
            rf"|\b{n}::(?:Service|AsyncService)\b"  # C++, Ruby
            rf"|\b{n}Interface\b"  # PHP
        )
        m = pattern.search(text)
        if m:
            found.append((f"{full}/*", text.count("\n", 0, m.start()) + 1))
    return found


def files(root: Path) -> list[Path]:
    out = []
    for path in root.rglob("*"):
        if any(part in SKIP_DIRS for part in path.relative_to(root).parts[:-1]):
            continue
        if path.is_file() and (
            path.suffix in CODE
            or path.suffix in CONFIG
            or path.suffix == ".proto"
            or path.name.startswith(".env")
        ):
            try:
                if path.stat().st_size <= MAX_FILE:
                    out.append(path)
            except OSError:
                continue
    return sorted(out)


def scan_text(text: str, suffix: str, relative: str) -> list[tuple[str, str, int]]:
    """``(kind, value, line)`` for every runtime name the text states."""
    found: list[tuple[str, str, int]] = []
    family = SAME.get(suffix, suffix)
    starts = [0]
    for i, ch in enumerate(text):
        if ch == "\n":
            starts.append(i + 1)

    def line_of(pos: int) -> int:
        lo, hi = 0, len(starts) - 1
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if starts[mid] <= pos:
                lo = mid
            else:
                hi = mid - 1
        return lo + 1

    for kind, patterns in PATTERNS.items():
        if kind != "service" and suffix not in CODE:
            continue
        for applies, regex in patterns:
            if applies not in ("*", family):
                continue
            for m in regex.finditer(text):
                groups = m.groupdict()
                value = groups.get("s")
                if kind == "logger" and groups.get("cls"):
                    package = _JVM_PACKAGE.search(text)
                    value = f"{package.group(1)}.{groups['cls']}" if package else groups["cls"]
                elif kind == "logger" and value is None:
                    value = module_of(relative)
                if not value:
                    continue
                if kind == "service" and _ATTRIBUTE_KEY.match(value) and "." in value:
                    if value.startswith(("service.", "telemetry.", "deployment.", "host.")):
                        continue
                if kind == "route":
                    method = groups.get("m") or groups.get("m2")
                    if method and method.lower() in ("request", "api_route", "websocket"):
                        method = None
                    if family == ".go" and _GO_PATTERN.match(value):
                        # Go 1.22 patterns: "POST /orders", "example.com/x".
                        verb, _, rest = value.rpartition(" ")
                        method, value = method or verb or None, rest[rest.index("/") :]
                    if not value.startswith("/") and family != ".cs":
                        value = "/" + value
                    value = f"{method.upper()} {value}" if method else value
                found.append((kind, value, line_of(m.start())))
    return found


#: A quoted URL's host: ``"https://api.stripe.com/v1"`` gives ``api.stripe.com``.
_URL_HOST = re.compile(
    r"""["'`]https?://(?P<h>[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,})(?::\d+)?[/"'`?]"""
)
#: Hosts a URL names that are not services the code calls: documentation, schemas, examples.
_NOT_SERVICES = re.compile(
    r"(^|\.)(localhost|example\.(com|org|net)|w3\.org|json-schema\.org|schema\.org|"
    r"opensource\.org|apache\.org|mozilla\.org|github\.com|githubusercontent\.com|"
    r"opentelemetry\.io|readthedocs\.io|wikipedia\.org|svc\.cluster\.local)$",
    re.IGNORECASE,
)
#: Words of a host that say nothing about whose it is.
_HOST_NOISE = frozenset({
    "www", "api", "apis", "com", "org", "net", "io", "dev", "app", "cloud", "v1", "v2", "eu", "us",
    "global", "prod", "service", "services", "gateway",
})  # fmt: skip


def scan_hosts(text: str) -> list[tuple[str, int]]:
    """``(host, line)`` for each quoted https URL in the text that could be a service."""
    out = []
    for m in _URL_HOST.finditer(text):
        host = m.group("h").lower()
        if not _NOT_SERVICES.search(host):
            out.append((host, text.count("\n", 0, m.start()) + 1))
    return out


def _words(text: str) -> set[str]:
    return {w for w in re.split(r"[^a-z0-9]+", text.lower()) if len(w) >= 3}


def host_owner(
    host: str, caller: str | None, outside: dict[str, set[str]], links: dict[str, set[str]]
) -> str | None:
    """The outside service a host belongs to: the one whose name it carries, else the only one
    the code that holds the URL (or what holds that code) links to."""
    words = _words(host.replace(".", " ")) - _HOST_NOISE
    named = [ident for ident, names in outside.items() if names & words]
    if len(named) == 1:
        return named[0]
    if caller:
        reached = {t for t in links.get(caller, set()) if t in outside}
        if len(reached) == 1:
            return next(iter(reached))
    return None


def _read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def collect(atlas: dict[str, Any], roots: dict[str, Path]) -> dict[str, dict[str, Any]]:
    """Runtime hints for each entity, from the code under each source's root."""
    resolver = Resolver(atlas)
    hints: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    evidence: dict[str, list[str]] = defaultdict(list)
    controller_prefix: dict[str, str] = {}
    stems: dict[tuple[str, str], dict[str, set[str]]] = defaultdict(dict)
    outside = {
        e["id"]: _words(
            " ".join(
                [e["id"].rsplit("/", 1)[-1], str(e.get("name", "")), *map(str, e.get("tech") or [])]
            )
        )
        for e in atlas.get("entities", [])
        if e.get("kind") == "external_service"
    }
    links: dict[str, set[str]] = defaultdict(set)
    for rel in atlas.get("relationships", []):
        if rel.get("from") and rel.get("to"):
            for at in [rel["from"], *resolver.ancestors(rel["from"])]:
                links[at].add(rel["to"])
    for source, root in roots.items():
        listed = files(root)
        py_prefix = pyroutes.prefixes(
            {p.relative_to(root).as_posix(): _read(p) for p in listed if p.suffix == ".py"}
        )
        declared = proto_services({p.as_posix(): _read(p) for p in listed if p.suffix == ".proto"})
        for path in listed:
            relative = path.relative_to(root).as_posix()
            if _NOT_RUNNING.search(relative):
                continue
            try:
                text = path.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            found = scan_text(text, path.suffix, relative)
            if outside and (path.suffix in CODE or path.suffix in CONFIG):
                for host, line in scan_hosts(text):
                    owner = host_owner(host, resolver.by_path(relative, None, line), outside, links)
                    if owner:
                        hints[owner]["hosts"].add(host)
                        evidence[owner].append(f"{source}:{relative}:{line} host {host}")
            if path.suffix in CODE:
                found += [("route", r, 1) for r in next_routes(relative, text)]
                found += [("span", glob, line) for glob, line in grpc_servers(text, declared)]
            if not found:
                continue
            owners = pyroutes.decorated(text) if path.suffix == ".py" else {}
            for kind, value, line in found:
                if kind == "route" and line in owners:
                    value = pyroutes.full_route(value, py_prefix.get((relative, owners[line]), ""))
                entity = resolver.by_path(f"{relative}", None, line)
                if entity is None:
                    continue
                if (
                    kind == "route"
                    and path.suffix == ".cs"
                    and not value.split(" ")[-1].startswith("/")
                ):
                    # [Route("api/[controller]")] on a class, [HttpGet("{id}")] on its methods.
                    if " " not in value:
                        controller_prefix[relative] = "/" + value.replace(
                            "[controller]", path.stem.removesuffix("Controller").lower()
                        )
                        continue
                    method, rest = value.split(" ", 1)
                    value = f"{method} {controller_prefix.get(relative, '')}/{rest}".replace(
                        "//", "/"
                    )
                key = {
                    "logger": "loggers",
                    "route": "routes",
                    "span": "spans",
                    "service": "service",
                }[kind]
                if kind == "route" and value.split(" ")[-1] in _COMMON_ROUTES:
                    continue
                hints[entity][key].add(value)
                stems[(key, value)].setdefault(entity, set()).add(path.stem)
                evidence[entity].append(f"{source}:{relative}:{line} {kind} {value}")
    # A logger or span name two entities claim tells them apart only if one of them is the
    # file named after it (ILogger<CartStore> injected elsewhere belongs to CartStore).
    for (key, value), claims in stems.items():
        if key not in ("loggers", "spans") or len(claims) < 2:
            continue
        leaf = value.rsplit(".", 1)[-1]
        keep = [e for e, names in claims.items() if leaf in names]
        for entity in claims:
            if len(keep) != 1 or entity != keep[0]:
                hints[entity][key].discard(value)
    out: dict[str, dict[str, Any]] = {}
    for entity, kinds in hints.items():
        runtime: dict[str, Any] = {}
        for key in ("loggers", "routes", "spans", "hosts"):
            if kinds.get(key):
                runtime[key] = sorted(kinds[key])
        services = sorted(kinds.get("service", set()))
        if len(services) == 1:
            runtime["service"] = services[0]
        if runtime:
            out[entity] = {"runtime": runtime, "evidence": evidence[entity][:20]}
    # A service name set in a folder belongs to the thing that folder is.
    return out


def merge_into(atlas: dict[str, Any], found: dict[str, dict[str, Any]]) -> int:
    """Add hints to the atlas's entities, keeping what is there.

    Returns how many entities changed.
    """
    changed = 0
    for entity in atlas.get("entities", []):
        hint = found.get(entity["id"])
        if not hint:
            continue
        runtime = entity.setdefault("runtime", {})
        before = dict(runtime)
        for key, values in hint["runtime"].items():
            if key == "service":
                runtime.setdefault("service", values)
            else:
                runtime[key] = sorted(set(runtime.get(key, [])) | set(values))
        if runtime != before:
            changed += 1
    return changed
