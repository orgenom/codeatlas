"""Ruby: gems and Gemfile applications as units, their dependencies, executables and requires.

A gemspec is a gem. A Gemfile with no gemspec beside it is an application. `path:` gems
that live in this source are links between units; everything else is an outside package.
"""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, SourceFiles, Unit
from .. import resolver
from ..shared.gemfile import (
    gemfile_gems,
)

_RUBY_VERSION = re.compile(r"""^\s*ruby\s+["']([^"']+)["']""")
_SPEC_NAME = re.compile(r"""^\s*\w+\.name\s*=\s*["']([\w.-]+)["']""")
_SPEC_DEP = re.compile(
    r"""^\s*\w+\.add_(runtime_|development_)?dependency\s*\(?\s*["']([\w.-]+)["']"""
)
_SPEC_EXECUTABLES = re.compile(r"^\s*\w+\.executables\s*=\s*(.+)")
_SPEC_BINDIR = re.compile(r"""^\s*\w+\.bindir\s*=\s*["'](\w+)["']""")
_WORD = re.compile(r"[\w.-]+")
_SHEBANG = re.compile(r"^#!.*\bruby\b")
_EVERY = re.compile(r"^\s*every\s+\S")
_NAMESPACE = re.compile(r"""^(\s*)namespace\s*\(?\s*:?["']?(\w+)""")
_TASK = re.compile(r"""^(\s*)(?:Rake::)?task\s*\(?\s*:?["']?(\w+)""")
#: Folders `require "x"` is looked up in: what bundler, rspec and minitest put on the load path.
LOAD_ROOTS = ("lib", "spec", "test")


def folder_of(path: str) -> str:
    return path.rpartition("/")[0] or "."


def _named(files: SourceFiles, folder: str) -> str:
    return folder.rsplit("/", 1)[-1] if folder != "." else files.root.name


def _within(folder: str, path: str) -> bool:
    return folder == "." or path.startswith(folder + "/")


# -- gemspecs --------------------------------------------------------------------------------


def _executables(files: SourceFiles, folder: str, lines: list[str]) -> list[str]:
    """Names a gemspec lists, or the files of its `bindir` when the list is computed."""
    bindir = next((m.group(1) for line in lines if (m := _SPEC_BINDIR.match(line))), "bin")
    for line in lines:
        match = _SPEC_EXECUTABLES.match(line)
        if match and re.match(r"""\s*(?:\[\s*["']|%w)""", match.group(1)):
            body = re.sub(r"^\s*%w", "", match.group(1))
            return [w for w in _WORD.findall(body.split("#", 1)[0]) if w != "freeze"]
        if match:
            prefix = f"{bindir}/" if folder == "." else f"{folder}/{bindir}/"
            return sorted(
                f[len(prefix) :] for f in files.files if f.startswith(prefix) and "/" not in f[len(prefix) :]
            )  # fmt: skip
    return []


def _gems(files: SourceFiles) -> tuple[list[Unit], list[Dependency]]:
    units: list[Unit] = []
    deps: list[Dependency] = []
    for path in files.with_suffix(".gemspec"):
        lines = files.lines(path)
        folder = folder_of(path)
        stem = path.rsplit("/", 1)[-1][: -len(".gemspec")]
        name = next((m.group(1) for line in lines if (m := _SPEC_NAME.match(line))), stem)
        for number, line in enumerate(lines, start=1):
            match = _SPEC_DEP.match(line)
            if match:
                note = "group: development" if match.group(1) == "development_" else None
                deps.append(Dependency(name, match.group(2), "package", path, number, note))
        detail: dict[str, object] = {}
        executables = _executables(files, folder, lines)
        if executables:
            detail["executables"] = executables
        units.append(Unit("gem", name, folder, path, ["ruby"], detail))
    return units, deps


# -- Gemfiles --------------------------------------------------------------------------------


def _join(folder: str, relative: str) -> str:
    parts: list[str] = []
    for part in f"{folder}/{relative}".split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            if parts:
                parts.pop()
            continue
        parts.append(part)
    return "/".join(parts) or "."


def _ruby_version(files: SourceFiles, folder: str, lines: list[str]) -> str | None:
    for line in lines:
        match = _RUBY_VERSION.match(line)
        if match:
            return match.group(1)
    pinned = ".ruby-version" if folder == "." else f"{folder}/.ruby-version"
    text = files.text(pinned) if pinned in files.all_files else None
    return text.strip().removeprefix("ruby-") or None if text else None


def _gemfiles(files: SourceFiles, gems: list[Unit]) -> tuple[list[Unit], list[Dependency]]:
    """An application unit for a Gemfile with no gemspec beside it, and what each Gemfile names."""
    units: list[Unit] = []
    deps: list[Dependency] = []
    by_folder = {unit.path: unit for unit in gems}
    for path in files.named("Gemfile"):
        folder = folder_of(path)
        lines = files.lines(path)
        listed = gemfile_gems(lines)
        groups: dict[str, int] = {}
        owner = by_folder.get(folder)
        name = owner.name if owner else _named(files, folder)
        for gem, number, names, local in listed:
            for group in names:
                groups[group] = groups.get(group, 0) + 1
            target = by_folder.get(_join(folder, local)) if local else None
            if target and target.path == folder:
                continue  # the gem naming itself
            kind = "project" if target else "package"
            note = f"group: {', '.join(names)}" if names else None
            deps.append(Dependency(name, target.name if target else gem, kind, path, number, note))
        if owner:
            continue  # the gemspec is the unit. Its Gemfile only adds development gems.
        detail: dict[str, object] = {"gems": len(listed)}
        if groups:
            detail["groups"] = dict(sorted(groups.items()))
        version = _ruby_version(files, folder, lines)
        if version:
            detail["ruby"] = version
        units.append(Unit("ruby-app", name, folder, path, ["ruby"], detail))
    return units, deps


