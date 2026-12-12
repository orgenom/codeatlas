"""Dockerfiles: what each one builds, from what, and what it opens to the outside.

The ``docker`` pack names every ``Dockerfile`` as an image and reports each
``CMD`` and ``ENTRYPOINT`` line. That is misleading in a multi-stage file, where
only the last stage becomes the image. This pack reads the stages, so the survey
can say which start command is the real one.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, Runtime, SourceFiles
from .. import resolver
from ..shared.dockerfiles import image_name, is_dockerfile

_FROM = re.compile(r"^FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?", re.IGNORECASE)
_INSTRUCTION = re.compile(r"^([A-Za-z]+)\s+(.*)$")
_ASSIGN = re.compile(r"([A-Za-z_][A-Za-z0-9_]*)=")
_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*")


def _docker_reads(path: str) -> bool:
    """True for the names whose CMD and ENTRYPOINT the ``docker`` pack already reports."""
    base = path.rsplit("/", 1)[-1].lower()
    return base == "dockerfile" or base.startswith("dockerfile.")


@dataclass
class Stage:
    base: str
    name: str
    line: int
    #: ``(instruction, text, line)`` for CMD and ENTRYPOINT. The last of each wins.
    starts: list[tuple[str, str, int]] = field(default_factory=list)
    ports: list[tuple[str, int]] = field(default_factory=list)


def instructions(lines: list[str]) -> list[tuple[str, str, int]]:
    """``(INSTRUCTION, arguments, first line)`` with ``\\`` continuations joined."""
    out: list[tuple[str, str, int]] = []
    pending, start = "", 0
    for number, raw in enumerate(lines, start=1):
        text = raw.strip()
        if not text or text.startswith("#"):
            continue
        if not pending:
            start = number
        pending = (pending + " " + text.rstrip("\\").strip()).strip()
        if text.endswith("\\"):
            continue
        match = _INSTRUCTION.match(pending)
        if match:
            out.append((match.group(1).upper(), match.group(2).strip(), start))
        pending = ""
    return out


def _variables(arguments: str) -> list[str]:
    """Names in ``ENV A=1 B=2``, the older ``ENV A 1`` and ``ARG A=1``."""
    names = _ASSIGN.findall(arguments)
    if names:
        return names
    first = _NAME.match(arguments)
    return [first.group(0)] if first else []


def _read(found: Findings, files: SourceFiles, path: str) -> None:
    stages: list[Stage] = []
    for word, arguments, line in instructions(files.lines(path)):
        if word == "FROM" and (match := _FROM.match(f"FROM {arguments}")):
            stages.append(Stage(match.group(1), match.group(2) or "", line))
        elif word in ("ENV", "ARG"):
            kind = "env" if word == "ENV" else "build-arg"
            for name in _variables(arguments):
                found.literals.append(Literal(kind, name, path, line))
        elif not stages:
            continue
        elif word in ("CMD", "ENTRYPOINT"):
            stages[-1].starts.append((word, arguments, line))
        elif word == "EXPOSE":
            stages[-1].ports += [(p.split("/", 1)[0], line) for p in arguments.split()]
    if not stages:
        return
    _report(found, files, path, stages)


def _report(found: Findings, files: SourceFiles, path: str, stages: list[Stage]) -> None:
    names = {s.name.lower() for s in stages if s.name}
    final = stages[-1]
    for stage in stages:
        external = stage.base.lower() not in names and stage.base.lower() != "scratch"
        if external and "$" not in stage.base:  # `FROM ${BASE}` is decided at build time
            found.dependencies.append(Dependency(path, stage.base, "base-image", path, stage.line))
            found.literals.append(Literal("image", stage.base, path, stage.line))
    for port, line in final.ports:
        found.literals.append(Literal("port", port, path, line))
    start = {word: (text, line) for word, text, line in final.starts}
    detail: dict[str, object] = {"base": final.base}
    if len(stages) > 1:
        detail["stages"] = [s.name or str(i) for i, s in enumerate(stages)]
        detail["final_stage"] = final.name or str(len(stages) - 1)
        for index, stage in enumerate(stages):
            found.runtime.append(
                Runtime("dockerfile-stage", stage.name or str(index), path, stage.line,
                        {"base": stage.base, "final": stage is final})
            )  # fmt: skip
    if final.ports:
        detail["ports"] = [p for p, _ in final.ports]
    for word, (text, line) in start.items():
        detail[word.lower()] = text[:120]
        detail[f"{word.lower()}_line"] = line
    detail["folder"] = path.rpartition("/")[0] or "."
    # A runtime row, and not a build unit: the program inside the image already has a unit,
    # and the image is how that unit ships. One row per Dockerfile, named for the image.
    found.runtime.append(
        Runtime("image", image_name(path, files.root.name), path, final.line, detail)
    )
    if not _docker_reads(path):
        for word, (text, line) in start.items():
            found.entry_points.append(
                EntryPoint("container-start", text[:80], path, line, f"The container starts ({word}).",
                           trigger_kind="lifecycle")
            )  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.files:
        if is_dockerfile(path):
            _read(found, files, path)
    return found


def _sources(arguments: str) -> list[str]:
    """What a COPY or ADD line takes from the build context. Empty for ``--from=`` copies."""
    if arguments.startswith("["):  # JSON form: ["a", "b", "dest"]
        words = re.findall(r'"([^"]*)"', arguments)
    else:
        words = arguments.split()
        if any(w.startswith("--from=") for w in words):
            return []
        words = [w for w in words if not w.startswith("--")]
    return [w for w in words[:-1] if "*" not in w and "?" not in w and "://" not in w]


@resolver("dockerfile-copy")
def resolve_copy(index: RefIndex, origin: str, target: str) -> list[str] | None:
    """Files a Dockerfile copies in. The context is taken to be the Dockerfile's folder, else the root."""
    if not is_dockerfile(origin):
        return None
    folder = origin.rpartition("/")[0]
    out: list[str] = []
    for source in _sources(target.rstrip("\\").strip()):
        for base in dict.fromkeys((folder, "")):
            path = index.join(base, source)
            if index.exists(path):
                out.append(path)
                break
    return out or None
