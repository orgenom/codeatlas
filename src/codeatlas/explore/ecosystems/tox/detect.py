"""tox: one entry surface per ``tox.ini``, and the environment names it lets through.

Line-based, for tox 3 and 4 spellings (``envlist``/``env_list``, ``passenv``/``pass_env``).
Factor expressions (``py{310,311}``) are kept as written, not expanded.
"""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, SourceFiles
from .. import resolver
from ..shared.script_paths import find_script

#: How many environment names an entry candidate spells out.
NAMED = 8

_SECTION = re.compile(r"^\[([^\]]+)\]")
_SETTING = re.compile(r"^(\w+)\s*=\s*(.*)$")
_SPLIT = re.compile(r",(?![^{]*\})|\s+")
_NAME = re.compile(r"[A-Z][A-Z0-9_]*")


Setting = tuple[str, str, int, list[tuple[int, str]]]


def settings(lines: list[str]) -> list[Setting]:
    """``(section, key, line, values)``. ``values`` are ``(line, text)``, continuation lines included."""
    out: list[Setting] = []
    section = ""
    for number, line in enumerate(lines, start=1):
        text = line.split(" #", 1)[0].rstrip()
        if not text.strip() or text.lstrip()[0] in "#;":
            continue
        if match := _SECTION.match(text):
            section = match.group(1).strip()
            out.append((section, "", number, []))
        elif text[0].isspace() and out and out[-1][1]:
            out[-1][3].append((number, text.strip()))
        elif match := _SETTING.match(text):
            out.append(
                (
                    section,
                    match.group(1),
                    number,
                    [(number, match.group(2))] if match.group(2) else [],
                )
            )
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.named("tox.ini"):
        names: dict[str, int] = {}
        seen: set[str] = set()
        first = 1
        for section, key, number, values in settings(files.lines(path)):
            if not key and section.startswith("testenv:"):
                names.setdefault(section.partition(":")[2], number)
            elif key in ("envlist", "env_list"):
                first = number
                for at, value in values:
                    for name in _SPLIT.split(value):
                        if name:
                            names.setdefault(name, at)
            elif key in ("passenv", "pass_env"):
                for at, value in values:
                    for name in _SPLIT.split(value):
                        if (
                            _NAME.fullmatch(name) and name not in seen
                        ):  # a glob (`CI_*`) names nothing
                            seen.add(name)
                            found.literals.append(Literal("env", name, path, at))
        if names:
            listed = ", ".join(list(names)[:NAMED]) + (
                f", +{len(names) - NAMED} more" if len(names) > NAMED else ""
            )
            found.entry_points.append(
                EntryPoint("task-pipeline", listed, path, first,
                           "Someone or CI runs `tox -e <env>`; bare `tox` runs the `env_list`.",
                           count=len(names), trigger_kind="person")
            )  # fmt: skip
    return found


@resolver("tox-script")
def resolve_script(index: RefIndex, origin: str, target: str) -> str | None:
    """``{toxinidir}/ci/test.sh``: the folder of the tox.ini, which is where commands run."""
    return find_script(index.exists, origin, target)
