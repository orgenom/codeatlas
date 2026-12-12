"""Functions declared in config: what the serverless and edge packs share.

On these platforms the way in is written in a config file, far from the code
it starts. Every pack therefore does the same three things: read a config file
as a tree, turn a handler string into the file it names, and say what sets
each function off. This module holds those three, plus the table of cloud
resource types that prove a store or a queue.

Config readers: ``yaml_tree`` builds on the line-based YAML reader of the
``jsonschema`` pack (block style only), ``data_tree`` takes parsed JSON or TOML,
``strip_jsonc`` makes JSON with comments readable by ``json``.
"""

from __future__ import annotations

import json
import re
import tomllib
from collections.abc import Collection
from dataclasses import dataclass, field
from typing import Any

from ...survey import EntryPoint, Findings, Literal, Runtime, SourceFiles
from .contract_files import ITEM, flow_list, join_path, yaml_items

#: More functions of one kind than this in one config file become one survey line.
FOLD = 5

# -- config files as a tree -----------------------------------------------------------------


@dataclass
class Node:
    """One value of a config file: a scalar, a mapping, a list, with the line it is on."""

    value: str | None = None
    line: int = 1
    map: dict[str, Node] = field(default_factory=dict)
    seq: list[Node] = field(default_factory=list)

    def get(self, *keys: str) -> Node | None:
        node: Node | None = self
        for key in keys:
            node = node.map.get(key) if node else None
        return node

    def text(self, *keys: str) -> str:
        node = self.get(*keys)
        return (node.value or "") if node else ""

    def strings(self) -> list[str]:
        """The scalars of a list, however it is written: ``[a, b]``, ``- a`` or one value."""
        if self.seq:
            return [n.value for n in self.seq if n.value]
        return flow_list(self.value)

    def entries(self) -> list[Node]:
        """The elements of a list, or this node alone when one table stands for a list of one."""
        if self.seq:
            return self.seq
        return [self] if self.map else []


def yaml_tree(lines: list[str]) -> Node:
    """Block-style YAML as a tree. A line that starts with ``-`` opens a new list element."""
    root = Node()
    for item in yaml_items(lines):
        written = lines[item.line - 1].lstrip()
        dash = written == "-" or written.startswith("- ")
        last = max((i for i, part in enumerate(item.path) if part == ITEM), default=-1)
        node = root
        for position, part in enumerate(item.path):
            if part == ITEM:
                if (position == last and dash) or not node.seq:
                    node.seq.append(Node(line=item.line))
                node = node.seq[-1]
            else:
                node = node.map.setdefault(part, Node(line=item.line))
        node.value = item.value
    return root


_KEY = re.compile(r"""(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([\w$-]+))\s*[:=\].]""")


def data_tree(data: Any, text: str) -> Node:
    """Parsed JSON or TOML as a tree. Lines come from where each key is written, in order."""
    written: dict[str, list[int]] = {}
    for number, line in enumerate(text.splitlines(), start=1):
        for match in _KEY.finditer(line):
            written.setdefault(match.group(1) or match.group(2) or match.group(3), []).append(
                number
            )
    seen: dict[str, int] = {}

    def line_of(key: str, floor: int) -> int:
        lines = written.get(key)
        if not lines:
            return floor
        seen[key] = seen.get(key, 0) + 1
        return lines[min(seen[key], len(lines)) - 1]

    def build(value: Any, line: int) -> Node:
        node = Node(line=line)
        if isinstance(value, dict):
            for key, child in value.items():
                node.map[str(key)] = build(child, line_of(str(key), line))
        elif isinstance(value, list):
            node.seq = [build(child, line) for child in value]
            for element in node.seq:  # a table in a list starts where its first key is written
                if element.map:
                    element.line = next(iter(element.map.values())).line
        elif value is not None:
            node.value = value if isinstance(value, str) else json.dumps(value)
        return node

    return build(data, 1)


_JSONC = re.compile(r'"(?:[^"\\\n]|\\.)*"|//[^\n]*|/\*.*?\*/', re.DOTALL)
_TRAILING_COMMA = re.compile(r",(\s*[}\]])")


def strip_jsonc(text: str) -> str:
    """JSON with ``//`` and ``/* */`` comments and trailing commas, as plain JSON. Lines are kept."""

    def keep(match: re.Match[str]) -> str:
        found = match.group(0)
        return found if found.startswith('"') else re.sub(r"[^\n]", " ", found)

    return _TRAILING_COMMA.sub(r"\1", _JSONC.sub(keep, text))


