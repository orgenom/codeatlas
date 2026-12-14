"""Script files named on a line of a recipe, a script or a pipeline step.

Used by ``shell_scripts`` and by the task runner packs (``make``, ``just``, ``taskfile``,
``tox``, ``poe``, ``mise``): all of them hold shell lines, and all of them need the same answer
to "which file in this repository does `"$ROOT/ci/publish.sh"` mean?".

Importing this module registers the ``script-path`` resolver for ``[[references]]`` rows.
"""

from __future__ import annotations

import re
from collections.abc import Callable

from ...refs import RefIndex
from .. import resolver
from .paths import resolve

SCRIPT_EXT = "sh|bash|zsh|ps1|psm1|bat|cmd|py|rb|pl|js|mjs|cjs|ts"
#: A variable or command substitution in front of a path: ``$ROOT/``, ``${DIR}/``,
#: ``$(dirname "$0")/``, ``$(CURDIR)/``, ``{{.ROOT_DIR}}/``, ``{{justfile_directory()}}/``, ``{toxinidir}/``, ``%~dp0``.
_PREFIX = re.compile(r"^(?:\$\{[^}]+\}|\$\(.*\)|\{\{[^}]*\}\}|\{\w+\}|\$\w+|%~dp0)[\\/]?")
#: A script path anywhere in a line. Group 1 is the path, with its variable prefix if it has one.
TOKEN = re.compile(
    r"""(?:^|[\s"'=(;&|`@:\[,])((?:\$\{[^}]+\}|\$\([^()]*\)|\{\{[^}]*\}\}|\{\w+\}|\$\w+|\.{1,2})?[\\/]?[\w.-]+(?:[\\/][\w.-]+)*\.(?:"""
    + SCRIPT_EXT
    + r"""))(?=$|[\s"';)&|<>`,\]])"""
)


def find_script(exists: Callable[[str], bool], origin: str, written: str) -> str | None:
    """The file a script path on a line of ``origin`` means, or None if no such file exists.

    A leading variable is dropped: its value is unknown, the rest of the path is not. The
    rest is tried from the citing file's folder and then from each folder above it, because
    a recipe or script runs from its own folder or from the repository root far more often
    than from anywhere else. Absolute paths are outside the source and never resolve.
    """
    rest = _PREFIX.sub("", written.strip().strip("\"'")).replace("\\", "/")
    if not rest or rest.startswith("/"):
        return None
    folder = origin.rpartition("/")[0]
    while True:
        path = join(folder, rest)
        if path and exists(path):
            return path
        if not folder:
            return None
        folder = folder.rpartition("/")[0]


def join(folder: str, relative: str) -> str | None:
    """``relative`` from ``folder``. None when it climbs out of the source."""
    return resolve(folder, relative, root="", strict=True)


def scripts_named(lines: list[str], exists: Callable[[str], bool], origin: str) -> list[str]:
    """Every existing script the lines of ``origin`` name, in order, once each."""
    out: list[str] = []
    for line in lines:
        for written in TOKEN.findall(line):
            target = find_script(exists, origin, written)
            if target and target != origin and target not in out:
                out.append(target)
    return out


@resolver("script-path")
def resolve_path(index: RefIndex, origin: str, target: str) -> str | None:
    """A script named on a line. Only a file that exists is a reference."""
    return find_script(index.exists, origin, target)
