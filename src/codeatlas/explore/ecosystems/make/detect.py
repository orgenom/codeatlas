"""Make: one entry surface per makefile, target prerequisites, and environment names.

Not a make parser. It reads rule lines (``target: prerequisites``), ``.PHONY``,
``.DEFAULT_GOAL`` and ``include``, joins lines ending in a backslash, and expands nothing:
a target or path spelled with ``$(VAR)`` or ``%`` is left out.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from fnmatch import fnmatchcase

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, SourceFiles
from .. import resolver
from ..shared.script_paths import find_script, join

#: The names make looks for, in its own order.
NAMES = ("gnumakefile", "makefile")
#: How many target names an entry candidate spells out.
NAMED = 8

_RULE = re.compile(r"^([^\s#:=][^#:=]*?)\s*::?(?![=:])([^#=]*)$")
_ASSIGN = re.compile(r"^\s*(?:export\s+|override\s+)*([\w.-]+)\s*(\?|:{1,3}|\+|!)?=")
_INCLUDE = re.compile(r"^\s*(?:-|s)?include\s+([^#]+)")
_DEFAULT = re.compile(r"^\s*\.DEFAULT_GOAL\s*:?=\s*([\w./-]+)")
_IFDEF = re.compile(r"^\s*ifn?def\s+([A-Z][A-Z0-9_]+)\b|\$\(origin\s+([A-Z][A-Z0-9_]+)\)")
#: ``$$NAME`` in a recipe is the shell reading its environment (make has turned ``$$`` into ``$``).
_SHELL_VAR = re.compile(r"\$\$\{?([A-Z][A-Z0-9_]+)")
_SHELL_SET = re.compile(
    r"(?:^|[\s;(&|])(?:export\s+)?([A-Z][A-Z0-9_]+)=|\bfor\s+([A-Z][A-Z0-9_]+)\s+in\b"
)
_VAR_PREFIX = re.compile(r"^(?:\$\([^()]*\)|\$\{[^}]*\})/?")
#: Set by the shell or by make for every run.
_BUILT_IN = frozenset("PATH HOME PWD USER SHELL TERM LANG TMPDIR MAKE MAKEFLAGS CURDIR".split())


def is_makefile(path: str) -> bool:
    """A file make reads by itself when run in its folder."""
    return path.rsplit("/", 1)[-1].lower() in NAMES


def reads_as_makefile(path: str) -> bool:
    """Also fragments (``*.mk``) and variants (``Makefile.dev``). Not automake's inputs."""
    base = path.rsplit("/", 1)[-1].lower()
    if base in ("makefile.am", "makefile.in"):
        return False
    return base in NAMES or base.endswith(".mk") or base.startswith("makefile.")


@dataclass
class Makefile:
    """What one makefile says, as written."""

    #: Target to the line of its first rule. Pattern rules and special targets are left out.
    targets: dict[str, int] = field(default_factory=dict)
    #: Target to its prerequisites, as written (files and targets alike).
    needs: dict[str, list[str]] = field(default_factory=dict)
    phony: list[str] = field(default_factory=list)
    default: str | None = None
    includes: list[str] = field(default_factory=list)
    #: ``(name, line)`` of environment names read, once per name.
    env: list[tuple[str, int]] = field(default_factory=list)


def logical_lines(lines: list[str]) -> list[tuple[int, str]]:
    """Lines with backslash continuations joined, each with the number of its first line."""
    out: list[tuple[int, str]] = []
    pending: tuple[int, str] | None = None
    for number, line in enumerate(lines, start=1):
        start, text = pending or (number, "")
        text += line.rstrip("\\") if pending is None else " " + line.strip().rstrip("\\")
        if line.endswith("\\"):
            pending = (start, text)
        else:
            out.append((start, text))
            pending = None
    if pending:
        out.append(pending)
    return out


def _rule(read: Makefile, match: re.Match[str], number: int) -> None:
    names = match.group(1).split()
    needs = [n for n in match.group(2).replace("|", " ").split() if "$" not in n and "%" not in n]
    if names == [".PHONY"]:
        read.phony += [n for n in needs if n not in read.phony]
        return
    for name in names:
        if name.startswith(".") or "%" in name or "$" in name:
            continue  # special targets, pattern rules, computed names
        read.targets.setdefault(name, number)
        known = read.needs.setdefault(name, [])
        known += [n for n in needs if n not in known]


