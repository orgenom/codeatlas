"""discord.py: a unit per bot or client, events it overrides, and extensions loaded by folder."""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, SourceFiles, Unit
from .. import resolver
from ..shared.python_apps import is_test, label, unit_folder
from ..shared.python_imports import resolve_import

#: `bot = commands.Bot(`, `client = discord.Client(`. A bare `Client(` is left to other libraries.
_OBJECT = re.compile(
    r"^\s*(\w+)\s*=\s*(?:(?:commands|discord)\.)?(?:AutoSharded)?Bot\(|"
    r"^\s*(\w+)\s*=\s*discord\.(?:AutoSharded)?Client\("
)
_SUBCLASS = re.compile(
    r"^class\s+(\w+)\((?:[\w.]+,\s*)*"
    r"(?:(?:(?:commands|discord)\.)?(?:AutoSharded)?Bot|discord\.(?:AutoSharded)?Client)\b"
)
_COG = re.compile(r"^class\s+(\w+)\((?:[\w.]+,\s*)*(?:commands\.)?(?:Group)?Cog\b")
#: An event handled by overriding the method. In a cog these carry a listener decorator instead.
_OVERRIDE = re.compile(r"^\s+async def (on_\w+|setup_hook)\(self\b")
#: Lines the python pack already reports as bot-events for the same file.
_DECORATED = re.compile(r"^\s*@(?:\w+\.)*listener\(|^\s*@\w+\.event\b")
_SETUP = re.compile(r"^(?:async\s+)?def setup\(")
#: How many cog names a unit carries. The count is always exact.
COG_NAMES = 20


def _roots(files: SourceFiles, path: str) -> list[tuple[str, int, bool]]:
    """``(name, line, is a subclass)`` for each bot or client a file defines."""
    out: list[tuple[str, int, bool]] = []
    for number, line in enumerate(files.lines(path), start=1):
        made = _OBJECT.match(line)
        if made:
            out.append((made.group(1) or made.group(2), number, False))
        derived = _SUBCLASS.match(line)
        if derived:
            out.append((derived.group(1), number, True))
    return out


def _overrides(files: SourceFiles, path: str) -> EntryPoint | None:
    """Events a Bot or Client subclass handles by method name, as one candidate."""
    lines = files.lines(path)
    if any(_DECORATED.search(line) for line in lines):
        return None  # the python pack has a bot-events line for this file already
    hits = [(n, m.group(1)) for n, line in enumerate(lines, 1) if (m := _OVERRIDE.match(line))]
    if not hits:
        return None
    return EntryPoint("bot-events", hits[0][1], path, hits[0][0],
                      "Discord sends a gateway event.", len(hits), "event")  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    """The bot is one deployed process. Its cogs are parts of it, named on the unit."""
    found = Findings()
    units: list[Unit] = []
    cogs: list[str] = []
    for path in files.with_suffix(".py"):
        text = files.text(path) or ""
        if is_test(path) or not ("Bot" in text or "Client" in text or "Cog" in text):
            continue
        cogs += [m.group(1) for line in files.lines(path) if (m := _COG.match(line))]
        roots = _roots(files, path)
        if not roots:
            continue
        folder = unit_folder(files, path)
        for name, line, subclass in roots:
            units.append(
                Unit("discord-bot", label(files, folder), folder, path, ["python", "discord.py"],
                     {"object": name, "line": line}, refines=True)
            )  # fmt: skip
            if subclass and (entry := _overrides(files, path)):
                found.entry_points.append(entry)
    for unit in units:
        unit.detail.update(cogs=sorted(cogs)[:COG_NAMES], cog_count=len(cogs))
    found.units = units
    return found


@resolver("discord-extension")
def resolve_extension(index: RefIndex, origin: str, target: str) -> str | None:
    """``cogs.music`` in ``load_extension("cogs.music")``: that module, or nothing."""
    found = resolve_import(index, origin, target)
    if not isinstance(found, str):
        return None
    stem = found.removesuffix(".py").removesuffix("/__init__")
    tail = target.replace(".", "/")
    return found if stem == tail or stem.endswith("/" + tail) else None


@resolver("discord-extension-folder")
def resolve_extension_folder(index: RefIndex, origin: str, target: str) -> list[str]:
    """``cogs`` in ``load_extension(f"cogs.{name}")``: the modules of that package with a ``setup``."""
    tail = target.replace(".", "/")
    out: list[str] = []
    for path in sorted(index.all):
        folder, _, base = path.rpartition("/")
        if not base.endswith(".py") or not (folder == tail or folder.endswith("/" + tail)):
            continue
        if any(_SETUP.match(line) for line in index.files.lines(path)):
            out.append(path)
    return out
