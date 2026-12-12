"""Spring Boot: routes, outgoing Feign calls, and what the application configuration names.

Routes are here and not in ``pack.toml`` because two things need more than one
line: a controller's class-level ``@RequestMapping`` is the prefix of every
method path below it, and a ``@FeignClient`` interface carries the same mapping
annotations for calls that go out, which must not be listed as routes served.

The pack is on only where a build file names Spring (see ``pack.toml``), so
nothing here asks again.

A store that a connection URL proves (``spring.datasource.url=jdbc:postgresql://...``)
is the ``datastore`` pack's row. This module adds a row only for what a property
proves without such a URL: a Redis host, Kafka bootstrap servers, a placeholder.
"""

from __future__ import annotations

import re
from collections.abc import Iterator

from ...survey import EntryPoint, Findings, Literal, Runtime, SourceFiles
from ..shared.datastores import claims

# -- routes -------------------------------------------------------------------------------

_MAPPING = re.compile(r"^(\s*)@(?:Get|Post|Put|Patch|Delete|Request)Mapping\b(.*)")
#: The path argument: the first string, or `value =` / `path =`. Only on the annotation's line.
_PATH = re.compile(r"""(?:^\s*\(\s*|\b(?:value|path)\s*=\s*)[\[{]?\s*"([^"]*)\"""")
_FEIGN = re.compile(r"^@FeignClient\b")
_CLASS = re.compile(
    r"^(?:(?:public|abstract|final|open|internal|sealed|fun)\s+)*(?:class|interface)\s"
)


def _join(prefix: str, path: str) -> str:
    return "/" + "/".join(part.strip("/") for part in (prefix, path) if part.strip("/"))


def _routes(files: SourceFiles, path: str, found: Findings) -> None:
    """One file's mappings. Annotations at column 0 belong to the next top-level class."""
    prefix = next_prefix = ""
    feign = next_feign = False
    served: list[tuple[str, int]] = []
    for number, line in enumerate(files.lines(path), start=1):
        if _CLASS.match(line):
            prefix, feign, next_prefix, next_feign = next_prefix, next_feign, "", False
        elif _FEIGN.match(line):
            next_feign = True
        elif match := _MAPPING.match(line):
            literal = _PATH.search(match.group(2))
            value = literal.group(1) if literal else ""
            if not match.group(1):
                next_prefix = value
            elif feign:
                found.literals.append(Literal("http-call", _join(prefix, value), path, number))
            else:
                served.append((_join(prefix, value), number))
    found.literals += [Literal("route", route, path, number) for route, number in served]
    if served:
        name = _join(prefix, "") if prefix else served[0][0]
        found.entry_points.append(
            EntryPoint("http-routes", name, path, served[0][1], "A client sends a request.",
                       len(served), "request")
        )  # fmt: skip


# -- application configuration --------------------------------------------------------------

_CONFIG_FILE = re.compile(r"^(?:application|bootstrap)(?:-([\w.\-]+))?\.(properties|ya?ml)$")
_PROPERTY = re.compile(r"^\s*([^\s#!=:][^\s=:]*)\s*[=:]\s*(.*)$")
_YAML = re.compile(r"""^( *)(["']?)([\w.\-/\[\]]+)\2\s*:(?:\s+(.*))?\s*$""")
#: `${NAME}` or `${NAME:default}` in upper case is an environment variable by convention.
_ENV = re.compile(r"\$\{([A-Z][A-Z0-9_]*)(?::[^}]*)?\}")
#: Keys the framework reads. Everything else is the application's own, read with `@Value`.
_FRAMEWORK = ("spring.", "server.", "management.", "logging.")
_PROFILE_KEYS = {
    "spring.profiles.active", "spring.profiles.include", "spring.profiles.default",
    "spring.profiles", "spring.config.activate.on-profile",
}  # fmt: skip
#: A key that proves something outside the process, and what that is. An empty name is
#: read from the URL (`jdbc:postgresql:` is `postgresql`), else it is just `datasource`.
_OUTSIDE = (
    (re.compile(r"^spring\.(?:datasource|r2dbc)\.(?:[\w-]+\.)*url$"), "datastore", ""),
    (re.compile(r"^spring\.data\.mongodb\.(?:uri|host)$"), "datastore", "mongodb"),
    (re.compile(r"^spring\.(?:data\.)?redis\.(?:host|url)$"), "datastore", "redis"),
    (re.compile(r"^spring\.elasticsearch\.uris$"), "datastore", "elasticsearch"),
    (re.compile(r"^spring\.kafka\.(?:[\w-]+\.)?bootstrap-servers$"), "broker", "kafka"),
    (re.compile(r"^spring\.rabbitmq\.(?:host|addresses)$"), "broker", "rabbitmq"),
    (re.compile(r"^spring\.activemq\.broker-url$"), "broker", "activemq"),
    (re.compile(r"^spring\.artemis\.(?:broker-url|host)$"), "broker", "artemis"),
)
_ENGINE = re.compile(r"\b(?:jdbc|r2dbc):(\w+)")


