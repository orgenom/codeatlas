"""Shell scripts: the ones meant to be run, and the names they take from the environment.

A repository holds scripts that people and pipelines start, and scripts that only other
scripts source. Nothing in one line tells them apart, so this module weighs the proof:
the folder, the shebang and executable bit, and whether a runner or CI file names the file.

Turning a script named on a line into a path is shared with the task runner packs: it
lives in ``shared/script_paths.py``.
"""

from __future__ import annotations

import os
import re
import subprocess
from collections.abc import Callable
from functools import cache
from pathlib import Path

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, SourceFiles
from .. import resolver
from ..shared.script_paths import SCRIPT_EXT, TOKEN, find_script

SHELL = (".sh", ".bash", ".zsh")
POWERSHELL = (".ps1", ".psm1")
BATCH = (".bat", ".cmd")
SUFFIXES = SHELL + POWERSHELL + BATCH
#: Folders whose scripts are there to be run.
RUN_FOLDERS = {"scripts", "script", "bin"}

_SOURCE = re.compile(r"""^\s*(?:source|\.)\s+(.+?)\s*(?:$|;|&&|\|\||\s#)""")
_SHEBANG = re.compile(r"^#!.*\b(?:sh|bash|zsh|dash|ksh|pwsh)\b")

#: Files a person starts tasks from. A script they name is one a person is meant to run.
_RUNNERS = re.compile(
    r"(?:^|/)(?:makefile|gnumakefile|[^/]*\.mk|\.?justfile|[^/]*\.just|taskfile(?:\.dist)?\.ya?ml"
    r"|package\.json|pyproject\.toml|tox\.ini|noxfile\.py|procfile|mise\.toml|\.mise\.toml)$"
)
#: Files a pipeline reads. A script only they name is a pipeline's.
_CI = re.compile(
    r"^\.github/workflows/[^/]+\.ya?ml$|(?:^|/)action\.ya?ml$|(?:^|/)\.gitlab-ci\.yml$"
    r"|(?:^|/)jenkinsfile[^/]*$|(?:^|/)azure-pipelines[^/]*\.ya?ml$|^\.circleci/config\.yml$"
    r"|(?:^|/)bitbucket-pipelines\.yml$"
)

_DEFAULTED = re.compile(r"\$\{([A-Z][A-Z0-9_]+):?[-?=]")
_USED = re.compile(r"\$\{?([A-Z][A-Z0-9_]+)")
_ASSIGNED = re.compile(
    r"(?:^|[\s;(&|])(?:(?:export|local|readonly|declare|typeset)\s+(?:-\w+\s+)*)?([A-Z][A-Z0-9_]+)\+?="
    r"|\b(?:read|for|getopts\s+\S+)\s+(?:-\w+\s+)*([A-Z][A-Z0-9_]+)\b"
)
_PS_ENV = re.compile(r"\$env:([A-Za-z_]\w*)", re.IGNORECASE)
_BATCH_ENV = re.compile(r"\bif\s+(?:not\s+)?defined\s+([A-Za-z_]\w*)", re.IGNORECASE)
#: Set by the shell or the operating system for every process. They tie the script to nothing.
_BUILT_IN = frozenset(
    "PATH HOME PWD OLDPWD USER SHELL TERM LANG IFS UID EUID HOSTNAME RANDOM LINENO SECONDS "
    "BASH_SOURCE BASH_VERSION BASH_REMATCH FUNCNAME PIPESTATUS OPTARG OPTIND REPLY TMPDIR "
    "ZSH_VERSION PS1 PS4 EDITOR LC_ALL TEMP TMP USERPROFILE APPDATA PSSCRIPTROOT "
    "PROGRAMFILES SYSTEMROOT COMPUTERNAME USERNAME ERRORLEVEL".split()
)


@resolver("shell-source")
def resolve_source(index: RefIndex, origin: str, target: str) -> str | None:
    """A sourced file with no script extension. The ``script-path`` row has the others."""
    if re.search(rf"\.(?:{SCRIPT_EXT})$", target):
        return None
    return find_script(index.exists, origin, target)


def _is_comment(path: str, line: str) -> bool:
    text = line.lstrip().lower()
    if path.lower().endswith(BATCH):
        return text.startswith(("rem ", "@rem ", "::"))
    return text.startswith("#")


def env_reads(
    path: str, lines: list[str], also_assigned: frozenset[str] = frozenset()
) -> list[tuple[str, int]]:
    """``(name, line)`` for each environment name a script reads, once per name.

    Shell: ``${NAME:-default}`` and its relatives always count, since the script itself says
    the value may come from outside. A bare ``$NAME`` counts only when the file (and the files
    it sources, ``also_assigned``) never assigns it. Lower-case names are the script's own.
    """
    low = path.lower()
    seen: dict[str, int] = {}
    if low.endswith(POWERSHELL) or low.endswith(BATCH):
        pattern = _PS_ENV if low.endswith(POWERSHELL) else _BATCH_ENV
        for number, line in enumerate(lines, start=1):
            if not _is_comment(path, line):
                for name in pattern.findall(line):
                    if name.upper() not in _BUILT_IN:
                        seen.setdefault(name, number)
        return list(seen.items())
    assigned = set(also_assigned) | assigned_names(lines)
    for number, line in enumerate(lines, start=1):
        if _is_comment(path, line):
            continue
        defaulted = set(_DEFAULTED.findall(line))
        for name in _USED.findall(line):
            if name not in _BUILT_IN and (name in defaulted or name not in assigned):
                seen.setdefault(name, number)
    return list(seen.items())


