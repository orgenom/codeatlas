"""Jupyter notebooks: the code cells of each one, and what those cells import or run.

A notebook is one JSON document. Only the source of code cells is ever read here: markdown
cells are prose and stored outputs are results, and neither is evidence of what the code uses.
"""

from __future__ import annotations

import json
import re
from typing import Any

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, SourceFiles
from .. import resolver
from ..shared.ml_python_paths import ancestors, by_path, module_file
from ..shared.python_imports import resolve_from

TRIGGER = (
    "Someone opens the notebook and runs its cells, usually top to bottom (count = code cells)."
)

# The python pack's two import patterns, on the decoded source of a code cell.
_FROM = re.compile(r"^\s*from\s+(\.*[\w.]*)\s+import\s+(?:\(\s*)?([\w*]+(?:\s*,\s*\w+)*)")
_IMPORT = re.compile(r"^\s*import\s+([\w.]+)")
_RUN = re.compile(r"^\s*(?:%run|!\s*python3?)\s+(?:-(?!m\b)\w+\s+)*([\w./-]+\.(?:ipynb|py))")
_MODULE = re.compile(r"^\s*!\s*python3?\s+-m\s+([\w.]+)")
_KINDS = {"from": _FROM, "import": _IMPORT, "run": _RUN, "module": _MODULE}


def _source(cell: dict[str, Any]) -> list[str]:
    """The lines of one cell. nbformat 4 says ``source``, nbformat 3 said ``input``."""
    source = cell.get("source", cell.get("input", ""))
    text = "".join(str(part) for part in source) if isinstance(source, list) else str(source)
    return text.splitlines()


def _cells(data: dict[str, Any]) -> list[dict[str, Any]]:
    cells = data.get("cells")
    if not isinstance(cells, list):  # nbformat 3 kept cells inside worksheets
        sheets = data.get("worksheets")
        cells = (
            [c for s in sheets if isinstance(s, dict) for c in s.get("cells", [])]
            if isinstance(sheets, list)
            else []
        )
    return [c for c in cells if isinstance(c, dict)]


def _language(data: dict[str, Any]) -> str:
    """The kernel language, ``python`` when the notebook does not say."""
    meta = data.get("metadata")
    meta = meta if isinstance(meta, dict) else {}
    for section, key in (("kernelspec", "language"), ("language_info", "name")):
        value = meta.get(section)
        if isinstance(value, dict) and isinstance(value.get(key), str):
            return value[key].lower()
    return "python"


def code_cells(text: str | None) -> tuple[str, list[list[str]]] | None:
    """``(kernel language, the source lines of each code cell)``. None if it is not a notebook."""
    try:
        data = json.loads(text or "")
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    cells = [_source(c) for c in _cells(data) if c.get("cell_type") == "code"]
    return _language(data), [lines for lines in cells if any(line.strip() for line in lines)]


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.with_suffix(".ipynb"):
        text = files.text(path)
        parsed = code_cells(text)
        if text is not None and (parsed is None or not parsed[1]):
            continue  # not a notebook, or one with no code to run
        count = len(parsed[1]) if parsed else 1  # too large to read: still a notebook
        found.entry_points.append(
            EntryPoint("notebook", path, path, 1, TRIGGER, count=count, trigger_kind="person")
        )
    return found


def _stated(index: RefIndex, origin: str) -> dict[str, set[str]]:
    """What the code cells of one notebook state, by kind, written as the table rows capture it."""
    cache: dict[str, dict[str, set[str]]] = index.cache.setdefault("notebooks", {})
    if origin not in cache:
        out: dict[str, set[str]] = {kind: set() for kind in _KINDS}
        language, cells = code_cells(index.files.text(origin)) or ("", [])
        for line in (line for cell in cells for line in cell):
            for kind, pattern in _KINDS.items():
                match = pattern.match(line)
                if match and (language == "python" or kind in ("run", "module")):
                    out[kind].add(":".join(g for g in match.groups() if g is not None))
        cache[origin] = out
    return cache[origin]


@resolver("notebook-import")
def notebook_import(index: RefIndex, origin: str, target: str) -> str | None:
    if target not in _stated(index, origin)["import"]:
        return None
    return module_file(index, origin, target)


@resolver("notebook-from")
def notebook_from(index: RefIndex, origin: str, target: str) -> list[str]:
    if target not in _stated(index, origin)["from"]:
        return []
    module, _, names = target.partition(":")
    if module.startswith("."):  # a notebook is not in a package: nothing to be relative to
        return []
    found = resolve_from(index, origin, target)
    if found:
        return [found] if isinstance(found, str) else found
    # Notebooks import by working directory (and ``sys.path.append("..")``): try the name as a path.
    bases = ancestors(origin)
    out = [by_path(index, bases, f"{module}.{name.strip()}") for name in names.split(",")]
    return sorted({path for path in out if path})


@resolver("notebook-run")
def notebook_run(index: RefIndex, origin: str, target: str) -> str | None:
    """``%run`` and ``!python`` paths are relative to the notebook, or to the root it was started from."""
    if target not in _stated(index, origin)["run"]:
        return None
    for base in (origin.rpartition("/")[0], ""):
        path = index.join(base, target)
        if index.exists(path):
            return path
    return None


@resolver("notebook-module")
def notebook_module(index: RefIndex, origin: str, target: str) -> str | None:
    if target not in _stated(index, origin)["module"]:
        return None
    return module_file(index, origin, target)