def properties_leaves(lines: list[str]) -> Iterator[tuple[str, str, int]]:
    """``(key, value, line)`` of a ``.properties`` file. Continuation lines are not joined."""
    for number, line in enumerate(lines, start=1):
        if match := _PROPERTY.match(line):
            yield match.group(1), match.group(2).strip(), number


def yaml_leaves(lines: list[str]) -> Iterator[tuple[str, str, int]]:
    """``(dotted key, value, line)`` of block-style YAML: nested maps with scalar values.

    Enough for application configuration, with no YAML library. List items, flow
    maps and multi-line scalars are skipped. ``---`` starts a new document.
    """
    stack: list[tuple[int, str]] = []
    for number, line in enumerate(lines, start=1):
        if line.startswith("---"):
            stack.clear()
        match = _YAML.match(line)
        if not match:
            continue
        indent = len(match.group(1))
        while stack and stack[-1][0] >= indent:
            stack.pop()
        value = (match.group(4) or "").split(" #")[0].strip().strip("\"'")
        if value.startswith("#") or value in ("", "|", ">", "|-", ">-"):
            stack.append((indent, match.group(3)))
        else:
            yield ".".join([key for _, key in stack] + [match.group(3)]), value, number


def _outside(key: str, value: str) -> tuple[str, str] | None:
    """``(kind, engine)`` a property proves, unless its URL already has a ``datastore`` row."""
    for pattern, kind, name in _OUTSIDE:
        if pattern.match(key):
            if claims(value):
                return None
            engine = _ENGINE.search(value)
            return kind, name or (engine.group(1) if engine else "datasource")
    return None


def _configuration(files: SourceFiles, path: str, profile: str | None, found: Findings) -> None:
    lines = files.lines(path)
    leaves = properties_leaves(lines) if path.endswith(".properties") else yaml_leaves(lines)
    if profile:
        found.literals.append(Literal("spring-profile", profile, path, 1))
    seen: set[tuple[str, str]] = set()
    for key, value, number in leaves:
        for name in _ENV.findall(value):
            found.literals.append(Literal("env", name, path, number))
        if key in _PROFILE_KEYS:
            found.literals += [
                Literal("spring-profile", name.strip(), path, number)
                for name in value.split(",")
                if name.strip() and "$" not in name
            ]
        elif key == "spring.application.name" and "$" not in value:
            found.literals.append(Literal("spring-service", value, path, number))
        elif not key.startswith(_FRAMEWORK):
            found.literals.append(Literal("config-key", key, path, number))
        outside = _outside(key, value)
        if outside and outside not in seen:
            seen.add(outside)
            detail = {"engine": outside[1], "proof": "spring property", "key": key}
            found.runtime.append(Runtime(outside[0], outside[1], path, number, detail))


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.with_suffix(".java", ".kt"):
        if "Mapping" in (files.text(path) or ""):
            _routes(files, path, found)
    for path in files.files:
        match = _CONFIG_FILE.match(path.rsplit("/", 1)[-1].lower())
        if match:
            _configuration(files, path, match.group(1), found)
    return found