def load_config(files: SourceFiles, path: str) -> Node | None:
    """A YAML, JSON, JSONC or TOML config as a tree. None when it cannot be read or parsed."""
    text = files.text(path)
    if text is None:
        return None
    low = path.lower()
    try:
        if low.endswith(".toml"):
            return data_tree(tomllib.loads(text), text)
        if low.endswith((".json", ".jsonc")):
            return data_tree(json.loads(strip_jsonc(text)), text)
    except (ValueError, tomllib.TOMLDecodeError):
        return None
    return yaml_tree(text.splitlines())


def known_paths(files: SourceFiles) -> set[str]:
    return set(files.files) | set(files.all_files)


def plain(text: str) -> bool:
    """A literal name: no variable, no intrinsic function, no expression."""
    return bool(re.fullmatch(r"[\w./@:-]+", text)) and not text.startswith("arn:")


# -- handler strings ------------------------------------------------------------------------

#: Extensions tried for `file.export` handlers, in the order a build would prefer them.
_SCRIPT_EXT = (".ts", ".mts", ".cts", ".tsx", ".js", ".mjs", ".cjs", ".jsx", ".py", ".rb", ".ps1")
_JVM_EXT = (".java", ".kt", ".scala", ".groovy")
#: Binary names Go and custom runtimes use when the folder itself is the program.
_BOOTSTRAP = ("bootstrap", "main", "handler")


def _within(known: Collection[str], base: str, endings: tuple[str, ...]) -> list[str]:
    """The one file under ``base`` whose path ends with one of ``endings``. None if several."""
    prefix = "" if base in ("", ".") else base.rstrip("/") + "/"
    hits = sorted(
        p for p in known
        if p.startswith(prefix) and any(p == e or p.endswith("/" + e) for e in endings)
    )  # fmt: skip
    return hits if len(hits) == 1 else []


def handler_files(known: Collection[str], base: str, handler: str) -> list[str]:
    """The source file a handler string names, seen from ``base`` (the code folder).

    - Node, Python, Ruby: ``src/handlers/orders.create`` is ``src/handlers/orders.<ext>``.
      Python also writes the module with dots: ``handlers.orders.create``.
    - Java: ``com.example.Handler::handleRequest`` or the bare class is ``**/com/example/Handler.java``.
    - .NET: ``Assembly::Namespace.Class::Method`` is the one ``Class.cs`` under ``base``.
    - Go and custom runtimes name a built binary (``bootstrap``, ``bin/orders``): the ``main.go`` of
      the folder of that name, or of ``base`` itself.

    Empty when nothing matches exactly once: a handler built by a bundler into another layout,
    or one held in a variable, is not guessed.
    """
    handler = handler.strip().strip("'\"`")
    if not handler or not re.fullmatch(r"[\w./:@$-]+", handler):
        return []
    parts = handler.split("::")
    if len(parts) == 3:
        name = parts[1].rsplit(".", 1)[-1]
        return _within(known, base, (f"{name}.cs", f"{name}.fs", f"{name}.vb"))
    if len(parts) == 2:
        return _jvm(known, base, parts[0])
    module, _, _export = handler.rpartition(".")
    if not module:
        return _go(known, base, handler)
    tries = [join_path(base, module + ext) for ext in _SCRIPT_EXT]
    if "/" not in module and "." in module:
        tries.append(join_path(base, module.replace(".", "/") + ".py"))
    for path in tries:
        if path in known:
            return [path]
    return _jvm(known, base, handler)


def _jvm(known: Collection[str], base: str, class_name: str) -> list[str]:
    stem = class_name.replace(".", "/")
    return _within(known, base, tuple(stem + ext for ext in _JVM_EXT))


def _go(known: Collection[str], base: str, binary: str) -> list[str]:
    last = binary.rstrip("/").rsplit("/", 1)[-1]
    tries = [join_path(base, f"{binary}/main.go"), join_path(base, f"cmd/{last}/main.go")]
    tries.append(join_path(base, f"{last}/main.go"))
    if last in _BOOTSTRAP:
        tries.append(join_path(base, "main.go"))
    return next(([p] for p in tries if p in known), [])


# -- functions and what sets them off -------------------------------------------------------

