"""Writing an ecosystem pack: load one from a folder, start one, check one, try one.

A pack under development does not need to be installed. Name its folder (or a folder of
packs) in ``CODEATLAS_ECOSYSTEMS`` (folders separated as in ``PATH``), or pass
``codeatlas --ecosystem DIR`` before any command, and every command loads it after the
built-in and installed packs. A local pack with a built-in pack's name replaces it.

Only folders a person names are loaded: never one found inside a source being mapped, since
a pack's ``detect.py`` is code that runs.
"""

from __future__ import annotations

import ast
import importlib.util
import os
import sys
import tomllib
from dataclasses import dataclass, field
from pathlib import Path

from . import (
    ECOSYSTEMS,
    LITERAL_KINDS,
    RUNTIME_KINDS,
    Ecosystem,
    PackError,
    check_packs,
    kind_is_known,
    load_pack,
    register,
)

ENV = "CODEATLAS_ECOSYSTEMS"


def local_folders() -> list[Path]:
    """Pack folders named in :data:`ENV`. A named folder holding no ``pack.toml`` is read as a
    folder of packs."""
    out: list[Path] = []
    for entry in filter(None, os.environ.get(ENV, "").split(os.pathsep)):
        folder = Path(entry).expanduser()
        if (folder / "pack.toml").is_file():
            out.append(folder)
        elif folder.is_dir():
            out += sorted(p for p in folder.iterdir() if (p / "pack.toml").is_file())
        else:
            raise PackError(f"{ENV}: {folder} is not a folder.")
    return out


def load_folder(folder: Path) -> Ecosystem:
    """Load and register the pack in ``folder``, importing its ``detect.py`` by path.

    A pack outside CodeAtlas imports what it shares absolutely:
    ``from codeatlas.explore.ecosystems.shared.paths import join``.
    """
    folder = folder.resolve()
    module = None
    detect = folder / "detect.py"
    if detect.is_file():
        name = f"codeatlas_local_ecosystems.{folder.name}"
        spec = importlib.util.spec_from_file_location(name, detect)
        if spec is None or spec.loader is None:
            raise PackError(f"{detect}: cannot be imported.")
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        try:
            spec.loader.exec_module(module)
        except ImportError as exc:
            raise PackError(
                f"{detect}: {exc}. A pack outside CodeAtlas imports shared code absolutely: "
                "from codeatlas.explore.ecosystems.shared.paths import join"
            ) from exc
    return register(load_pack(folder, module))


def load_local() -> list[Ecosystem]:
    return [load_folder(folder) for folder in local_folders()]


# ------------------------------------------------------------------ checking


@dataclass
class Report:
    pack: str
    problems: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.problems


def _kinds_in_detect(detect: Path, call_names: set[str]) -> list[tuple[str, int]]:
    """``(kind, line)`` for each ``Literal("kind", ...)``-like call written in ``detect.py``."""
    out: list[tuple[str, int]] = []
    for node in ast.walk(ast.parse(detect.read_text(encoding="utf-8"))):
        if not (isinstance(node, ast.Call) and node.args):
            continue
        name = getattr(node.func, "id", None) or getattr(node.func, "attr", None)
        first = node.args[0]
        if name in call_names and isinstance(first, ast.Constant) and isinstance(first.value, str):
            out.append((first.value, node.lineno))
    return out


def check_folder(folder: Path) -> Report:
    """The conventions every built-in pack keeps (docs/extending.md, Conventions for packs),
    checked for one pack folder. The built-in packs are held to the same by the test suite."""
    folder = folder.resolve()
    report = Report(folder.name)
    file = folder / "pack.toml"
    if not file.is_file():
        report.problems.append(f"{folder} has no pack.toml.")
        return report
    with ECOSYSTEMS.isolated():
        try:
            pack = load_folder(folder)
            check_packs({**ECOSYSTEMS.as_dict(), pack.name: pack})
        except PackError as exc:
            report.problems.append(str(exc))
            return report
        names = ECOSYSTEMS.names()
    report.pack = pack.name
    if pack.name != folder.name:
        report.problems.append(f"`name` is '{pack.name}' but the folder is '{folder.name}'.")
    if not pack.markers and not pack.evidence and not pack.always:
        report.problems.append("No `markers` or `[[present]]` rows: the pack would never run.")
    data = tomllib.loads(file.read_text(encoding="utf-8"))
    literals = [(row.get("kind", ""), "pack.toml literals") for row in data.get("literals", [])]
    runtime: list[tuple[str, str]] = []
    detect = folder / "detect.py"
    if detect.is_file():
        literals += [(k, f"detect.py:{n}") for k, n in _kinds_in_detect(detect, {"Literal"})]
        runtime += [(k, f"detect.py:{n}") for k, n in _kinds_in_detect(detect, {"Runtime"})]
    for kind, where in literals:
        if not kind_is_known(kind, LITERAL_KINDS, names):
            report.problems.append(
                f"{where}: literal kind '{kind}' is neither shared ({', '.join(LITERAL_KINDS)}) "
                f"nor prefixed with a stack ('{pack.name.replace('_', '-')}-...')."
            )
    for kind, where in runtime:
        if not kind_is_known(kind, RUNTIME_KINDS, names):
            report.problems.append(
                f"{where}: runtime kind '{kind}' is neither shared ({', '.join(RUNTIME_KINDS)}) "
                f"nor prefixed with a stack."
            )
    if not (folder / "guide.md").is_file():
        report.notes.append("No guide.md: the survey names a field guide only when there is one.")
    counts = {
        "languages": len(pack.languages), "units": len(pack.units), "entries": len(pack.entries),
        "references": len(pack.references), "literals": len(pack.literals),
        "tables": len(pack.tables), "declarations": len(pack.declarations),
    }  # fmt: skip
    rows = [f"{n} {k}" for k, n in counts.items() if n] + (["detect.py"] if pack.detect else [])
    report.notes.append("Rows: " + (", ".join(rows) or "none yet"))
    return report


