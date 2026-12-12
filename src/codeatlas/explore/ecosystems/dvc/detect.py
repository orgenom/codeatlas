"""DVC: stages as runtime rows, the stage graph, pointer files, params and remotes.

``dvc.yaml`` lists stages. Each has a command, the files it reads (``deps``) and the files it
writes (``outs``, ``metrics``, ``plots``). DVC orders stages by those files alone: a stage
that reads what another writes runs after it. That graph is rebuilt here, as dependency rows.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, Runtime, SourceFiles
from .. import resolver
from ..shared.contract_files import ITEM, Item, folder_of, join_path, yaml_items
from ..shared.ml_python_paths import module_file

#: How many stage names an entry candidate spells out.
NAMED = 6
#: The most files one folder dependency becomes references to.
FOLDER_LIMIT = 200
_WRITES = ("outs", "metrics", "plots")
_REMOTE = re.compile(r"""^\s*\[\s*'?remote\s+"([^"]+)"\s*'?\]""")
_URL = re.compile(r"^\s*url\s*=\s*(\S+)")
_USERINFO = re.compile(r"(?<=://)[^/@]+@")


@dataclass
class Stage:
    name: str
    line: int
    cmd: list[str] = field(default_factory=list)
    wdir: str = ""
    #: ``(path from the source root, line)`` of each file read and written.
    deps: list[tuple[str, int]] = field(default_factory=list)
    outs: list[tuple[str, int]] = field(default_factory=list)
    #: ``key`` or ``file:key``.
    params: list[tuple[str, int]] = field(default_factory=list)


def _listed(item: Item, at: int) -> str | None:
    """The path of a list entry under a stage section: ``- a``, ``- a:`` or ``- path: a``."""
    rest = item.path[at:]
    if rest == (ITEM,):
        return item.value
    if len(rest) == 2 and rest[0] == ITEM:
        return item.value if rest[1] == "path" else (rest[1] if item.value is None else None)
    return None


def _param(item: Item, at: int) -> str | None:
    rest = item.path[at:]
    if rest == (ITEM,):
        return item.value
    if len(rest) == 3 and rest[:1] == (ITEM,) and rest[2] == ITEM and item.value:
        return f"{rest[1]}:{item.value}"  # `- cfg.yaml:` then `- train.lr` under it
    return None


def read_stages(lines: list[str], folder: str) -> list[Stage]:
    """The stages of one ``dvc.yaml``. ``foreach``/``matrix`` stages are read once, as written."""
    stages: dict[str, Stage] = {}
    raw: list[tuple[Stage, str, str, int]] = []
    for item in yaml_items(lines):
        if len(item.path) < 2 or item.path[0] != "stages":
            continue
        name = item.path[1]
        stage = stages.setdefault(name, Stage(name, item.line))
        rest = item.path[2:]
        if rest[:1] == ("do",):  # `foreach:` puts the stage body under `do:`
            rest = rest[1:]
        at = len(item.path) - len(rest) + 1
        section = rest[0] if rest else ""
        if section == "cmd" and item.value and len(rest) <= 2:
            stage.cmd.append(item.value)
        elif section == "wdir" and item.value and len(rest) == 1:
            stage.wdir = item.value
        elif section == "params":
            key = _param(item, at)
            if key:
                stage.params.append((key, item.line))
        elif section == "deps" or section in _WRITES:
            path = _listed(item, at)
            if path:
                raw.append((stage, "deps" if section == "deps" else "outs", path, item.line))
    for stage, section, path, line in raw:  # `wdir` may come after the lists it applies to
        base = join_path(folder, stage.wdir) if stage.wdir else folder
        getattr(stage, section).append((join_path(base, path), line))
    return list(stages.values())


def _pointer_outs(files: SourceFiles, path: str) -> list[tuple[str, int]]:
    """What a ``.dvc`` pointer file tracks: data added with ``dvc add`` or ``dvc import``."""
    out = []
    for item in yaml_items(files.lines(path)):
        if item.path == ("outs", ITEM, "path") and item.value:
            out.append((join_path(folder_of(path), item.value), item.line))
    return out


def _feeds(written: str, read: str) -> bool:
    """A file one side writes is the file, a parent folder or a child of what the other reads."""
    return written == read or read.startswith(written + "/") or written.startswith(read + "/")


def _remotes(files: SourceFiles) -> list[Runtime]:
    """Remote storage from ``.dvc/config``: the store the data really lives in."""
    out: list[Runtime] = []
    for path in files.files:
        if not path.endswith(".dvc/config"):
            continue
        name = None
        for number, line in enumerate(files.lines(path), start=1):
            section = _REMOTE.match(line)
            if section or line.lstrip().startswith("["):
                name = section.group(1) if section else None
                continue
            url = _URL.match(line)
            if name and url:
                address = _USERINFO.sub("", url.group(1))
                scheme = address.split("://", 1)[0] if "://" in address else "local"
                out.append(
                    Runtime("dvc-remote", name, path, number, {"url": address, "scheme": scheme})
                )
    return out


def _label(folder: str, stage: Stage) -> str:
    return stage.name if folder == "." else f"{folder}:{stage.name}"


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    known = set(files.files)
    producers: list[tuple[str, str, str]] = []  # (written path, who, dependency kind)
    # A pointer file sits beside its data, often in a folder another pack ignores as data.
    for path in sorted(p for p in {*files.files, *files.generated} if p.endswith(".dvc")):
        for tracked, line in _pointer_outs(files, path):
            found.literals.append(Literal("dvc-out", tracked, path, line, "producer"))
            producers.append((tracked, tracked, "dvc-data"))
    pipelines = [(p, read_stages(files.lines(p), folder_of(p))) for p in files.named("dvc.yaml")]
    for path, stages in pipelines:
        producers += [
            (out, _label(folder_of(path), s), "dvc-stage") for s in stages for out, _ in s.outs
        ]
    for path, stages in pipelines:
        folder = folder_of(path)
        if not stages:
            continue
        names = [s.name for s in stages]
        listed = ", ".join(names[:NAMED]) + (", ..." if len(names) > NAMED else "")
        found.entry_points.append(
            EntryPoint("task-pipeline", listed, path, stages[0].line,
                       "Someone or CI runs `dvc repro`: each stage whose deps or params changed runs "
                       "again, in the order the shared files give.",
                       count=len(names), trigger_kind="pipeline")
        )  # fmt: skip
        for stage in stages:
            label = _label(folder, stage)
            found.runtime.append(
                Runtime("dvc-stage", label, path, stage.line,
                        {"cmd": stage.cmd, "deps": [d for d, _ in stage.deps],
                         "outs": [o for o, _ in stage.outs], "params": [p for p, _ in stage.params]})
            )  # fmt: skip
            for out, line in stage.outs:
                found.literals.append(Literal("dvc-out", out, path, line, "producer"))
            for key, line in stage.params:
                found.literals.append(Literal("config-key", key, path, line, "consumer"))
            linked: set[tuple[str, str]] = set()
            for dep, line in stage.deps:
                if dep not in known and dep not in files.folders:  # source files are references
                    found.literals.append(Literal("dvc-dep", dep, path, line, "consumer"))
                for written, who, kind in producers:
                    if who != label and _feeds(written, dep) and (who, kind) not in linked:
                        linked.add((who, kind))
                        found.dependencies.append(Dependency(label, who, kind, path, line, dep))
    found.runtime.extend(_remotes(files))
    return found


def _wdirs(index: RefIndex, origin: str) -> list[str]:
    cache: dict[str, list[str]] = index.cache.setdefault("dvc", {})
    if origin not in cache:
        folder = folder_of(origin)
        stages = read_stages(index.files.lines(origin), folder)
        cache[origin] = sorted({join_path(folder, s.wdir) for s in stages if s.wdir})
    return cache[origin]


@resolver("dvc-path")
def dvc_path(index: RefIndex, origin: str, target: str) -> str | list[str] | None:
    """A path in ``dvc.yaml`` is relative to that file, or to the stage's ``wdir``."""
    folder = origin.rpartition("/")[0]
    for base in (folder, *_wdirs(index, origin)):
        path = index.join(base, target)
        if index.exists(path):
            return path
        if path and path in index.files.folders:
            inside = sorted(f for f in index.files.files if f.startswith(path + "/"))
            return inside[:FOLDER_LIMIT]
    return None


@resolver("dvc-module")
def dvc_module(index: RefIndex, origin: str, target: str) -> str | None:
    return module_file(index, origin, target)


@resolver("dvc-params")
def dvc_params(index: RefIndex, origin: str, target: str) -> str | None:
    path = index.join(origin.rpartition("/")[0], "params.yaml")
    return path if index.exists(path) else None
