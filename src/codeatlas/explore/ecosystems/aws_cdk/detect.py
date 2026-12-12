"""AWS CDK: an app read at regex level, TypeScript/JavaScript and Python flavours.

``cdk.json`` gives the command that runs the app. Constructs are found in files that
import the CDK library: a Lambda function construct with the handler file its
properties name, the event sources attached to the variable that holds it, and the
constructs that prove a store. Nothing is evaluated: a path built from variables, a
construct created in a loop or wrapped in the team's own class is not seen.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, Runtime, SourceFiles, Unit
from .. import resolver
from ..shared.contract_files import folder_of, join_path
from ..shared.serverless_functions import (
    Event,
    Function,
    emit_functions,
    handler_files,
    known_paths,
)

_SUFFIXES = (".ts", ".js", ".mjs", ".py")
_IMPORTS = re.compile(
    r"""aws-cdk-lib|@aws-cdk/|\baws_cdk\b|\bfrom\s+constructs\b|['"]constructs['"]"""
)
#: `const fn = new lambda.Function(this, 'Id', {` and Python `fn = _lambda.Function(self, "Id",`.
_FUNCTION = re.compile(
    r"""(?:(?:const|let|var|this\.|self\.)\s*)?(?:(\w+)\s*(?::\s*[\w.]+\s*)?=\s*)?(?:new\s+)?(?:\w+\.)?"""
    r"""(Function|NodejsFunction|PythonFunction|GoFunction|RustFunction)\(\s*(?:this|self|scope)\s*,\s*["']([\w.-]+)["']"""
)
_STRING = re.compile(r"""["'`]([^"'`$]+)["'`]""")
_ENTRY = re.compile(r"\bentry\s*[:=]\s*(.+)$", re.MULTILINE)
_INDEX = re.compile(r"""\bindex\s*[:=]\s*["']([^"']+)["']""")
_HANDLER = re.compile(r"""\bhandler\s*[:=]\s*["']([^"']+)["']""")
_ASSET = re.compile(r"\b(?:fromAsset|from_asset)\(\s*(.+)$", re.MULTILINE)
_RUNTIME = re.compile(r"\bRuntime\.([A-Z][A-Z0-9_]+)")
#: How many lines after a construct's opening its properties are looked for.
_WINDOW = 25
#: What attaches a function to a trigger, with the variable in group `fn`, to the event kind.
#: `LambdaFunction(fn)` is an EventBridge rule target: a schedule only if the rule has one.
_WIRING: list[tuple[str, str, str]] = [
    (r"\b{fn}\.add_?[Ee]vent_?[Ss]ource\(\s*(?:new\s+)?(?:\w+\.)?Sqs", "queue", "SQS event source"),
    (r"\b{fn}\.add_?[Ee]vent_?[Ss]ource\(\s*(?:new\s+)?(?:\w+\.)?Sns", "topic", "SNS event source"),
    (r"\b{fn}\.add_?[Ee]vent_?[Ss]ource\(\s*(?:new\s+)?(?:\w+\.)?(?:Kinesis|Dynamo|ManagedKafka|SelfManagedKafka)", "stream", "stream event source"),
    (r"\b{fn}\.add_?[Ee]vent_?[Ss]ource\(\s*(?:new\s+)?(?:\w+\.)?S3", "bucket", "S3 event source"),
    (r"\bLambdaSubscription\(\s*(?:this\.|self\.)?{fn}\b", "topic", "SNS subscription"),
    (r"\bLambdaDestination\(\s*(?:this\.|self\.)?{fn}\b", "bucket", "S3 notification"),
    (r"""\b(?:Http)?LambdaIntegration\(\s*(?:["'][\w-]+["']\s*,\s*)?(?:this\.|self\.)?{fn}\b""", "http", "API Gateway integration"),
    (r"\bhandler\s*[:=]\s*(?:this\.|self\.)?{fn}\s*[,)}]", "http", "API Gateway proxy (LambdaRestApi)"),
    (r"\b{fn}\.add_?[Ff]unction_?[Uu]rl\(", "http", "function URL"),
    (r"\bLambdaFunction\(\s*(?:this\.|self\.)?{fn}\b", "rule", "EventBridge rule target"),
]  # fmt: skip
_SCHEDULE = re.compile(r"\bSchedule\.(?:rate|cron|expression)\(")
#: Constructs that prove a store: class name, what its module alias must contain, engine, role,
#: the property with its real name (camelCase, snake_case), and the literal kind for that name.
_STORES: list[tuple[str, str, str, str, str, str]] = [
    ("Table|TableV2", "dynamo|ddb", "dynamodb", "database", "table_?[Nn]ame", "table"),
    ("Queue", "sqs", "sqs", "queue", "queue_?[Nn]ame", "queue"),
    ("Topic", "sns", "sns", "topic", "topic_?[Nn]ame", "topic"),
    ("Bucket", "s3", "s3", "object-store", "bucket_?[Nn]ame", "s3-bucket"),
    ("Stream", "kinesis", "kinesis", "stream", "stream_?[Nn]ame", "topic"),
    ("DatabaseInstance|DatabaseCluster|ServerlessCluster", "rds", "rds", "database", "", ""),
    ("EventBus", "events", "eventbridge", "topic", "event_?[Bb]us_?[Nn]ame", "aws-event-bus"),
]  # fmt: skip