def try_on(folder: Path, source: Path) -> dict[str, object]:
    """What the pack in ``folder`` finds in ``source``, with only it (and what it requires) on."""
    from ..refs import scan_references
    from ..survey import SourceFiles

    with ECOSYSTEMS.isolated():
        pack = load_folder(folder)
        files = SourceFiles(source)
        here = [pack, *(ECOSYSTEMS.get(name) for name in pack.requires)]
        from . import run_packs

        findings = run_packs(files, here)
        refs = scan_references(files, here, findings.references)
        present = pack.present(files.files, files.text)
    return {
        "pack": pack.name,
        "present": present,
        "units": [f"{u.kind} {u.name} {u.path}" for u in findings.units],
        "entry_points": [f"{e.what} {e.path}:{e.line} {e.name}" for e in findings.entry_points],
        "literals": [f"{x.kind} {x.value} {x.path}:{x.line}" for x in findings.literals],
        "tables": [f"{t.kind} {t.name} {t.path}:{t.line}" for t in findings.tables],
        "references": [f"{r.from_path} -> {r.to_path} ({r.basis})" for r in refs],
    }


# ------------------------------------------------------------------ starting one

PACK_TOML = """\
name = "{name}"
description = "{description}"
markers = []                    # files that show the stack is here, such as "mix.exs"
# requires = []                 # other packs to switch on with this one
# ignore = []                   # output folders, left out of the survey and reported

[languages]                     # endings this stack's code uses; roles: code, scene, data,
# ".ext" = "{name}"             # config, docs, markup

# [[units]]                     # a manifest file makes a build unit
# manifest = "build.file"
# kind = "{prefix}-project"
# tech = ["{name}"]

# [[entries]]                   # a line worth opening as an entry point
# suffixes = [".ext"]
# pattern = '^main\\('
# what = "program"              # reuse: program, http-routes, cli, schedule, queue-worker ...
# trigger = "The process starts."
# trigger_kind = "lifecycle"    # person, request, timer, event, lifecycle, pipeline, data

# [[references]]                # one file using another
# suffixes = [".ext"]
# pattern = '^import "([^"]+)"'
# resolve = "relative"          # built-in: relative, root, relative-or-root, dotted;
#                               # or a @resolver in detect.py

# [[literals]]                  # strings that tie code to something outside it
# suffixes = [".ext"]
# pattern = 'getenv\\("(?P<value>[A-Z_0-9]+)"'
# kind = "env"                  # a shared kind (env, route, queue ...) or "{prefix}-..."
"""

GUIDE = """\
# {title}

What a newcomer to this stack needs before mapping it: where a program starts, what the
manifest files mean, how one file names another, and what the survey cannot decide.
"""

DETECT = '''\
"""What the {name} pack finds that a table in pack.toml cannot say."""

from __future__ import annotations

from codeatlas.explore.ecosystems import resolver
from codeatlas.explore.ecosystems.shared.paths import join, parent
from codeatlas.explore.refs import RefIndex
from codeatlas.explore.survey import Findings, SourceFiles


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    return found


@resolver("{prefix}-path")
def {func}_path(index: RefIndex, origin: str, target: str) -> str | None:
    path = join(parent(origin), target, root="")
    return path if index.exists(path) else None
'''


def scaffold(name: str, where: Path, *, detect: bool = False, description: str = "") -> Path:
    """Start a pack folder ``where/name``. Refuses to write over one."""
    if not name.replace("_", "").isalnum() or not name.islower():
        raise PackError(f"'{name}': a pack name is lower case, with `_` between words.")
    folder = where / name
    if folder.exists():
        raise PackError(f"{folder} exists already.")
    folder.mkdir(parents=True)
    prefix = name.replace("_", "-")
    values = {
        "name": name, "prefix": prefix, "func": name,
        "description": description or f"The {name} stack.",
        "title": name.replace("_", " ").title(),
    }  # fmt: skip
    (folder / "pack.toml").write_text(PACK_TOML.format(**values), encoding="utf-8")
    (folder / "guide.md").write_text(GUIDE.format(**values), encoding="utf-8")
    if detect:
        (folder / "detect.py").write_text(DETECT.format(**values), encoding="utf-8")
    return folder
