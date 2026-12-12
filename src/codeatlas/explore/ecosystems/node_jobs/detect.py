"""Node jobs: BullMQ and Bull queues and workers, and the store they need.

What ``pack.toml`` cannot say. These rows run only in the packages whose ``package.json``
depends on a queue library, tests aside. A queue name is the only thing that ties the file
that adds a job to the file that works on it, often in another process, so every name is a
``queue`` literal at both ends.
"""

from __future__ import annotations

import re

from ...survey import Findings, Literal, Runtime, SourceFiles
from ..shared.node_packages import Row, bound_names, code_using, depending_on, entries, literals

QUEUES = ("bullmq", "bull")
SCHEDULERS = ("node-cron", "cron", "node-schedule")
DEPENDENCIES = QUEUES + SCHEDULERS

#: ``const emails = new Queue("emails")``, ``const q = new Bull<Job>(NAME, opts)``.
BINDING = re.compile(r"\b(\w+)\s*=\s*new\s+(?:Queue|Bull)\b")
#: A queue name: a quoted word, or a constant. A worker thread's script is left out:
#: ``new Worker("./task.js")`` by the characters allowed, ``new Worker(__filename)`` by name.
_QUOTED_NAME = r"['\"`]([\w:.-]+)['\"`]"
_ARGUMENT = rf"(?:<[^>]*>)?\(\s*(?:{_QUOTED_NAME}|((?!__filename\b)[A-Za-z_$][\w$.]*))\s*(?:,|\)|$)"
_CONSTANT = re.compile(
    r"""\b(?:const|let|var)\s+(\w+)(?:\s*:\s*string)?\s*=\s*['"`]([\w:.-]+)['"`]"""
)
_NAMED = re.compile(rf"\bnew\s+(Queue|Bull|Worker|QueueEvents|QueueScheduler){_ARGUMENT}")

#: Which end of the queue a constructor is. `QueueEvents` only listens in.
_ROLES = {"Queue": "producer", "Bull": "producer", "Worker": "consumer"}

QUEUE_ENTRIES: list[Row] = [
    # BullMQ: a Worker is constructed with the queue's name and the function that does the job.
    (rf"\bnew\s+Worker{_ARGUMENT}", "queue-worker", "A job is taken from the queue.", "event"),
    # Bull: the queue object itself is given the function, with `queue.process(...)`.
    (r"\b(?:{names})\.process\(", "queue-worker", "A job is taken from the queue.", "event"),
]
#: The name a job is added under: `emails.add("welcome", data)`, on a queue the file bound.
JOB_LITERALS = [(r"\b(?:{names})\.add(?:Bulk)?\(\s*['\"`]([\w:.-]+)['\"`]", "job", "producer")]


def _queue_names(files: SourceFiles, path: str) -> list[Literal]:
    """Queue names at ``new Queue(...)`` and ``new Worker(...)``, through a constant if need be."""
    lines = files.lines(path)
    constants = {m.group(1): m.group(2) for line in lines for m in _CONSTANT.finditer(line)}
    out: list[Literal] = []
    for number, line in enumerate(lines, start=1):
        for match in _NAMED.finditer(line):
            name = match.group(2) or constants.get(match.group(3) or "")
            if name:
                role = _ROLES.get(match.group(1))
                out.append(Literal("queue", name, path, number, role))
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in code_using(files, QUEUES):
        names = bound_names(files.lines(path), BINDING)
        found.entry_points.extend(entries(files, path, QUEUE_ENTRIES, names))
        found.literals.extend(_queue_names(files, path))
        found.literals.extend(literals(files, path, JOB_LITERALS, names))
    found.runtime.extend(_stores(files))
    return found


def _stores(files: SourceFiles) -> list[Runtime]:
    """BullMQ and Bull keep every queue in Redis, so the dependency proves the store."""
    out: list[Runtime] = []
    seen: set[str] = set()
    for library in QUEUES:
        for folder in depending_on(files, [library]):
            manifest = f"{folder}/package.json".lstrip("/")
            if manifest in seen:
                continue
            seen.add(manifest)
            lines = enumerate(files.lines(manifest), start=1)
            line = next((n for n, text in lines if f'"{library}"' in text), None)
            out.append(Runtime("datastore", "redis", manifest, line, {"needed_by": library}))
    return out
