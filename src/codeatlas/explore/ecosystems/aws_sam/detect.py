"""AWS SAM: templates read as functions, events, APIs, state machines and resources.

A template is found by content, not by name: the Serverless transform makes it SAM,
``AWSTemplateFormatVersion`` or an ``AWS::`` resource type makes it plain
CloudFormation. Both are read the same way. Short-form intrinsics (``!Ref``,
``!GetAtt``) are read as text; ``!Sub`` and ``Fn::Join`` are not evaluated.
"""

from __future__ import annotations

import tomllib

from ...refs import RefIndex
from ...survey import Findings, Runtime, SourceFiles, Unit
from .. import resolver
from ..shared.contract_files import folder_of, head, join_path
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

TRANSFORM = "AWS::Serverless-2016-10-31"
_SUFFIXES = (".yaml", ".yml", ".json")
#: SAM event `Type` to the event kind and the property that names its source.
#: Types not listed (Cognito, IoTRule, AlexaSkill, CloudWatchLogs) are reported by their name.
EVENT_TYPES: dict[str, tuple[str, str]] = {
    "SQS": ("queue", "Queue"), "MQ": ("queue", "Broker"),
    "SNS": ("topic", "Topic"), "MSK": ("topic", "Topics"), "SelfManagedKafka": ("topic", "Topics"),
    "Kinesis": ("stream", "Stream"), "DynamoDB": ("stream", "Stream"),
    "EventBridgeRule": ("bus", "EventBusName"), "CloudWatchEvent": ("bus", "EventBusName"),
    "S3": ("bucket", "Bucket"),
}  # fmt: skip
_FUNCTION_TYPES = ("AWS::Serverless::Function", "AWS::Lambda::Function")


def template_kind(files: SourceFiles, path: str) -> str | None:
    """``sam``, ``cloudformation`` or None, from what the file says near its top."""
    if not path.lower().endswith(_SUFFIXES):
        return None
    if TRANSFORM in (files.text(path) or ""):
        return "sam"
    top = head(files, path)
    if "AWSTemplateFormatVersion" in top or ("Resources" in top and "Type: AWS::" in top):
        return "cloudformation"
    return None


def _event(name: str, node: Node, names: dict[str, str]) -> Event:
    kind = node.text("Type")
    props = node.get("Properties") or Node()
    if kind in ("Api", "HttpApi"):
        return http_event(props.text("Method"), props.text("Path"), node.line)
    if kind in ("Schedule", "ScheduleV2"):
        when = props.text("Schedule") or props.text("ScheduleExpression")
        return Event("schedule", when or "schedule", node.line)
    known = EVENT_TYPES.get(kind)
    if not known:
        return Event(kind or name, kind or name, node.line)
    family, key = known
    source = props.get(key)
    if source and source.seq:  # Kafka `Topics` is a list
        source = source.seq[0]
    shown, real = resource_name(source, names)
    literal_kind = {"queue": "queue", "topic": "topic", "bucket": "s3-bucket"}.get(family)
    if kind == "Kinesis":
        literal_kind = "topic"
    literal = (literal_kind, real) if real and literal_kind and kind != "MQ" else None
    return Event(family, f"{kind} {shown}".strip(), node.line, literal)


def _code_folder(folder: str, props: Node, defaults: Node | None) -> str:
    """Where the handler's code is: `CodeUri` (SAM), a local `Code` (packaged CFN), or Globals."""
    written = props.text("CodeUri") or props.text("Code")
    if not written and defaults:
        written = defaults.text("CodeUri")
    if not written or not plain(written) or written.startswith("s3:"):
        return folder
    return join_path(folder, written)


def read_functions(
    tree: Node, folder: str, known: set[str], names: dict[str, str]
) -> list[Function]:
    """Every Lambda function a template declares, with the events written beside it."""
    defaults = tree.get("Globals", "Function")
    out: list[Function] = []
    resources = tree.get("Resources")
    for logical, resource in (resources.map if resources else {}).items():
        if resource.text("Type") not in _FUNCTION_TYPES:
            continue
        props = resource.get("Properties") or Node()
        handler = props.text("Handler") or (defaults.text("Handler") if defaults else "")
        runtime = props.text("Runtime") or (defaults.text("Runtime") if defaults else "")
        base = _code_folder(folder, props, defaults)
        function = Function(logical, resource.line, handler, handler_files(known, base, handler),
                            runtime=runtime)  # fmt: skip
        events = props.get("Events")
        for name, node in (events.map if events else {}).items():
            function.events.append(_event(name, node, names))
        out.append(function)
    _mappings(resources, out, names)
    return out


