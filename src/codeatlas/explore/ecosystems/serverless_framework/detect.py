"""Serverless Framework: a service file read as functions, events and resources.

``serverless.yml`` (or ``.yaml`` / ``.json``) is read as a tree. ``serverless.ts`` is
TypeScript, so only its ``handler:`` lines are read: the events of a function written
there are not attributed to it.
"""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, Runtime, SourceFiles, Unit
from .. import resolver
from ..shared.contract_files import folder_of, join_path
from ..shared.serverless_functions import (
    Event,
    Function,
    Node,
    cloudformation,
    emit_functions,
    handler_files,
    http_event,
    known_paths,
    load_config,
    plain,
    resource_name,
)

NAMES = ("serverless.yml", "serverless.yaml", "serverless.json", "serverless.ts")
_TS_HANDLER = re.compile(r"""(?:^|[\s{,])["']?handler["']?\s*:\s*["'`]([^"'`$]+)["'`]""")
_TS_SERVICE = re.compile(r"""^\s*["']?service["']?\s*:\s*["'`]([^"'`$]+)["'`]""")
_HTTP_SHORT = re.compile(r"^(\S+)\s+(\S+)$")
#: Event keys that are a queue the platform polls.
_QUEUES = ("sqs", "rabbitmq", "activemq")


def _http(key: str, node: Node) -> Event:
    short = _HTTP_SHORT.match(node.value or "")
    if short:
        return http_event(short.group(1), short.group(2), node.line)
    if node.value:  # `httpApi: '*'` catches everything
        return http_event("ANY", node.value, node.line)
    return http_event(node.text("method"), node.text("path"), node.line)


def _named(kind: str, label: str, node: Node, source: Node | None, names: dict[str, str]) -> Event:
    """An event whose source is a named resource: a queue, a topic."""
    shown, real = resource_name(source, names)
    return Event(kind, f"{label} {shown}".strip(), node.line, (kind, real) if real else None)


def _stream(node: Node, names: dict[str, str]) -> Event:
    source = node if node.value else node.get("arn")
    shown, real = resource_name(source, names)
    written = (source.value or "") if source else ""
    kind = node.text("type") or ("dynamodb" if ":dynamodb:" in written else "kinesis")
    literal = ("topic", real) if real and kind == "kinesis" else None
    if real and kind == "dynamodb" and ":table/" in written:
        literal = ("table", real)
    return Event("stream", f"{kind} stream {shown}".strip(), node.line, literal)


def event_of(key: str, node: Node, names: dict[str, str]) -> Event:
    """One entry of a function's ``events`` list, by its AWS provider key."""
    if key in ("http", "httpApi", "alb"):
        if key == "alb":
            paths = node.get("conditions", "path")
            return http_event(
                "ANY", (paths.strings() or [""])[0] if paths else "", node.line, "ALB "
            )
        return _http(key, node)
    if key == "websocket":
        return Event("websocket", f"WebSocket {node.value or node.text('route')}", node.line)
    if key == "schedule":
        rate = node.get("rate")
        rates = [node.value] if node.value else (rate.strings() if rate else [])
        return Event("schedule", ", ".join(rates) or "schedule", node.line)
    if key in _QUEUES:
        source = node if node.value else (node.get("arn") or node.get("queue"))
        return _named("queue", key, node, source, names)
    if key == "sns":
        source = node if node.value else (node.get("topicName") or node.get("arn"))
        return _named("topic", "sns", node, source, names)
    if key in ("kafka", "msk"):
        return _named("topic", key, node, node.get("topic"), names)
    if key == "stream":
        return _stream(node, names)
    if key == "s3":
        bucket = node.value or node.text("bucket")
        literal = ("s3-bucket", bucket) if bucket and plain(bucket) else None
        return Event("bucket", f"s3 {bucket} {node.text('event')}".strip(), node.line, literal)
    if key == "eventBridge":
        if node.text("schedule"):
            return Event("schedule", node.text("schedule"), node.line)
        return Event("bus", f"EventBridge {node.text('eventBus') or 'default bus'}", node.line)
    return Event(key, key, node.line)


