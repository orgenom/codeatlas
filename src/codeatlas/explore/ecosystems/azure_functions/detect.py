"""Azure Functions: the function app as a unit, and triggers written in ``function.json``.

Newer programming models write the trigger in code, and the table rows of the pack find
those. The first model gives each function a folder holding ``function.json``, whose
``bindings`` list says what starts it and what it reads and writes.
"""

from __future__ import annotations

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, SourceFiles, Unit
from .. import resolver
from ..shared.contract_files import folder_of, join_path
from ..shared.serverless_functions import Node, load_config

#: Trigger binding type to ``(what, trigger_kind, property with its name, literal kind)``.
BINDINGS: dict[str, tuple[str, str, str, str]] = {
    "httpTrigger": ("http-routes", "request", "route", "route"),
    "timerTrigger": ("schedule", "timer", "schedule", ""),
    "queueTrigger": ("queue-worker", "event", "queueName", "queue"),
    "serviceBusTrigger": ("queue-worker", "event", "queueName", "queue"),
    "rabbitMQTrigger": ("queue-worker", "event", "queueName", "queue"),
    "eventHubTrigger": ("message-listener", "event", "eventHubName", "topic"),
    "eventGridTrigger": ("message-listener", "event", "", ""),
    "kafkaTrigger": ("message-listener", "event", "topic", "topic"),
    "blobTrigger": ("event-function", "event", "path", ""),
    "cosmosDBTrigger": ("event-function", "event", "collectionName", "collection"),
}
_DEFAULTS = ("index.js", "index.mjs", "index.ts", "__init__.py", "run.csx", "run.ps1", "run.py")


def _script(known: set[str], manifest: str, tree: Node | None) -> str | None:
    folder = folder_of(manifest)
    written = tree.text("scriptFile") if tree else ""
    tries = [written] if written else list(_DEFAULTS)
    return next((p for p in (join_path(folder, t) for t in tries) if p in known), None)


def _function(found: Findings, files: SourceFiles, manifest: str, known: set[str]) -> bool:
    tree = load_config(files, manifest)
    bindings = tree.get("bindings") if tree else None
    name = folder_of(manifest).rsplit("/", 1)[-1]
    for binding in bindings.seq if bindings else []:
        known_kind = BINDINGS.get(binding.text("type"))
        if not known_kind:
            continue
        what, kind, key, literal = known_kind
        value = binding.text(key) if key else ""
        if binding.text("type") == "serviceBusTrigger" and binding.text("topicName"):
            what, value, literal = "message-listener", binding.text("topicName"), "topic"
        if value and literal and "%" not in value:
            role = None if literal == "route" else "consumer"
            found.literals.append(Literal(literal, value, manifest, binding.line, role))
        target = _script(known, manifest, tree) or "the script beside it"
        found.entry_points.append(
            EntryPoint(what, name, manifest, binding.line,
                       f"{binding.text('type')} {value}".strip() + f" -> {target}.", 1, kind, "azure function.json")
        )  # fmt: skip
        return True
    return False


def _app(found: Findings, files: SourceFiles, host: str, known: set[str]) -> None:
    folder = folder_of(host)
    prefix = "" if folder == "." else folder + "/"
    tree = load_config(files, host) or Node()
    manifests = [
        p
        for p in files.named("function.json")
        if p.startswith(prefix) and p.count("/") == prefix.count("/") + 1
    ]
    declared = sum(_function(found, files, manifest, known) for manifest in manifests)
    route_prefix = tree.get("extensions", "http", "routePrefix")
    if route_prefix is not None:
        found.literals.append(
            Literal(
                "route-prefix", "/" + (route_prefix.value or "").strip("/"), host, route_prefix.line
            )
        )
    detail = {
        "model": "function.json" if manifests else "triggers in code",
        "function_json": declared,
        "extension_bundle": tree.text("extensionBundle", "id"),
    }
    name = folder.rsplit("/", 1)[-1] if folder != "." else files.root.name
    found.units.append(
        Unit(
            "azure-function-app",
            name,
            folder,
            host,
            ["azure-functions"],
            {k: v for k, v in detail.items() if v},
        )
    )


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    known = set(files.files) | set(files.all_files)
    for host in files.named("host.json"):
        if '"version"' in (files.text(host) or ""):
            _app(found, files, host, known)
    return found


@resolver("azure-script")
def azure_script(index: RefIndex, origin: str, target: str) -> str | None:
    """The script of a function folder: `scriptFile`, or the runtime's default beside the file."""
    if target == "bindings":
        tree = load_config(index.files, origin)
        if tree and tree.text("scriptFile"):
            return None  # the `scriptFile` row answers
        return _script(index.all, origin, None)
    path = join_path(folder_of(origin), target)
    return path if index.exists(path) else None
