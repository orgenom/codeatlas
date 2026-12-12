"""Celery: a unit per app, the name every task is registered under, and the broker a URL proves.

A broker or result backend that is a data store (``redis://``, ``db+postgresql://``) is the
``datastore`` pack's row, with ``detail.setting`` saying ``broker`` or ``backend``. Only a
URL that pack does not take (``amqp://``, ``sqs://``, ``rpc://``) becomes a row here.
"""

from __future__ import annotations

import re

from ...survey import Findings, Literal, Runtime, SourceFiles, Unit
from ..shared.datastores import claims
from ..shared.python_apps import label, unit_folder

_APP = re.compile(r"""^\s*(\w+)\s*=\s*(?:celery\.)?Celery\(\s*(?:["']([\w.\-]+)["'])?""")
_TASK = re.compile(r"^\s*@(?:\w+\.)?(?:task|shared_task)\b(.*)")
_NAME = re.compile(r"""\bname\s*=\s*["']([^"']+)["']""")
_DEF = re.compile(r"^\s*(?:async\s+)?def\s+(\w+)\(")
#: `broker="redis://..."`, `CELERY_BROKER_URL = "amqp://..."`, `result_backend = "db+postgresql://..."`.
_URL = re.compile(
    r"""(?<![a-z])(broker|backend)\w*\s*[=:]\s*["']((?:db\+)?([a-z][a-z0-9]*)(?:\+\w+)?://[^"']*)""",
    re.I,
)
#: How far below a decorator the ``def`` may be (stacked decorators, wrapped arguments).
REACH = 12


def _module(files: SourceFiles, path: str) -> str:
    """The dotted name Celery sees: the package chain, as far up as ``__init__.py`` files go."""
    parts = path[:-3].removesuffix("/__init__").split("/")
    start = len(parts) - 1
    while start > 0 and "/".join(parts[:start]) + "/__init__.py" in files.files:
        start -= 1
    return ".".join(parts[start:])


def _task_names(files: SourceFiles, path: str) -> list[Literal]:
    """One ``task-name`` per task: its ``name=`` if given, else ``module.function``."""
    out: list[Literal] = []
    lines = files.lines(path)
    for at, line in enumerate(lines):
        match = _TASK.match(line)
        if not match:
            continue
        head: list[str] = [match.group(1)]
        function = None
        for below in lines[at + 1 : at + 1 + REACH]:
            found = _DEF.match(below)
            if found:
                function = found.group(1)
                break
            head.append(below)
        named = _NAME.search(" ".join(head))
        if named:
            out.append(Literal("task-name", named.group(1), path, at + 1))
        elif function:
            out.append(Literal("task-name", f"{_module(files, path)}.{function}", path, at + 1))
    return out


def _brokers(files: SourceFiles, path: str) -> list[Runtime]:
    out: list[Runtime] = []
    for number, line in enumerate(files.lines(path), start=1):
        for role, url, scheme in _URL.findall(line):
            if claims(url):
                continue  # a data store: the datastore pack has the row
            kind = "broker" if role.lower() == "broker" else "datastore"
            detail = {
                "proof": "celery url",
                "role": "broker" if kind == "broker" else "result-backend",
            }
            out.append(Runtime(kind, scheme.lower(), path, number, detail))
    return out


def detect(files: SourceFiles) -> Findings:
    """The app refines the python project it is in; with no manifest it is a unit of its own."""
    found = Findings()
    for path in files.with_suffix(".py"):
        text = files.text(path) or ""
        if "Celery(" in text:
            folder = unit_folder(files, path)
            for number, line in enumerate(files.lines(path), start=1):
                match = _APP.match(line)
                if match:
                    name = match.group(2) or label(files, folder)
                    found.units.append(
                        Unit("celery-app", name, folder, path, ["python", "celery"],
                             {"object": match.group(1), "line": number}, refines=True)
                    )  # fmt: skip
        if "task" in text:
            found.literals.extend(_task_names(files, path))
        if "://" in text and ("broker" in text.lower() or "backend" in text.lower()):
            found.runtime.extend(_brokers(files, path))
    return found
