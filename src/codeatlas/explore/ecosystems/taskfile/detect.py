"""Task: one entry surface per Taskfile, which task waits on or calls which, and includes.

Reads block-style YAML by indentation: the top-level ``includes`` and ``tasks`` keys and, in
a task, ``deps``, ``cmds``, ``internal`` and ``requires``. Assumes Taskfile schema version 3.
Flow style past a one-line ``deps: [a, b]`` and templated names are left out.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, field

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, SourceFiles
from .. import resolver
from ..shared.script_paths import find_script, join

NAMES = ("taskfile.yml", "taskfile.yaml", "taskfile.dist.yml", "taskfile.dist.yaml")
#: How many task names an entry candidate spells out.
NAMED = 8

_KEY = re.compile(r"""^(\s*)(-\s+)?["']?([\w:.*/-]+)["']?\s*:(?:\s+(.*))?$""")
_ITEM = re.compile(r"""^\s*-\s+["']?([\w:.-]+)["']?\s*(?:#.*)?$""")
_CALL = re.compile(r"""^\s*(?:-\s+)?task:\s*["']?([\w:.-]+)""")
_SHELL_VAR = re.compile(r"\$\{?([A-Z][A-Z0-9_]+)")
_DECLARED = re.compile(r"^\s+([A-Z][A-Z0-9_]+)\s*:")
#: Set by the shell for every process.
_BUILT_IN = frozenset("PATH HOME PWD USER SHELL TERM LANG TMPDIR".split())


@dataclass
class Task:
    name: str
    line: int
    needs: list[str] = field(default_factory=list)
    internal: bool = False


@dataclass
class Taskfile:
    tasks: list[Task] = field(default_factory=list)
    #: Namespace to the path as written.
    includes: dict[str, str] = field(default_factory=dict)
    tasks_line: int = 1
    env: list[tuple[str, int]] = field(default_factory=list)


def is_taskfile(path: str) -> bool:
    return path.rsplit("/", 1)[-1].lower() in NAMES


def _plain(value: str | None) -> str:
    return (value or "").split(" #", 1)[0].strip().strip("\"'")


def _flow(value: str) -> list[str]:
    """The names of a one-line ``[a, b]`` list. Anything else gives nothing."""
    if not (value.startswith("[") and value.endswith("]")):
        return []
    return [
        w
        for part in value[1:-1].split(",")
        if (w := part.strip().strip("\"'")) and re.fullmatch(r"[\w:.-]+", w)
    ]


def read_taskfile(lines: list[str]) -> Taskfile:
    read = Taskfile()
    section, namespace, task = "", "", None
    task_indent = deps_indent = requires_indent = -1
    declared = {m.group(1) for line in lines if (m := _DECLARED.match(line))}
    env: dict[str, int] = {}
    for number, raw in enumerate(lines, start=1):
        text = raw.rstrip()
        if not text.strip() or text.lstrip().startswith("#"):
            continue
        indent = len(text) - len(text.lstrip())
        key = _KEY.match(text)
        if indent == 0:
            section = key.group(3) if key else ""
            task, task_indent = None, -1
            if section == "tasks":
                read.tasks_line = number
            continue
        if section == "includes" and key:
            value = _plain(key.group(4))
            if task_indent in (-1, indent):  # a namespace line
                task_indent, namespace = indent, key.group(3)
                if value:
                    read.includes[namespace] = value
            elif key.group(3) == "taskfile" and value:
                read.includes[namespace] = value
            continue
        if section != "tasks":
            continue
        if key and not key.group(2) and task_indent in (-1, indent):
            task_indent = indent
            task = Task(key.group(3), number)
            read.tasks.append(task)
            deps_indent = requires_indent = -1
            continue
        if task is None:
            continue
        if deps_indent >= indent and not text.lstrip().startswith("-"):
            deps_indent = -1
        if requires_indent >= indent:
            requires_indent = -1
        for name in _SHELL_VAR.findall(text):
            if name not in declared and name not in _BUILT_IN:
                env.setdefault(name, number)
        if call := _CALL.match(text):
            task.needs.append(call.group(1))
        elif key and key.group(3) == "deps":
            deps_indent = indent
            task.needs += _flow(_plain(key.group(4)))
        elif key and key.group(3) == "internal":
            task.internal = _plain(key.group(4)).lower() == "true"
        elif key and key.group(3) == "requires":
            requires_indent = indent
        elif requires_indent >= 0:
            names = (
                _flow(_plain(key.group(4)))
                if key
                else [m.group(1)]
                if (m := _ITEM.match(text))
                else []
            )
            for name in names:
                env.setdefault(
                    name, number
                )  # `requires: vars:`: the caller or the environment must set it
        elif deps_indent >= 0 and (item := _ITEM.match(text)):
            task.needs.append(item.group(1))
    for one in read.tasks:
        one.needs = list(dict.fromkeys(one.needs))
    read.env = sorted(env.items(), key=lambda pair: pair[1])
    return read


def include_target(exists: Callable[[str], bool], origin: str, written: str) -> str | None:
    """The Taskfile an ``includes:`` value means: the file, or the Taskfile in that folder."""
    if "{{" in written or "://" in written or written.startswith(("/", "~")):
        return None
    base = join(origin.rpartition("/")[0], written)
    if base is None:
        return None
    tries = [base] + [
        f"{base}/{name}" if base else name
        for name in (
            "Taskfile.yml",
            "Taskfile.yaml",
            "Taskfile.dist.yml",
            "Taskfile.dist.yaml",
            "taskfile.yml",
            "taskfile.yaml",
        )
    ]
    return next((p for p in tries if p and exists(p)), None)


def taskfiles(files: SourceFiles) -> dict[str, Taskfile]:
    """Every Taskfile by path: the ones named so, and the files they include, however named."""
    known = set(files.files)
    out: dict[str, Taskfile] = {}
    queue = [p for p in files.files if is_taskfile(p)]
    while queue:
        path = queue.pop()
        if path in out:
            continue
        out[path] = read_taskfile(files.lines(path))
        for written in out[path].includes.values():
            target = include_target(known.__contains__, path, written)
            if target and target.lower().endswith((".yml", ".yaml")):
                queue.append(target)
    return out


def _entry(path: str, read: Taskfile) -> EntryPoint:
    public = [t.name for t in read.tasks if not t.internal]
    listed = ", ".join(public[:NAMED]) + (
        f", +{len(public) - NAMED} more" if len(public) > NAMED else ""
    )
    default = "; bare `task` runs `default`" if "default" in public else ""
    notes = []
    if read.includes:
        notes.append("includes: " + ", ".join(read.includes))
    if len(public) < len(read.tasks):
        notes.append(f"{len(read.tasks) - len(public)} internal")
    return EntryPoint("task-pipeline", listed, path, read.tasks_line,
                      f"Someone or CI runs `task <name>`{default}.",
                      count=len(public), trigger_kind="person", detail="; ".join(notes) or None)  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path, read in sorted(taskfiles(files).items()):
        for task in read.tasks:
            for needed in task.needs:
                found.dependencies.append(
                    Dependency(f"{path}:{task.name}", needed, "task", path, task.line)
                )
        for name, number in read.env:
            found.literals.append(Literal("env", name, path, number))
        if is_taskfile(path) and any(not t.internal for t in read.tasks):
            found.entry_points.append(_entry(path, read))
    return found


def _known(index: RefIndex) -> dict[str, Taskfile]:
    if "taskfile" not in index.cache:
        index.cache["taskfile"] = taskfiles(index.files)
    return index.cache["taskfile"]


@resolver("taskfile-include")
def resolve_include(index: RefIndex, origin: str, target: str) -> str | None:
    read = _known(index).get(origin)
    if read is None or target not in read.includes.values():
        return None
    return include_target(index.exists, origin, target)


@resolver("taskfile-script")
def resolve_script(index: RefIndex, origin: str, target: str) -> str | None:
    """A script a task runs, for Taskfiles only. Other YAML belongs to other packs."""
    if origin not in _known(index):
        return None
    return find_script(index.exists, origin, target)
