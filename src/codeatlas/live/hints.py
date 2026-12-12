"""``codeatlas live hints``: read the code for the names it will use at run time.

A running program names things the atlas does not: the logger a module writes
to, the routes a web layer answers, the spans it opens. Reading those names out
of the code once, and writing them on the entities as ``runtime`` hints, lets
live data land on the right thing without a rule per name.

This is a script, not a model: every hint comes from a line that says it, and
anything ambiguous is left out. What it finds:

    loggers   Python getLogger(__name__) / getLogger("x"), .NET ILogger<T>,
              Serilog ForContext<T>, Go/JS named loggers
    routes    FastAPI/Starlette/Flask decorators (joined with their router's
              prefix and where it is mounted, see pyroutes), Django path(), Express and
              Koa routers, ASP.NET [Http*] and [Route] attributes, Go
              http.HandleFunc and chi/gin/echo, Spring @*Mapping
    spans     start_as_current_span / start_span / StartActivity / tracer.Start
    service   OTEL_SERVICE_NAME and service.name set in code or config
"""

from __future__ import annotations

import re
from collections import defaultdict
from pathlib import Path
from typing import Any

from . import pyroutes
from .resolve import Resolver, module_of

CODE = {".py", ".cs", ".ts", ".js", ".mjs", ".go", ".java", ".kt", ".rb", ".php", ".rs"}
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

PATTERNS: dict[str, list[tuple[str, re.Pattern[str]]]] = {
    "logger": [
        (".py", re.compile(r"getLogger\(\s*__name__\s*\)")),
        (".py", re.compile(r"getLogger\(\s*" + _STR + r"\s*\)")),
        (".cs", re.compile(r"ILogger<\s*(?P<s>[A-Za-z_][\w.]*)\s*>")),
        (".cs", re.compile(r"ForContext<\s*(?P<s>[A-Za-z_][\w.]*)\s*>")),
        (
            "*",
            re.compile(
                r"(?:getLogger|createLogger|Logger\.named|logger\.child)\(\s*\{?\s*(?:name\s*:\s*)?"
                + _STR
            ),
        ),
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
                r"(?:start_as_current_span|start_span|startActiveSpan|startSpan|StartActivity|tracer\.Start)\(\s*(?:ctx\s*,\s*)?"
                + _STR
            ),
        ),
    ],
    "service": [
        ("*", re.compile(r"OTEL_SERVICE_NAME\s*[=:]\s*[\"']?(?P<s>[\w.\-]+)")),
        ("*", re.compile(r"[\"']service\.name[\"']\s*[:=,]\s*" + _STR)),
    ],
}
SAME = {".ts": ".js", ".mjs": ".js", ".tsx": ".js", ".jsx": ".js", ".kt": ".java"}


def files(root: Path) -> list[Path]:
    out = []
    for path in root.rglob("*"):
        if any(part in SKIP_DIRS for part in path.relative_to(root).parts[:-1]):
            continue
        if path.is_file() and (
            path.suffix in CODE or path.suffix in CONFIG or path.name.startswith(".env")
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
                if kind == "logger" and value is None:
                    value = module_of(relative)
                if not value:
                    continue
                if kind == "route":
                    method = groups.get("m") or groups.get("m2")
                    if method and method.lower() in ("request", "api_route", "websocket"):
                        method = None
                    if not value.startswith("/") and family != ".cs":
                        value = "/" + value
                    value = f"{method.upper()} {value}" if method else value
                found.append((kind, value, line_of(m.start())))
    return found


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
    for source, root in roots.items():
        listed = files(root)
        py_prefix = pyroutes.prefixes(
            {p.relative_to(root).as_posix(): _read(p) for p in listed if p.suffix == ".py"}
        )
        for path in listed:
            relative = path.relative_to(root).as_posix()
            try:
                text = path.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            found = scan_text(text, path.suffix, relative)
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
                hints[entity][key].add(value)
                evidence[entity].append(f"{source}:{relative}:{line} {kind} {value}")
    out: dict[str, dict[str, Any]] = {}
    for entity, kinds in hints.items():
        runtime: dict[str, Any] = {}
        for key in ("loggers", "routes", "spans"):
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
