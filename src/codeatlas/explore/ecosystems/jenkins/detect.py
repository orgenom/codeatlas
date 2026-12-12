"""Jenkins: the scripts a Jenkinsfile runs, and the stages that ship something."""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import Findings, Runtime, SourceFiles
from .. import resolver

_STAGE = re.compile(r"""^\s*stage\s*\(?\s*['"]([^'"]+)['"]""")
_SHIPS = re.compile(r"\b(deploy\w*|publish\w*|release\w*|promote\w*)\b", re.IGNORECASE)


def is_jenkinsfile(path: str) -> bool:
    base = path.rsplit("/", 1)[-1].lower()
    return base == "jenkinsfile" or base.startswith("jenkinsfile.") or base.endswith(".jenkinsfile")


def detect(files: SourceFiles) -> Findings:
    """Stages named for deploying. The name is the only evidence, and the detail says so."""
    found = Findings()
    for path in files.files:
        if not is_jenkinsfile(path):
            continue
        for number, line in enumerate(files.lines(path), start=1):
            match = _STAGE.match(line)
            if match and _SHIPS.search(match.group(1)):
                found.runtime.append(
                    Runtime(
                        "ci-deploy-job",
                        match.group(1),
                        path,
                        number,
                        {"evidence": ["stage name only"]},
                    )
                )
    return found


@resolver("jenkins-path")
def resolve_path(index: RefIndex, origin: str, target: str) -> str | None:
    """A file a step names. Steps start in the workspace root, which is the repository root."""
    if not is_jenkinsfile(origin):
        return None
    path = index.join("", target)
    return path if index.exists(path) else None
