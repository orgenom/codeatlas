"""What build and ownership files already say about a folder, at no model cost.

A provider is a function ``(root, folder) -> lines``, registered with
:func:`facts`. Each reads the one or two files of its kind that sit in the
folder (or one index file for the whole tree, cached) and returns a few lines for
the packet. A provider that finds nothing returns nothing, so every provider can
run on every codebase.

Kernel trees get Kbuild, Kconfig and MAINTAINERS. Chromium-style trees get GN
targets, ``DEPS`` include rules, ``OWNERS`` and Mojo interfaces.
"""

from __future__ import annotations

import fnmatch
import re
from collections.abc import Callable
from functools import lru_cache
from pathlib import Path

from ...registry import Registry

Provider = Callable[[Path, str], list[str]]
#: Facts for a folder that a build system knows. Plugins: ``codeatlas.lazy.facts``.
PROVIDERS: Registry[Provider] = Registry("facts provider", group="codeatlas.lazy.facts")
#: Longest list a provider prints before "+N more".
ROWS = 12


def facts(name: str) -> Callable[[Provider], Provider]:
    """Register a facts provider under a name. A later one of the same name replaces it."""

    return PROVIDERS.register(name)


def providers() -> dict[str, Provider]:
    return PROVIDERS.as_dict()


def folder_facts(root: Path, folder: str, only: tuple[str, ...] = ()) -> dict[str, list[str]]:
    """Every provider's lines for one folder, by provider name. Empty ones are left out."""
    found: dict[str, list[str]] = {}
    for name, fn in PROVIDERS.items():
        if only and name not in only:
            continue
        if lines := fn(root, folder):
            found[name] = lines
    return found


def _text(file: Path, limit: int = 400_000) -> str:
    try:
        return file.read_text(encoding="utf-8", errors="replace")[:limit]
    except OSError:
        return ""


def _capped(rows: list[str]) -> list[str]:
    return rows[:ROWS] + ([f"+{len(rows) - ROWS} more"] if len(rows) > ROWS else [])


# --- Linux kernel ------------------------------------------------------------------------

_OBJ = re.compile(r"^([\w-]+)-(y|m|objs|\$\((\w+)\))\s*[:+]?=\s*(.*)$")


@facts("kbuild")
def kbuild(root: Path, folder: str) -> list[str]:
    """Which objects a Makefile builds under which switch: ``CONFIG_EXT4_FS: ext4.o``."""
    text = _text(root / folder / "Makefile") or _text(root / folder / "Kbuild")
    if "obj-" not in text:
        return []
    joined = re.sub(r"\\\n\s*", " ", text)
    by_switch: dict[str, list[str]] = {}
    for line in joined.splitlines():
        if match := _OBJ.match(line.strip()):
            target, _, config, value = match.groups()
            switch = config or "always"
            if target.endswith(("ccflags", "asflags", "ldflags")):
                continue
            label = switch if target == "obj" else f"{switch} ({target})"
            by_switch.setdefault(label, []).extend(value.split())
    rows = []
    for switch, objects in by_switch.items():
        shown = " ".join(objects[:14]) + (f" +{len(objects) - 14}" if len(objects) > 14 else "")
        rows.append(f"{switch}: {shown}")
    return _capped(rows)


_CONFIG = re.compile(r"^(?:menu)?config\s+(\w+)\s*\n((?:[ \t]+.*\n|\n)*)", re.M)
_PROMPT = re.compile(r'^\s*(?:bool|tristate|string|int|hex|prompt)\s+"([^"]+)"', re.M)
_HELP = re.compile(r"^\s*(?:---)?help(?:---)?\s*\n((?:[ \t]+.*\n|\n)*)", re.M)