# -- entry points ----------------------------------------------------------------------------


def _is_ruby(files: SourceFiles, path: str) -> bool:
    if path.endswith(".rb"):
        return True
    lines = files.lines(path)
    return "." not in path.rsplit("/", 1)[-1] and bool(lines) and bool(_SHEBANG.match(lines[0]))


def _executable_entries(files: SourceFiles) -> list[EntryPoint]:
    """One candidate per bin/ or exe/ folder: the Ruby programs someone runs by name."""
    folders: dict[str, list[str]] = {}
    for path in files.files:
        folder = folder_of(path)
        if folder.rsplit("/", 1)[-1] in ("bin", "exe") and _is_ruby(files, path):
            folders.setdefault(folder, []).append(path)
    out: list[EntryPoint] = []
    for folder, paths in sorted(folders.items()):
        name = paths[0] if len(paths) == 1 else f"{len(paths)} executables in {folder}"
        out.append(
            EntryPoint("cli", name, paths[0], 1, "Someone runs the command.", len(paths), "person")
        )
    return out


def _whenever(files: SourceFiles) -> list[EntryPoint]:
    """`config/schedule.rb` with `every` blocks: the whenever gem writes it into the crontab."""
    out: list[EntryPoint] = []
    for path in files.named("schedule.rb"):
        if folder_of(path).rsplit("/", 1)[-1] != "config":
            continue
        hits = [n for n, line in enumerate(files.lines(path), start=1) if _EVERY.match(line)]
        if hits:
            trigger = "cron fires a line that the whenever gem wrote from this file."
            out.append(EntryPoint("schedule", path, path, hits[0], trigger, len(hits), "timer"))
    return out


def rake_tasks(lines: list[str]) -> list[tuple[str, int]]:
    """``(namespace:task, line)`` for every task, by the indentation of its namespaces."""
    out: list[tuple[str, int]] = []
    spaces: list[tuple[int, str]] = []
    for number, line in enumerate(lines, start=1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        indent = len(line) - len(line.lstrip())
        while spaces and spaces[-1][0] >= indent:
            spaces.pop()
        space = _NAMESPACE.match(line)
        if space:
            spaces.append((indent, space.group(2)))
            continue
        task = _TASK.match(line)
        if task:
            out.append((":".join([name for _, name in spaces] + [task.group(2)]), number))
    return out


def _task_names(files: SourceFiles) -> list[Literal]:
    return [
        Literal("task-name", name, path, number)
        for path in files.with_suffix(".rake", "rakefile")
        for name, number in rake_tasks(files.lines(path))
    ]


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    gems, gem_deps = _gems(files)
    apps, app_deps = _gemfiles(files, gems)
    found.units = gems + apps
    found.dependencies = gem_deps + app_deps
    found.entry_points = _executable_entries(files) + _whenever(files)
    found.literals = _task_names(files)
    return found


# -- requires --------------------------------------------------------------------------------


def _candidates(index: RefIndex, path: str) -> str | None:
    """The file a require names: Ruby adds `.rb`, and `load` spells the extension out."""
    for candidate in (path, f"{path}.rb"):
        if index.exists(candidate):
            return candidate
    return None


@resolver("ruby-relative")
def relative(index: RefIndex, origin: str, target: str) -> str | None:
    return _candidates(index, index.join(origin.rpartition("/")[0], target))


@resolver("ruby-expand")
def expand(index: RefIndex, origin: str, target: str) -> str | None:
    """`File.expand_path(x, __dir__)`. With `__FILE__` the file counts as one more folder."""
    written, _, base = target.rpartition(":")
    folder = origin if base == "__FILE__" else origin.rpartition("/")[0]
    return _candidates(index, index.join(folder, written))


def _load_path(index: RefIndex) -> dict[str, list[str]]:
    """What can be required, to the files it may mean: paths below any lib/, spec/ or test/."""
    cached = index.cache.get("ruby-load-path")
    if cached is None:
        cached = {}
        for path in sorted(index.all):
            parts = path.split("/")
            for at, part in enumerate(parts[:-1]):
                if part in LOAD_ROOTS:
                    key = "/".join(parts[at + 1 :])
                    cached.setdefault(key, []).append(path)
        index.cache["ruby-load-path"] = cached
    return cached


def _shared(a: str, b: str) -> int:
    count = 0
    for x, y in zip(a.split("/")[:-1], b.split("/")[:-1], strict=False):
        if x != y:
            break
        count += 1
    return count


@resolver("ruby-require")
def require(index: RefIndex, origin: str, target: str) -> str | None:
    """A file on the load path. Of several, the one nearest the requiring file, or none on a tie."""
    table = _load_path(index)
    found = table.get(target) or table.get(f"{target}.rb") or []
    if len(found) > 1:
        ranked = sorted(found, key=lambda p: -_shared(origin, p))
        tie = _shared(origin, ranked[0]) == _shared(origin, ranked[1])
        return None if tie else ranked[0]
    if found:
        return found[0]
    return _candidates(index, target.removeprefix("./"))  # `load "tasks/x.rake"` from the root
