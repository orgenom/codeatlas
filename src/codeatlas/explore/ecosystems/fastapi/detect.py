"""FastAPI: each app object, as a unit that refines the python project it is in."""

from __future__ import annotations

import re

from ...survey import Findings, SourceFiles, Unit
from ..shared.python_apps import is_test, label, unit_folder

#: `app = FastAPI(`, `app: FastAPI = FastAPI(` and `return FastAPI(` in a factory.
_APP = re.compile(r"^\s*(?:(\w+)\s*(?::\s*[\w.]+\s*)?=|return)\s*(?:fastapi\.)?FastAPI\(")
_FACTORY = re.compile(r"^\s*def\s+(\w+)\(")


def _apps(files: SourceFiles, path: str) -> list[tuple[str, int]]:
    """``(object or factory name, line)`` for each FastAPI app a file builds."""
    out: list[tuple[str, int]] = []
    factory = ""
    for number, line in enumerate(files.lines(path), start=1):
        opened = _FACTORY.match(line)
        if opened:
            factory = opened.group(1)
        match = _APP.match(line)
        if match:
            out.append((match.group(1) or f"{factory}()", number))
    return out


def detect(files: SourceFiles) -> Findings:
    """Each app object is served on its own (``uvicorn module:app``).

    Where a ``pyproject.toml`` or a requirements file is beside or above it, that project is
    the unit: this one is reported at the project's folder and folded into it (``refines``).
    A lone module with no manifest has no other unit, so the app stays one.
    """
    found = Findings()
    for path in files.with_suffix(".py"):
        if is_test(path) or "FastAPI(" not in (files.text(path) or ""):
            continue
        folder = unit_folder(files, path)
        for name, line in _apps(files, path):
            found.units.append(
                Unit("fastapi-app", label(files, folder), folder, path, ["python", "fastapi"],
                     {"object": name, "line": line}, refines=True)
            )  # fmt: skip
    return found