def _functions(tree: Node, folder: str, known: set[str], names: dict[str, str]) -> list[Function]:
    out: list[Function] = []
    section = tree.get("functions")
    for name, node in (section.map if section else {}).items():
        handler = node.text("handler")
        function = Function(name, node.line, handler or node.text("image"),
                            handler_files(known, folder, handler), runtime=node.text("runtime"))  # fmt: skip
        events = node.get("events")
        for entry in events.seq if events else []:
            function.events += [event_of(key, value, names) for key, value in entry.map.items()]
        out.append(function)
    return out


def _stages(tree: Node) -> list[str]:
    """Stage names the file itself spells out. `--stage` on the command line is not in a file."""
    found = {tree.text("provider", "stage")}
    for section in ("stages", "params"):
        node = tree.get(section)
        found.update(node.map if node else {})
    custom = tree.get("custom", "stages")
    found.update(custom.strings() if custom else [])
    return sorted(s for s in found if s and plain(s) and s != "default")


def _env(found: Findings, path: str, tree: Node) -> None:
    """Names the functions are given at run time: provider-wide and per function."""
    holders = [tree.get("provider")]
    functions = tree.get("functions")
    holders += list(functions.map.values()) if functions else []
    seen: set[str] = set()
    for holder in holders:
        environment = holder.get("environment") if holder else None
        for name, node in (environment.map if environment else {}).items():
            if name not in seen:
                seen.add(name)
                found.literals.append(Literal("env", name, path, node.line))


def _service(found: Findings, files: SourceFiles, path: str, known: set[str]) -> None:
    tree = load_config(files, path)
    if tree is None:
        return
    folder = folder_of(path)
    counts, names = cloudformation(found, path, tree.get("resources", "Resources"))
    functions = _functions(tree, folder, known, names)
    emit_functions(found, path, functions, "serverless")
    _env(found, path, tree)
    machines = tree.get("stepFunctions", "stateMachines")
    for name, node in (machines.map if machines else {}).items():
        found.runtime.append(Runtime("aws-state-machine", name, path, node.line))
    plugins = tree.get("plugins")
    modules = plugins.get("modules") if plugins else None
    detail = {
        "provider": tree.text("provider", "name"),
        "runtime": tree.text("provider", "runtime"),
        "stages": _stages(tree),
        "plugins": (modules or plugins).strings() if plugins else [],
        "functions": [f.describe() for f in functions],
        "resources": counts,
    }
    name = tree.text("service") or tree.text("service", "name") or folder.rsplit("/", 1)[-1]
    found.units.append(
        Unit("serverless-service", name, folder, path, ["serverless"],
             {k: v for k, v in detail.items() if v})
    )  # fmt: skip


def _typescript(found: Findings, files: SourceFiles, path: str, known: set[str]) -> None:
    """``serverless.ts``: the handlers are readable, which event belongs to which is not."""
    folder = folder_of(path)
    handlers: list[tuple[str, int]] = []
    name = folder.rsplit("/", 1)[-1]
    for number, line in enumerate(files.lines(path), start=1):
        if match := _TS_HANDLER.search(line):
            handlers.append((match.group(1), number))
        elif match := _TS_SERVICE.match(line):
            name = match.group(1)
    detail = {"config": "typescript", "handlers": [h for h, _ in handlers]}
    found.units.append(Unit("serverless-service", name, folder, path, ["serverless"], detail))
    if handlers:
        found.entry_points.append(
            EntryPoint("function", f"{len(handlers)} functions in serverless.ts", path,
                       handlers[0][1], "Events are written in TypeScript: open the file to see what sets each off.",
                       len(handlers), "event", "serverless")
        )  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    known = known_paths(files)
    for path in files.named(*NAMES):
        if path.lower().endswith(".ts"):
            _typescript(found, files, path, known)
        else:
            _service(found, files, path, known)
    return found


@resolver("serverless-handler")
def serverless_handler(index: RefIndex, origin: str, target: str) -> list[str]:
    """A handler string is relative to the folder of the service file."""
    return handler_files(index.all, folder_of(origin), target)


@resolver("serverless-file")
def serverless_file(index: RefIndex, origin: str, target: str) -> str | None:
    path = join_path(folder_of(origin), target)
    return path if index.exists(path) else None
