"""Firebase: what ``firebase.json`` deploys, and what sets each Cloud Function off.

A function's trigger is written in code, as the call that wraps the handler
(``onRequest(...)``, ``onDocumentWritten("orders/{id}", ...)``), in both generations of the
Node SDK and in the Python SDK's decorators. Triggers are read only inside the functions
folders the config names, one line at a time: a trigger whose path is on the next line is
counted without its path.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, Runtime, SourceFiles, Unit
from .. import resolver
from ..shared.contract_files import folder_of, join_path
from ..shared.serverless_functions import Node, data_tree, strip_jsonc

_CODE = (".ts", ".js", ".mjs", ".cjs", ".mts", ".py")
_ARG = r"""\(\s*(?:\{[^}'"]*?(?:document|schedule|topic|ref|bucket)\s*:\s*|\w+\s*=\s*)?["'`]([^"'`]+)["'`]"""
#: ``(pattern, kind, label)``. Group 1, when there is one, is the path, schedule or topic.
#: Order matters: the first row that matches a line wins.
TRIGGERS: list[tuple[re.Pattern[str], str, str]] = [
    (re.compile(p), kind, label)
    for p, kind, label in [
        (r"\bonRequest\(|\bon_request\b", "http", "HTTP"),
        (r"\bonCall\(|\bon_call\b", "callable", "callable"),
        (r"\bonSchedule" + _ARG + r"|\bon_schedule" + _ARG + r"|\.schedule" + _ARG, "schedule", ""),
        (r"\bonMessagePublished" + _ARG + r"|\bon_message_published" + _ARG + r"|\.topic" + _ARG + r"\)\s*\.onPublish", "topic", "pubsub"),
        (r"\bonTaskDispatched\(|\bon_task_dispatched\b|\.taskQueue\(", "queue", "task queue"),
        (r"\bonDocument(?:Written|Created|Updated|Deleted)(?:WithAuthContext)?" + _ARG, "firestore", "firestore"),
        (r"\bon_document_(?:written|created|updated|deleted)" + _ARG, "firestore", "firestore"),
        (r"\.document" + _ARG + r"\)\s*\.on(?:Write|Create|Update|Delete)\b", "firestore", "firestore"),
        (r"\bonValue(?:Written|Created|Updated|Deleted)" + _ARG + r"|\.ref" + _ARG + r"\)\s*\.on(?:Write|Create|Update|Delete)\b", "database", "realtime database"),
        (r"\bonObject(?:Finalized|Archived|Deleted|MetadataUpdated)\(|\bon_object_\w+\b|\.object\(\)\s*\.on(?:Finalize|Archive|Delete|MetadataUpdate)\b", "bucket", "storage object"),
        (r"\bbeforeUser(?:Created|SignedIn)\(|\.user\(\)\s*\.(?:onCreate|onDelete|beforeCreate|beforeSignIn)\b", "auth", "auth user"),
        (r"\bonCustomEventPublished\(|\bonAlertPublished\(|\bonConfigUpdated\(|\bonTestMatrixCompleted\(", "other", "platform event"),
    ]
]  # fmt: skip
#: Trigger kind to ``(what, trigger_kind)``.
WHAT = {
    "http": ("http-routes", "request"), "callable": ("callable-functions", "request"),
    "schedule": ("schedule", "timer"), "topic": ("message-listener", "event"),
    "queue": ("queue-worker", "event"),
}  # fmt: skip
_EXPORT = re.compile(
    r"^\s*(?:export\s+(?:const|let|var|async\s+function|function)\s+(\w+)|exports\.(\w+)\s*=|def\s+(\w+)\s*\()"
)


@dataclass
class Trigger:
    kind: str
    label: str
    value: str
    path: str
    line: int
    name: str


def _config(files: SourceFiles, path: str) -> Node | None:
    text = files.text(path) or ""
    try:
        return data_tree(json.loads(strip_jsonc(text)), text)
    except ValueError:
        return None


def codebases(tree: Node, folder: str) -> list[tuple[str, str, Node]]:
    """``(source folder, codebase name, node)`` for each functions entry. Default source: `functions`."""
    node = tree.get("functions")
    if node is None:
        return []
    return [
        (
            join_path(folder, entry.text("source") or "functions"),
            entry.text("codebase") or "default",
            entry,
        )
        for entry in (node.seq or [node])
    ]


def _sources(files: SourceFiles, source: str) -> list[str]:
    """Code files of a functions folder. `lib/` is compiled output when `src/` exists beside it."""
    prefix = source + "/"
    mine = [
        p for p in files.with_suffix(*_CODE) if p.startswith(prefix) and "/node_modules/" not in p
    ]
    if any(p.startswith(prefix + "src/") for p in mine):
        mine = [p for p in mine if not p.startswith(prefix + "lib/")]
    return [
        p for p in mine if not re.search(r"\.(?:test|spec)\.\w+$|\.d\.ts$|(?:^|/)test_\w+\.py$", p)
    ]


def triggers_in(files: SourceFiles, path: str) -> list[Trigger]:
    """The function triggers of one file, each with the exported name nearest above it."""
    out: list[Trigger] = []
    name = ""
    pending: Trigger | None = None  # a Python decorator names its function on a later line
    for number, line in enumerate(files.lines(path), start=1):
        export = _EXPORT.match(line)
        if export:
            name = next(g for g in export.groups() if g)
            if pending and line.lstrip().startswith("def "):
                pending.name = name
            pending = None
        for pattern, kind, label in TRIGGERS:
            match = pattern.search(line)
            if match:
                value = next((g for g in match.groups() if g), "")
                trigger = Trigger(kind, label, value, path, number, name)
                pending = trigger if line.lstrip().startswith("@") else None
                out.append(trigger)
                break
    return out


def _literal(trigger: Trigger) -> Literal | None:
    if trigger.kind == "topic" and trigger.value:
        return Literal("topic", trigger.value, trigger.path, trigger.line, "consumer")
    if trigger.kind == "firestore" and trigger.value:
        collection = trigger.value.strip("/").split("/")[0]
        if re.fullmatch(r"[\w-]+", collection):
            return Literal("collection", collection, trigger.path, trigger.line, "consumer",
                           {"document": trigger.value})  # fmt: skip
    return None


def _emit(found: Findings, triggers: list[Trigger]) -> None:
    """One candidate per file and kind of trigger, with the first few functions named."""
    groups: dict[tuple[str, tuple[str, str]], list[Trigger]] = {}
    for trigger in triggers:
        groups.setdefault(
            (trigger.path, WHAT.get(trigger.kind, ("event-function", "event"))), []
        ).append(trigger)
        literal = _literal(trigger)
        if literal:
            found.literals.append(literal)
    for (path, (what, kind)), members in groups.items():
        shown = "; ".join(
            f"{t.name or 'function'}: {' '.join(x for x in (t.label, t.value) if x)}"
            for t in members[:4]
        )
        more = " ..." if len(members) > 4 else ""
        name = members[0].name if len(members) == 1 and members[0].name else path
        found.entry_points.append(
            EntryPoint(what, name, path, members[0].line, f"{shown}{more}.", len(members), kind, "firebase functions")
        )  # fmt: skip


def _functions(found: Findings, files: SourceFiles, tree: Node, folder: str) -> list[str]:
    names: list[str] = []
    for source, codebase, node in codebases(tree, folder):
        triggers = [t for path in _sources(files, source) for t in triggers_in(files, path)]
        if not triggers and not any(p.startswith(source + "/") for p in files.files):
            continue
        _emit(found, triggers)
        counts: dict[str, int] = {}
        for trigger in triggers:
            counts[trigger.kind] = counts.get(trigger.kind, 0) + 1
        detail = {"codebase": codebase, "runtime": node.text("runtime"), "triggers": counts}
        found.units.append(
            Unit("firebase-functions", codebase if codebase != "default" else source.rsplit("/", 1)[-1],
                 source, join_path(folder, "firebase.json"), ["firebase", "cloud-functions"],
                 {k: v for k, v in detail.items() if v})
        )  # fmt: skip
        names.append(source)
    return names


def _stores(found: Findings, path: str, tree: Node) -> None:
    """Products the config deploys rules for: proof that the project uses that store."""
    for key, engine, role in (
        ("firestore", "firestore", "database"),
        ("database", "firebase-realtime-database", "database"),
        ("storage", "cloud-storage", "object-store"),
        ("dataconnect", "firebase-data-connect", "database"),
    ):
        node = tree.get(key)
        if node is None:
            continue
        first = node.seq[0] if node.seq else node
        detail = {
            "engine": engine,
            "role": role,
            "rules": first.text("rules"),
            "indexes": first.text("indexes"),
        }
        found.runtime.append(
            Runtime("datastore", engine, path, node.line, {k: v for k, v in detail.items() if v})
        )


def _hosting(found: Findings, path: str, tree: Node) -> None:
    node = tree.get("hosting")
    for site in (node.seq or [node]) if node else []:
        rewrites = site.get("rewrites")
        targets: list[str] = []
        for rule in rewrites.seq if rewrites else []:
            source = rule.text("source") or rule.text("regex")
            function = rule.text("function") or rule.text("function", "functionId")
            run = rule.text("run", "serviceId")
            if source and (function or run):
                found.literals.append(Literal("route", source, path, rule.line))
                targets.append(
                    f"{source} -> {'function ' + function if function else 'Cloud Run ' + run}"
                )
        name = site.text("site") or site.text("target") or site.text("public") or "hosting"
        detail = {"public": site.text("public"), "rewrites": targets}
        found.runtime.append(
            Runtime(
                "endpoint",
                name,
                path,
                site.line,
                {"role": "static-hosting", **{k: v for k, v in detail.items() if v}},
            )
        )


def _aliases(files: SourceFiles, folder: str) -> list[str]:
    """Project aliases in `.firebaserc`: the environments `firebase use` switches between."""
    try:
        data = json.loads(files.text(join_path(folder, ".firebaserc")) or "")
    except ValueError:
        return []
    projects = data.get("projects") if isinstance(data, dict) else None
    return sorted(projects) if isinstance(projects, dict) else []


def _project(found: Findings, files: SourceFiles, path: str) -> None:
    tree = _config(files, path)
    if tree is None:
        return
    folder = folder_of(path)
    _stores(found, path, tree)
    _hosting(found, path, tree)
    emulators = tree.get("emulators")
    detail = {
        "products": sorted(k for k in tree.map if not k.startswith("$") and k != "emulators"),
        "functions": _functions(found, files, tree, folder),
        "aliases": _aliases(files, folder),
        "emulators": sorted(k for k, v in emulators.map.items() if v.map) if emulators else [],
    }
    name = folder.rsplit("/", 1)[-1] if folder != "." else files.root.name
    found.units.append(
        Unit(
            "firebase-project",
            name,
            folder,
            path,
            ["firebase"],
            {k: v for k, v in detail.items() if v},
        )
    )


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.named("firebase.json"):
        _project(found, files, path)
    return found


@resolver("firebase-function")
def firebase_function(index: RefIndex, origin: str, target: str) -> str | None:
    """The one file in this project's functions folders with a trigger exported as ``target``."""
    key = f"firebase-functions:{origin}"
    if key not in index.cache:
        tree = _config(index.files, origin) or Node()
        table: dict[str, set[str]] = {}
        for source, _, _ in codebases(tree, folder_of(origin)):
            for path in _sources(index.files, source):
                for trigger in triggers_in(index.files, path):
                    table.setdefault(trigger.name, set()).add(path)
        index.cache[key] = table
    hits = index.cache[key].get(target, set())
    return next(iter(hits)) if len(hits) == 1 else None


@resolver("firebase-path")
def firebase_path(index: RefIndex, origin: str, target: str) -> str | None:
    path = join_path(folder_of(origin), target)
    return path if index.exists(path) else None