def _mappings(resources: Node | None, functions: list[Function], names: dict[str, str]) -> None:
    """Plain CloudFormation wires a function in a resource of its own: an event source mapping."""
    by_name = {f.name: f for f in functions}
    types = {logical: r.text("Type") for logical, r in (resources.map if resources else {}).items()}
    for resource in (resources.map if resources else {}).values():
        if resource.text("Type") != "AWS::Lambda::EventSourceMapping":
            continue
        props = resource.get("Properties") or Node()
        function = by_name.get(resource_name(props.get("FunctionName"), {})[0])
        if function is None:
            continue
        source = props.get("EventSourceArn")
        logical = resource_name(source, {})[0]
        shown, real = resource_name(source, names)
        written = (source.value or "") if source else ""
        queue = types.get(logical) == "AWS::SQS::Queue" or ":sqs:" in written
        literal = ("queue", real) if real and queue else None
        function.events.append(
            Event("queue" if queue else "stream", f"event source {shown}", resource.line, literal)
        )


def _surfaces(found: Findings, path: str, tree: Node, names: dict[str, str]) -> list[Function]:
    """APIs and state machines: runtime rows, and the state machines' own triggers."""
    out: list[Function] = []
    resources = tree.get("Resources")
    for logical, resource in (resources.map if resources else {}).items():
        kind = resource.text("Type")
        props = resource.get("Properties") or Node()
        if kind in ("AWS::Serverless::Api", "AWS::Serverless::HttpApi"):
            detail = {"role": "api-gateway", "stage": props.text("StageName"),
                      "definition": props.text("DefinitionUri")}  # fmt: skip
            found.runtime.append(
                Runtime(
                    "endpoint",
                    logical,
                    path,
                    resource.line,
                    {k: v for k, v in detail.items() if v},
                )
            )
        elif kind in ("AWS::Serverless::StateMachine", "AWS::StepFunctions::StateMachine"):
            definition = props.text("DefinitionUri")
            found.runtime.append(
                Runtime("aws-state-machine", logical, path, resource.line,
                        {"definition": definition} if definition else {})
            )  # fmt: skip
            events = props.get("Events")
            if events and events.map:
                machine = Function(logical, resource.line, definition or "state machine")
                machine.events = [_event(n, node, names) for n, node in events.map.items()]
                out.append(machine)
    return out


def _environments(files: SourceFiles, folder: str) -> list[str]:
    """`samconfig.toml` beside the template: one table per deploy environment."""
    text = files.text(join_path(folder, "samconfig.toml"))
    try:
        data = tomllib.loads(text or "")
    except tomllib.TOMLDecodeError:
        return []
    return sorted(k for k, v in data.items() if isinstance(v, dict))


def _template(found: Findings, files: SourceFiles, path: str, kind: str, known: set[str]) -> None:
    tree = load_config(files, path)
    if tree is None or not tree.get("Resources"):
        return
    folder = folder_of(path)
    counts, names = cloudformation(found, path, tree.get("Resources"))
    functions = read_functions(tree, folder, known, names)
    emit_functions(found, path, functions + _surfaces(found, path, tree, names), "sam")
    detail = {
        "functions": [f.describe() for f in functions],
        "resources": counts,
        "environments": _environments(files, folder) if kind == "sam" else [],
    }
    detail = {k: v for k, v in detail.items() if v}
    name = folder.rsplit("/", 1)[-1] if folder != "." else files.root.name
    if kind == "sam":
        found.units.append(Unit("sam-application", name, folder, path, ["aws-sam"], detail))
    else:
        found.runtime.append(Runtime("aws-cloudformation-stack", path, path, 1, detail))


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    known = known_paths(files)
    for path in files.with_suffix(*_SUFFIXES):
        kind = template_kind(files, path)
        if kind:
            _template(found, files, path, kind, known)
    return found


def _handlers(index: RefIndex, origin: str) -> dict[str, list[str]]:
    """Handler string to files, for one template. Read once and kept in the index's cache."""
    key = f"sam-handlers:{origin}"
    if key not in index.cache:
        table: dict[str, list[str]] = {}
        tree = load_config(index.files, origin) if template_kind(index.files, origin) else None
        if tree:
            for function in read_functions(tree, folder_of(origin), index.all, {}):
                table.setdefault(function.handler, [])
                table[function.handler] += [
                    f for f in function.files if f not in table[function.handler]
                ]
        index.cache[key] = table
    return index.cache[key]


@resolver("sam-handler")
def sam_handler(index: RefIndex, origin: str, target: str) -> list[str]:
    return _handlers(index, origin).get(target, [])


@resolver("sam-path")
def sam_path(index: RefIndex, origin: str, target: str) -> str | None:
    if not template_kind(index.files, origin):
        return None
    path = join_path(folder_of(origin), target)
    return path if index.exists(path) else None
