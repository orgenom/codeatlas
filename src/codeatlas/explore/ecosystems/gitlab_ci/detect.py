"""GitLab CI: turning the paths a pipeline file names into files of the source."""

from __future__ import annotations

import re

from ...refs import RefIndex
from .. import resolver

_INCLUDE = re.compile(r"""^\s*(?:-\s*)?(?:local|include):\s*["']?([^\s"'#]+\.ya?ml)""")


def is_pipeline(path: str) -> bool:
    """The main file, ``x.gitlab-ci.yml`` by convention, and anything under ``.gitlab/``."""
    low = path.lower()
    return low.endswith((".gitlab-ci.yml", ".gitlab-ci.yaml")) or low.startswith(".gitlab/")


def _included(index: RefIndex) -> set[str]:
    """Files a pipeline file includes, followed until nothing new turns up: they hold jobs too."""
    if "gitlab-included" not in index.cache:
        found: set[str] = set()
        queue = [f for f in index.files.files if is_pipeline(f)]
        while queue:
            for line in index.files.lines(queue.pop()):
                match = _INCLUDE.match(line)
                path = index.join("", match.group(1)) if match else ""
                if path and path not in found and index.exists(path):
                    found.add(path)
                    queue.append(path)
        index.cache["gitlab-included"] = found
    return index.cache["gitlab-included"]


@resolver("gitlab-local")
def resolve_local(index: RefIndex, origin: str, target: str) -> str | None:
    """``include: local:`` is always a path from the repository root."""
    if not (is_pipeline(origin) or origin in _included(index)):
        return None
    path = index.join("", target)
    return path if index.exists(path) else None


@resolver("gitlab-script")
def resolve_script(index: RefIndex, origin: str, target: str) -> str | None:
    """A script a job runs. Jobs start in the repository root."""
    if not (is_pipeline(origin) or origin in _included(index)):
        return None
    path = index.join("", target)
    return path if index.exists(path) else None