@dataclass
class Construct:
    """One Lambda function construct: its id, where it is, and the file its properties name."""

    ident: str
    kind: str
    line: int
    variable: str
    function: Function


def is_cdk(text: str) -> bool:
    return bool(_IMPORTS.search(text))


def _joined(expression: str) -> str:
    """The string literals of a path expression, joined: `path.join(__dirname, '..', 'src')`."""
    return "/".join(part.strip("/") or "/" for part in _STRING.findall(expression)).replace(
        "//", "/"
    )


def _locate(known: set[str], origin: str, root: str, written: str) -> str | None:
    """A path as a construct writes it: from the file's folder (`__dirname`), else the app root."""
    if not written:
        return None
    for base in (folder_of(origin), root):
        path = join_path(base, written)
        if path in known or any(p.startswith(path + "/") for p in known):
            return path
    return None


def _handler_file(
    known: set[str], origin: str, root: str, kind: str, block: str
) -> tuple[str, list[str]]:
    """``(handler as written, files)`` from the properties after a function construct."""
    entry = _ENTRY.search(block)
    handler = _HANDLER.search(block)
    name = handler.group(1) if handler else ""
    if kind == "Function":
        asset = _ASSET.search(block)
        base = (
            _locate(known, origin, root, _joined(asset.group(1).split(")")[0])) if asset else None
        )
        return name, handler_files(known, base, name) if base is not None else []
    where = _locate(known, origin, root, _joined(entry.group(1))) if entry else None
    if where is None:
        return name, []
    if where in known:
        return where, [where]
    index = _INDEX.search(block)
    defaults = (
        [index.group(1)]
        if index
        else ["index.py", "main.go", "index.ts", "index.js", "src/main.rs"]
    )
    return where, [p for p in (join_path(where, d) for d in defaults) if p in known][:1]


def _events(lines: list[str], variable: str, scheduled: bool) -> list[Event]:
    if not variable:
        return []
    out: list[Event] = []
    patterns = [(re.compile(p.replace("{fn}", re.escape(variable))), k, s) for p, k, s in _WIRING]
    for number, line in enumerate(lines, start=1):
        for pattern, kind, label in patterns:
            if pattern.search(line):
                if kind == "rule":
                    kind, label = (
                        ("schedule", "EventBridge schedule") if scheduled else ("bus", label)
                    )
                out.append(Event(kind, label, number))
    return out


def constructs(files: SourceFiles, path: str, known: set[str], root: str) -> list[Construct]:
    """The Lambda function constructs of one file. Empty unless it imports the CDK library."""
    text = files.text(path) or ""
    if not is_cdk(text):
        return []
    lines = text.splitlines()
    scheduled = bool(_SCHEDULE.search(text))
    out: list[Construct] = []
    for number, line in enumerate(lines, start=1):
        opened = line.rstrip().endswith("(") and number < len(lines)
        match = _FUNCTION.search(line.rstrip() + lines[number].strip() if opened else line)
        if not match:
            continue
        variable, kind, ident = match.group(1) or "", match.group(2), match.group(3)
        block = "\n".join(lines[number - 1 : number - 1 + _WINDOW])
        following = _FUNCTION.search(block, len(line) + (len(lines[number]) if opened else 0))
        if following:  # do not read the next construct's properties as this one's
            block = block[: following.start()]
        handler, targets = _handler_file(known, path, root, kind, block)
        runtime = _RUNTIME.search(block)
        function = Function(
            ident, number, handler, targets, runtime=runtime.group(1) if runtime else ""
        )
        function.events = _events(lines, variable, scheduled)
        out.append(Construct(ident, kind, number, variable, function))
    return out