def read_makefile(lines: list[str]) -> Makefile:
    read = Makefile()
    env: dict[str, int] = {}
    assigned: set[str] = set()
    shell_set: set[str] = set()
    uses: list[tuple[str, int]] = []
    for number, line in logical_lines(lines):
        if line.startswith("\t"):  # a recipe line: shell, not make
            shell_set.update(a or b for a, b in _SHELL_SET.findall(line))
            uses += [(name, number) for name in _SHELL_VAR.findall(line)]
            continue
        line = line.split("#", 1)[0].rstrip()  # rough: `\#` in a value is cut too
        if not line.strip():
            continue
        if match := _DEFAULT.match(line):
            read.default = match.group(1)
        elif match := _INCLUDE.match(line):
            read.includes += match.group(1).split()
        elif match := _ASSIGN.match(line):
            name, operator = match.group(1), match.group(2)
            if operator == "?" and name.isupper():
                env.setdefault(name, number)  # `NAME ?= x`: the environment wins if it has one
            elif operator != "?":
                assigned.add(name)
        elif match := _RULE.match(line):
            _rule(read, match, number)
        for a, b in _IFDEF.findall(line):
            uses.append((a or b, -number))  # negative: a make-level test, not a shell read
    for name, number in uses:
        local = assigned if number < 0 else shell_set
        if name not in local and name not in _BUILT_IN:
            env.setdefault(name, abs(number))
    read.env = sorted(env.items(), key=lambda item: item[1])
    return read


def included(
    exists: Callable[[str], bool], origin: str, written: list[str], all_files: list[str]
) -> list[str]:
    """The files an ``include`` line names that exist. Globs are matched against the source."""
    out: list[str] = []
    for word in written:
        rest = _VAR_PREFIX.sub("", word.strip("\"'"))
        if "$" in rest:
            continue
        if any(c in rest for c in "*?["):
            folder = origin.rpartition("/")[0]
            pattern = join(folder, rest)
            out += [
                f
                for f in all_files
                if pattern and fnmatchcase(f, pattern) and f.count("/") == pattern.count("/")
            ]
        else:
            target = find_script(exists, origin, rest)
            if target:
                out.append(target)
    return [p for p in dict.fromkeys(out) if p != origin]


def _listed(read: Makefile, extra: int) -> str:
    """Target names worth spelling out: the phony ones first, as they are the commands."""
    names = [n for n in read.phony if n in read.targets] or list(read.targets)
    more = len(read.targets) - len(names[:NAMED])
    text = ", ".join(names[:NAMED]) + (f", +{more} more" if more > 0 else "")
    return text + (f" (+{extra} from included files)" if extra else "")


def _entry(path: str, read: Makefile, extra: int) -> EntryPoint:
    default = read.default or next(iter(read.targets))
    detail = f"default goal: {default}"
    if read.phony:
        detail += (
            "; .PHONY: "
            + ", ".join(read.phony[:NAMED])
            + (", ..." if len(read.phony) > NAMED else "")
        )
    folder = path.rpartition("/")[0]
    where = f" in {folder}/" if folder else ""
    return EntryPoint("task-pipeline", _listed(read, extra), path, min(read.targets.values()),
                      f"Someone or CI runs `make <target>`{where}; bare `make` builds `{default}`.",
                      count=len(read.targets) + extra, trigger_kind="person", detail=detail)  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    known = set(files.files)
    cache: dict[str, Makefile] = {}

    def read(path: str) -> Makefile:
        if path not in cache:
            cache[path] = read_makefile(files.lines(path))
        return cache[path]

    for path in files.files:
        if not reads_as_makefile(path):
            continue
        made = read(path)
        for name, number in made.env:
            found.literals.append(Literal("env", name, path, number))
        targets = set(made.targets)
        extra = 0
        for other in included(known.__contains__, path, made.includes, files.files):
            theirs = set(read(other).targets) - targets
            extra += len(theirs)
            targets |= theirs
        for name, needs in made.needs.items():
            for needed in needs:
                if needed in targets and needed != name:  # a file prerequisite is not a task
                    found.dependencies.append(
                        Dependency(f"{path}:{name}", needed, "task", path, made.targets[name])
                    )
        if is_makefile(path) and made.targets:
            found.entry_points.append(_entry(path, made, extra))
    return found


@resolver("make-include")
def resolve_include(index: RefIndex, origin: str, target: str) -> list[str]:
    return included(index.exists, origin, target.split(), sorted(index.all))


@resolver("make-dir")
def resolve_dir(index: RefIndex, origin: str, target: str) -> str | None:
    """``$(MAKE) -C dir``: that folder's makefile, in the order make looks for one."""
    rest = _VAR_PREFIX.sub("", target.strip("\"'")).rstrip("/")
    if not rest or "$" in rest or rest.startswith("/"):
        return None
    base = join(origin.rpartition("/")[0], rest)
    if base is None:
        return None
    for name in ("GNUmakefile", "makefile", "Makefile"):
        path = f"{base}/{name}" if base else name
        if index.exists(path):
            return path
    return None