#: Event kind to ``(what, trigger_kind)``. Anything else is an ``event-function``.
WHAT = {
    "http": ("http-routes", "request"),
    "websocket": ("http-routes", "request"),
    "schedule": ("schedule", "timer"),
    "queue": ("queue-worker", "event"),
    "topic": ("message-listener", "event"),
    "stream": ("message-listener", "event"),
    "bus": ("message-listener", "event"),
}
OTHER = ("event-function", "event")
#: A function with no event in config: called directly, or wired somewhere the file does not show.
UNWIRED = ("function", "event")


@dataclass
class Event:
    """One thing that sets a function off, as the config writes it."""

    #: http, websocket, schedule, queue, topic, stream, bus, bucket, table or the platform's name.
    kind: str
    #: Short and readable: ``GET /orders``, ``rate(5 minutes)``, ``sqs orders``.
    source: str
    line: int
    #: ``(literal kind, value)`` when the config spells out a name another program must agree on.
    literal: tuple[str, str] | None = None
    #: Other facts for the literal's detail: the method of a route.
    detail: dict[str, str] = field(default_factory=dict)


@dataclass
class Function:
    name: str
    line: int
    handler: str = ""
    files: list[str] = field(default_factory=list)
    events: list[Event] = field(default_factory=list)
    runtime: str = ""

    def target(self) -> str:
        return self.files[0] if self.files else (self.handler or "no handler in config")

    def describe(self) -> dict[str, Any]:
        out: dict[str, Any] = {"name": self.name, "handler": self.handler}
        if self.files:
            out["file"] = self.files[0]
        if self.runtime:
            out["runtime"] = self.runtime
        out["events"] = [e.source for e in self.events]
        return out


def http_event(method: str, path: str, line: int, prefix: str = "") -> Event:
    """An HTTP route. The literal is the path as written, with a leading slash."""
    method = (method or "ANY").upper()
    route = path if path.startswith("/") or not path or path == "*" else "/" + path
    literal = ("route", route) if route.startswith("/") else None
    detail = {"method": method} if literal else {}
    return Event("http", f"{prefix}{method} {route or '*'}".strip(), line, literal, detail)


def emit_functions(found: Findings, path: str, functions: list[Function], platform: str) -> None:
    """Entry candidates and literals for the functions of one config file.

    One candidate per function and kind of trigger, at the config line that declares it. More
    than ``FOLD`` of one kind in one file become one line with a count, as the survey does for
    routes: the unit's ``detail.functions`` still lists every one.
    """
    groups: dict[tuple[str, str], list[tuple[Function, list[Event]]]] = {}
    for function in functions:
        by_what: dict[tuple[str, str], list[Event]] = {}
        for event in function.events:
            by_what.setdefault(WHAT.get(event.kind, OTHER), []).append(event)
            if event.literal:
                role = None if event.kind in ("http", "websocket") else "consumer"
                found.literals.append(
                    Literal(
                        event.literal[0], event.literal[1], path, event.line, role, event.detail
                    )
                )
        if not function.events:
            by_what[UNWIRED] = []
        for what, events in by_what.items():
            groups.setdefault(what, []).append((function, events))
    base = path.rsplit("/", 1)[-1]
    for (what, kind), members in groups.items():
        if len(members) <= FOLD:
            for function, events in members:
                found.entry_points.append(_one(what, kind, path, function, events, platform))
            continue
        total = sum(max(len(events), 1) for _, events in members)
        sample = "; ".join(f"{f.name}: {_sources(events)}" for f, events in members[:3])
        line = min(_line(f, events) for f, events in members)
        found.entry_points.append(
            EntryPoint(what, f"{len(members)} functions in {base}", path, line,
                       f"For example {sample}. Each is listed in the unit's detail.",
                       total, kind, platform)
        )  # fmt: skip


def _line(function: Function, events: list[Event]) -> int:
    return events[0].line if events else function.line


def _sources(events: list[Event]) -> str:
    return "; ".join(e.source for e in events[:4]) + (" ..." if len(events) > 4 else "")


def _one(
    what: str, kind: str, path: str, function: Function, events: list[Event], platform: str
) -> EntryPoint:
    if events:
        trigger = f"{_sources(events)} -> {function.target()}."
    else:
        trigger = (
            f"No event in this file: invoked directly or wired elsewhere -> {function.target()}."
        )
    return EntryPoint(what, function.name, path, _line(function, events), trigger,
                      max(len(events), 1), kind, platform)  # fmt: skip


# -- cloud resources that prove a store -----------------------------------------------------