@facts("kconfig")
def kconfig(root: Path, folder: str) -> list[str]:
    """The switches a folder defines, with their prompt and the first sentence of help."""
    text = _text(root / folder / "Kconfig")
    rows = []
    for match in _CONFIG.finditer(text):
        name, block = match.groups()
        prompt = _PROMPT.search(block)
        if not prompt:
            continue  # no prompt: a switch people never see
        row = f"{name}: {prompt.group(1)}"
        if (found := _HELP.search(block)) and len(rows) < 4:
            sentence = " ".join(found.group(1).split()).split(". ")[0]
            row += f". {sentence[:200]}"
        rows.append(row)
    return _capped(rows)


@lru_cache(maxsize=4)
def _maintainers(root: Path) -> list[tuple[str, str, list[str]]]:
    """``(section name, status, file patterns)`` for every section of MAINTAINERS."""
    out = []
    name, status, patterns = "", "", []
    for line in _text(root / "MAINTAINERS", 4_000_000).splitlines():
        if not line.strip():
            if name and patterns:
                out.append((name, status, patterns))
            name, status, patterns = "", "", []
        elif line[1:2] == ":" and name:
            if line[0] == "F":
                patterns.append(line[2:].strip())
            elif line[0] == "S":
                status = line[2:].strip()
        elif not line[0].isspace() and line[1:2] != ":":
            name = line.strip()
    return out


@facts("maintainers")
def maintainers(root: Path, folder: str) -> list[str]:
    """The MAINTAINERS sections that claim this folder: what its keepers call it."""
    rows = []
    probe = folder + "/"
    for name, status, patterns in _maintainers(root):
        for pattern in patterns:
            hit = probe.startswith(pattern) if pattern.endswith("/") else False
            if hit or fnmatch.fnmatch(folder, pattern.rstrip("/*")):
                rows.append((len(pattern), f"{name} ({status})" if status else name))
                break
    rows.sort(reverse=True)  # the most specific claim first
    return _capped([row for _, row in rows[:6]])


# --- Chromium-style trees ----------------------------------------------------------------

_GN_TARGET = re.compile(r'^\s*(\w+)\("([^"$]+)"\)\s*\{', re.M)
_GN_SKIP = {"config", "group", "action", "copy", "template", "declare_args", "if"}


@facts("gn")
def gn(root: Path, folder: str) -> list[str]:
    """Targets a ``BUILD.gn`` declares: ``source_set browser, test unit_tests``."""
    text = _text(root / folder / "BUILD.gn")
    found = [f"{kind} {name}" for kind, name in _GN_TARGET.findall(text) if kind not in _GN_SKIP]
    return _capped(found)


@facts("deps")
def deps(root: Path, folder: str) -> list[str]:
    """Include rules of a ``DEPS`` file: what this folder may and may not reach."""
    text = _text(root / folder / "DEPS")
    block = re.search(r"include_rules\s*=\s*\[(.*?)\]", text, re.S)
    if not block:
        return []
    return _capped(re.findall(r'"([+\-!][^"]+)"', block.group(1)))


@facts("owners")
def owners(root: Path, folder: str) -> list[str]:
    """How many owners a folder has and which team or component it files under.

    People are counted, never named: an atlas is shared more widely than the tree.
    """
    text = _text(root / folder / "OWNERS")
    meta = _text(root / folder / "DIR_METADATA")
    rows = []
    if text:
        people = [w for w in text.split() if "@" in w and not w.startswith("#")]
        shared = re.findall(r"^file:(\S+)", text, re.M)
        rows.append(
            f"{len(people)} owners" + (f", shares {', '.join(shared[:3])}" if shared else "")
        )
    if component := re.search(r'component(?:_id)?:\s*"?([\w>. -]+)', meta):
        rows.append(f"component {component.group(1).strip()}")
    return rows


_MOJO = re.compile(r"^\s*interface\s+(\w+)\s*\{", re.M)


@facts("mojom")
def mojom(root: Path, folder: str) -> list[str]:
    """Mojo interfaces declared here: the messages other processes can send this code."""
    rows = []
    try:
        files = sorted((root / folder).glob("*.mojom"))
    except OSError:
        return []
    for file in files:
        if names := _MOJO.findall(_text(file)):
            rows.append(f"{file.name}: {', '.join(names[:8])}")
    return _capped(rows)