def assigned_names(lines: list[str]) -> set[str]:
    """Upper-case names a shell file sets itself: ``X=``, ``export X=``, ``read X``, ``for X in``."""
    return {a or b for line in lines for a, b in _ASSIGNED.findall(line)}


def _sourced(
    files: SourceFiles, scripts: list[str], exists: Callable[[str], bool]
) -> dict[str, list[str]]:
    """Script to the files it sources."""
    out: dict[str, list[str]] = {}
    for path in scripts:
        if path.lower().endswith(BATCH):
            continue  # batch has no sourcing
        for line in files.lines(path):
            match = _SOURCE.match(line)
            target = find_script(exists, path, match.group(1)) if match else None
            if target and target != path:
                out.setdefault(path, []).append(target)
    return out


def _named_by(
    files: SourceFiles, exists: Callable[[str], bool]
) -> tuple[dict[str, list[str]], dict[str, list[str]]]:
    """Script to the runner files that name it, and to the CI files that name it."""
    runners: dict[str, list[str]] = {}
    pipelines: dict[str, list[str]] = {}
    for path in files.files:
        low = path.lower()
        into = runners if _RUNNERS.search(low) else pipelines if _CI.search(low) else None
        if into is None:
            continue
        for line in files.lines(path):
            for written in TOKEN.findall(line):
                target = find_script(exists, path, written)
                if target and path not in into.setdefault(target, []):
                    into[target].append(path)
    return runners, pipelines


def _executable(files: SourceFiles, path: str) -> bool:
    """Whether the file has its executable bit.

    Windows file systems keep no such bit, so there the mode git recorded (100755) is the
    proof instead, when the folder is a git checkout.
    """
    if os.name == "nt":
        return path in _git_executables(files.root)
    try:
        return bool((files.root / path).stat().st_mode & 0o111)
    except OSError:
        return False


@cache
def _git_executables(root: Path) -> frozenset[str]:
    """Paths, relative to ``root``, that git's index records as executable."""
    try:
        done = subprocess.run(
            ["git", "-C", str(root), "ls-files", "-s", "--full-name", "."],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=True,
        )
        prefix = subprocess.run(
            ["git", "-C", str(root), "rev-parse", "--show-prefix"],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return frozenset()
    out = set()
    for line in done.stdout.splitlines():
        meta, _, name = line.partition("\t")
        if meta.startswith("100755") and name.startswith(prefix):
            out.add(name[len(prefix) :])
    return frozenset(out)


def _candidates(files: SourceFiles) -> list[str]:
    """Script files, and files with no extension in a run folder (``bin/setup``)."""
    out = []
    for path in files.files:
        parts = path.split("/")
        if path.lower().endswith(SUFFIXES) or (
            "." not in parts[-1] and RUN_FOLDERS & set(parts[:-1])
        ):
            out.append(path)
    return out


def _entry(path: str, proof: list[str], runners: list[str], pipelines: list[str]) -> EntryPoint:
    named = runners + pipelines
    if named:
        proof.append("named by " + ", ".join(named[:3]) + (", ..." if len(named) > 3 else ""))
    by_pipeline = bool(pipelines) and not runners
    who = "A pipeline runs the script" if by_pipeline else "Someone runs the script"
    return EntryPoint("script", path, path, 1, f"{who}. Proof: {'; '.join(proof)}.",
                      trigger_kind="pipeline" if by_pipeline else "person")  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    known = set(files.files)
    scripts = _candidates(files)
    if not scripts:
        return found
    sources = _sourced(files, scripts, known.__contains__)
    libraries = {target for targets in sources.values() for target in targets}
    runners, pipelines = _named_by(files, known.__contains__)
    for path in scripts:
        lines = files.lines(path)
        shebang = bool(lines and _SHEBANG.match(lines[0]))
        if not path.lower().endswith(SUFFIXES) and not shebang:
            continue  # a file with no extension is a script only if its first line says so
        also = frozenset(n for s in sources.get(path, []) for n in assigned_names(files.lines(s)))
        for name, number in env_reads(path, lines, also):
            found.literals.append(Literal("env", name, path, number))
        named = path in runners or path in pipelines
        executable = _executable(files, path)
        if path in libraries and not named and not executable:
            continue  # only ever sourced: a library, not a start
        proof = []
        if RUN_FOLDERS & set(path.split("/")[:-1]):
            proof.append("in a scripts or bin folder")
        if shebang:
            proof.append("shebang" + (" and executable bit" if executable else ""))
        if proof or named:
            found.entry_points.append(
                _entry(path, proof, runners.get(path, []), pipelines.get(path, []))
            )
    return found