#: CloudFormation resource type to ``(engine, role, property with its real name, literal kind)``.
#: Only types whose whole purpose is to hold or carry data. An empty literal kind means the
#: name is not something code elsewhere spells out (it connects by endpoint, not by name).
#: `s3-bucket` and `aws-event-bus` carry the stack's prefix: there is no shared kind for them.
STORES: dict[str, tuple[str, str, str, str]] = {
    "AWS::DynamoDB::Table": ("dynamodb", "database", "TableName", "table"),
    "AWS::DynamoDB::GlobalTable": ("dynamodb", "database", "TableName", "table"),
    "AWS::Serverless::SimpleTable": ("dynamodb", "database", "TableName", "table"),
    "AWS::SQS::Queue": ("sqs", "queue", "QueueName", "queue"),
    "AWS::SNS::Topic": ("sns", "topic", "TopicName", "topic"),
    "AWS::Kinesis::Stream": ("kinesis", "stream", "Name", "topic"),
    "AWS::MSK::Cluster": ("kafka", "stream", "ClusterName", ""),
    "AWS::Events::EventBus": ("eventbridge", "topic", "Name", "aws-event-bus"),
    "AWS::S3::Bucket": ("s3", "object-store", "BucketName", "s3-bucket"),
    "AWS::RDS::DBInstance": ("rds", "database", "DBName", ""),  # engine from `Engine`
    "AWS::RDS::DBCluster": ("rds", "database", "DatabaseName", ""),
    "AWS::DocDB::DBCluster": ("documentdb", "database", "DBClusterIdentifier", ""),
    "AWS::Redshift::Cluster": ("redshift", "database", "DBName", ""),
    "AWS::ElastiCache::CacheCluster": ("elasticache", "cache", "ClusterName", ""),
    "AWS::ElastiCache::ReplicationGroup": ("elasticache", "cache", "ReplicationGroupId", ""),
    "AWS::MemoryDB::Cluster": ("redis", "cache", "ClusterName", ""),
    "AWS::OpenSearchService::Domain": ("opensearch", "search", "DomainName", ""),
    "AWS::Elasticsearch::Domain": ("elasticsearch", "search", "DomainName", ""),
}


def cloudformation(
    found: Findings, path: str, resources: Node | None
) -> tuple[dict[str, int], dict[str, str]]:
    """Read a ``Resources`` section: stores become runtime rows, the rest is counted by type.

    Returns the count of each resource type and logical id to real name, for the resources that
    spell their name out. A name built with ``!Sub`` or left to CloudFormation is not a name.
    """
    counts: dict[str, int] = {}
    names: dict[str, str] = {}
    for logical, resource in (resources.map if resources else {}).items():
        kind = resource.text("Type")
        if not kind:
            continue
        counts[kind] = counts.get(kind, 0) + 1
        store = STORES.get(kind)
        if not store:
            continue
        engine, role, key, literal = store
        name = resource.text("Properties", key)
        detail = {"engine": resource.text("Properties", "Engine") or engine, "role": role,
                  "resource": kind, "logical_id": logical}  # fmt: skip
        if name and plain(name):
            names[logical] = name
            if literal:
                line = resource.get("Properties", key)
                found.literals.append(Literal(literal, name, path, line.line if line else None))
        found.runtime.append(
            Runtime("datastore", names.get(logical, logical), path, resource.line, detail)
        )
    return counts, names


_LOGICAL = re.compile(r"^!(?:GetAtt|Ref)\s+['\"]?(\w+)")
_TABLE_ARN = re.compile(r":table/([\w.-]+)")


def resource_name(node: Node | None, names: dict[str, str]) -> tuple[str, str | None]:
    """What an event source points at: ``(label for people, real name or None)``.

    Understands ``!GetAtt X.Arn``, ``!Ref X``, their long forms, a full ARN and a bare name.
    A logical id is a label only: the real name is known when the resource spells it out.
    """
    if node is None:
        return "", None
    text = node.value or ""
    for key in ("Fn::GetAtt", "Ref"):
        inner = node.map.get(key)
        if inner:
            text = "!Ref " + (inner.strings() or [""])[0]
    match = _LOGICAL.match(text)
    if match:
        name = names.get(match.group(1))
        return name or match.group(1), name
    if text.startswith("arn:"):
        table = _TABLE_ARN.search(text)
        tail = table.group(1) if table else re.split(r"[:/]", text)[-1]
        return tail, tail if plain(tail) else None
    return text, text if text and plain(text) else None