def _stores(found: Findings, files: SourceFiles, path: str) -> None:
    """Constructs that prove a store or a queue, and the real name when one is spelled out."""
    lines = files.lines(path)
    for number, line in enumerate(lines, start=1):
        for classes, alias, engine, role, key, literal in _STORES:
            match = re.search(
                rf"""\b(\w+)\.(?:{classes})\(\s*(?:this|self|scope)\s*,\s*["']([\w.-]+)["']""", line
            )
            if not match or not re.search(alias, match.group(1), re.IGNORECASE):
                continue
            name = None
            if key:
                block = "\n".join(lines[number - 1 : number + 11])
                named = re.search(rf"""\b{key}\s*[:=]\s*["']([\w.-]+)["']""", block)
                name = named.group(1) if named else None
            found.runtime.append(
                Runtime("datastore", name or match.group(2), path, number,
                        {"engine": engine, "role": role, "construct": match.group(2)})
            )  # fmt: skip
            if name and literal:
                found.literals.append(Literal(literal, name, path, number))


def _app_file(known: set[str], root: str, command: str) -> str | None:
    """The source file the app command runs: the first word that is a file of this app."""
    for word in command.replace('"', " ").replace("'", " ").split():
        path = join_path(root, word)
        if path in known and path.lower().endswith(_SUFFIXES + (".go", ".java", ".cs")):
            return path
    return None


def _root(path: str, roots: list[str]) -> str | None:
    """The deepest folder holding a `cdk.json` that contains ``path``."""
    best = None
    for root in roots:
        inside = root == "." or path.startswith(root + "/")
        if inside and (best is None or len(root) > len(best)):
            best = root
    return best


def _roots(files: SourceFiles) -> list[str]:
    return [folder_of(p) for p in files.named("cdk.json")]


def _app(
    found: Findings, files: SourceFiles, manifest: str, known: set[str], stacks: list[str]
) -> None:
    root = folder_of(manifest)
    try:
        data = json.loads(files.text(manifest) or "")
    except ValueError:
        data = {}
    command = str(data.get("app", "")) if isinstance(data, dict) else ""
    entry = _app_file(known, root, command)
    name = root.rsplit("/", 1)[-1] if root != "." else files.root.name
    detail = {"app": command, "entry": entry, "stack_files": stacks}
    found.units.append(
        Unit("cdk-app", name, root, manifest, ["aws-cdk"], {k: v for k, v in detail.items() if v})
    )
    if command:
        found.entry_points.append(
            EntryPoint("program", name, entry or manifest, 1,
                       f"`cdk synth` or `cdk deploy` runs the app command: {command}",
                       trigger_kind="pipeline", detail="cdk app")
        )  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    known = known_paths(files)
    roots = _roots(files)
    stacks: dict[str, list[str]] = {root: [] for root in roots}
    for path in files.with_suffix(*_SUFFIXES):
        root = _root(path, roots)
        if root is None or "/node_modules/" in f"/{path}":
            continue
        found_here = constructs(files, path, known, root)
        if found_here:
            emit_functions(found, path, [c.function for c in found_here], "cdk")
        if is_cdk(files.text(path) or ""):
            _stores(found, files, path)
            if found_here or re.search(r"\bStack\b", files.text(path) or ""):
                stacks[root].append(path)
    for manifest in files.named("cdk.json"):
        _app(found, files, manifest, known, sorted(stacks[folder_of(manifest)]))
    return found


@resolver("cdk-function")
def cdk_function(index: RefIndex, origin: str, target: str) -> list[str]:
    """The handler file of the function construct with this id, in a file of a CDK app."""
    key = f"cdk-functions:{origin}"
    if key not in index.cache:
        root = _root(origin, index.cache.setdefault("cdk-roots", _roots(index.files)))
        found = constructs(index.files, origin, index.all, root) if root is not None else []
        index.cache[key] = {c.ident: c.function.files for c in found}
    return index.cache[key].get(target, [])
