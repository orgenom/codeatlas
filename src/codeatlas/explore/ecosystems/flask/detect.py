"""Flask: each application object or factory, as a unit that refines its python project."""

from __future__ import annotations

import re

from ...survey import Findings, SourceFiles, Unit
from ..shared.python_apps import is_test, label, unit_folder

#: `app = Flask(__name__)`, also indented inside a `create_app` factory.
_APP = re.compile(r"^(\s*)(\w+)\s*=\s*(?:flask\.)?Flask\(")
_FACTORY = re.compile(r"^def\s+(\w+)\(")


def detect(files: SourceFiles) -> Findings:
    """Each app is served on its own (``flask --app x run``, ``gunicorn x:app``).

    Where a ``pyproject.toml`` or a requirements file is beside or above it, that project is
    the unit: this one is reported at the project's folder and folded into it (``refines``).
    A lone module with no manifest has no other unit, so the app stays one.
    """
    found = Findings()
    for path in files.with_suffix(".py"):
        if is_test(path) or "Flask(" not in (files.text(path) or ""):
            continue
        folder = unit_folder(files, path)
        factory = ""
        for number, line in enumerate(files.lines(path), start=1):
            opened = _FACTORY.match(line)
            factory = opened.group(1) if opened else factory
            match = _APP.match(line)
            if match:
                name = f"{factory}()" if match.group(1) and factory else match.group(2)
                found.units.append(
                    Unit("flask-app", label(files, folder), folder, path, ["python", "flask"],
                         {"object": name, "line": number}, refines=True)
                )  # fmt: skip
    return found
