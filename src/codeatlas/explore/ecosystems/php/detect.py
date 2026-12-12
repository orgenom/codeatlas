"""PHP: Composer packages as units, and PHP's own name resolution done over the PSR-4 map.

A class name becomes a file through ``autoload.psr-4`` in ``composer.json``: the longest
namespace prefix names a folder, the rest of the name is the path. That is exact, so the
references made here carry the ``path`` basis.
"""

from __future__ import annotations

import re
from typing import Any

from ....paths import glob_to_regex
from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, SourceFiles, Unit
from .. import resolver
from ..shared.php_composer import Composer, class_file, composers, join, line_of, unit_root

#: Requirements that name the platform and not a package.
_PLATFORM = re.compile(r"^(?:php(?:-.*)?|hhvm|ext-.+|lib-.+|composer(?:-.+)?)$")
#: Composer runs these itself around its own commands. They are not tasks someone runs.
_HOOK = re.compile(r"^(?:pre|post)-[a-z-]+$")
#: A package in ``require`` to the technology it means.
FRAMEWORKS: dict[str, str] = {
    "laravel/framework": "laravel", "laravel/lumen-framework": "lumen",
    "symfony/framework-bundle": "symfony", "slim/slim": "slim", "livewire/livewire": "livewire",
    "inertiajs/inertia-laravel": "inertia", "doctrine/orm": "doctrine", "twig/twig": "twig",
    "symfony/twig-bundle": "twig", "symfony/messenger": "messenger", "laravel/horizon": "horizon",
    "filament/filament": "filament", "api-platform/core": "api-platform",
}  # fmt: skip
_NAMESPACE = re.compile(r"^\s*namespace\s+([\w\\]+)\s*[;{]")
#: Not indented: an indented `use` is a trait inside a class body, which imports nothing.
_USE = re.compile(r"^use\s+(?!function\b|const\b)\\?((?:\w+\\)*)(\w+|\{[^}]+\})(?:\s+as\s+(\w+))?")


# -- units ---------------------------------------------------------------------------------


def _path_repositories(composer: Composer) -> list[str]:
    repositories = composer.data.get("repositories")
    rows = repositories.values() if isinstance(repositories, dict) else repositories or []
    return [
        row["url"] for row in rows
        if isinstance(row, dict) and row.get("type") == "path" and isinstance(row.get("url"), str)
    ]  # fmt: skip


def _linked(composer: Composer, others: list[Composer]) -> dict[str, str]:
    """``name -> folder`` of the packages this one's ``path`` repositories point at."""
    out: dict[str, str] = {}
    for url in _path_repositories(composer):
        pattern = glob_to_regex(join("" if composer.folder == "." else composer.folder, url) or ".")
        out.update({o.name: o.folder for o in others if pattern.fullmatch(o.folder)})
    return out


def _unit(composer: Composer) -> Unit:
    data = composer.data
    kind = "php-project" if data.get("type") == "project" else "php-package"
    namespaces: dict[str, list[str]] = {}
    for prefix, folder in composer.psr4:
        namespaces.setdefault(prefix, []).append(folder or ".")
    detail: dict[str, Any] = {"type": data.get("type", "library"), "namespaces": namespaces}
    if isinstance(composer.require.get("php"), str):
        detail["php"] = composer.require["php"]
    repositories = _path_repositories(composer)
    if repositories:
        detail["path_repositories"] = repositories
    scripts = data.get("scripts")
    hooks = sorted(k for k in scripts if _HOOK.match(k)) if isinstance(scripts, dict) else []
    if hooks:
        detail["composer_hooks"] = hooks
    tech = ["php"] + [t for p, t in FRAMEWORKS.items() if p in composer.require]
    return Unit(kind, composer.name, composer.folder, composer.manifest, tech, detail)


def _dependencies(composer: Composer, others: list[Composer], lines: list[str]) -> list[Dependency]:
    """``require`` only, as Composer installs it in production. A package that lives in this
    source (a ``path`` repository, or simply another composer.json here) is a ``project`` link."""
    local = {o.name for o in others if o is not composer} | set(_linked(composer, others))
    return [
        Dependency(composer.name, package, "project" if package in local else "package",
                   composer.manifest, line_of(lines, package))
        for package in composer.require
        if not _PLATFORM.match(package)
    ]  # fmt: skip


def _command(value: Any) -> str:
    if isinstance(value, list):
        value = " && ".join(str(v) for v in value)
    text = str(value)
    return text if len(text) <= 80 else text[:77] + "..."


def _entries(composer: Composer, lines: list[str]) -> list[EntryPoint]:
    out: list[EntryPoint] = []
    scripts = composer.data.get("scripts")
    for name, value in (scripts if isinstance(scripts, dict) else {}).items():
        if _HOOK.match(name):
            continue
        out.append(
            EntryPoint("script", name, composer.manifest, line_of(lines, name),
                       f"Someone runs `composer {name}` ({_command(value)}).", trigger_kind="person")
        )  # fmt: skip
    binaries = composer.data.get("bin")
    for binary in [binaries] if isinstance(binaries, str) else binaries or []:
        if isinstance(binary, str):
            path = join("" if composer.folder == "." else composer.folder, binary)
            out.append(
                EntryPoint("cli", binary.rsplit("/", 1)[-1], path, 1,
                           "Someone runs the program Composer links into `vendor/bin`.",
                           trigger_kind="person")
            )  # fmt: skip
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    every = composers(files)
    for composer in every:
        lines = files.lines(composer.manifest)
        found.units.append(_unit(composer))
        found.dependencies += _dependencies(composer, every, lines)
        found.entry_points += _entries(composer, lines)
    return found


# -- names to files --------------------------------------------------------------------------


def _context(index: RefIndex, origin: str) -> tuple[str, dict[str, str]]:
    """``(namespace, {alias: full name})`` of one file: what PHP resolves a bare name against."""
    cache: dict[str, tuple[str, dict[str, str]]] = index.cache.setdefault("php-context", {})
    if origin not in cache:
        namespace, imports = "", {}
        for line in index.files.lines(origin):
            if "use" not in line and "namespace" not in line:
                continue
            declared = _NAMESPACE.match(line)
            if declared:
                namespace = declared.group(1)
            used = _USE.match(line)
            if used:
                for full, alias in _imported(used):
                    imports[alias or full.rsplit("\\", 1)[-1]] = full
        cache[origin] = (namespace, imports)
    return cache[origin]


def _imported(used: re.Match[str]) -> list[tuple[str, str | None]]:
    """``(full name, alias)`` for each class a ``use`` line imports, groups expanded."""
    base, last, alias = used.group(1), used.group(2), used.group(3)
    if not last.startswith("{"):
        return [(base + last, alias)]
    out: list[tuple[str, str | None]] = []
    for member in last.strip("{}").split(","):
        name, _, renamed = member.strip().partition(" as ")
        if name and not name.startswith(("function ", "const ")):
            out.append((base + name.strip(), renamed.strip() or None))
    return out


def _full(index: RefIndex, origin: str, name: str) -> str | None:
    """PHP's rule for a name with no leading backslash. None when a ``use`` line imports it."""
    namespace, imports = _context(index, origin)
    first, _, rest = name.partition("\\")
    if first in imports:
        return f"{imports[first]}\\{rest}" if rest else None
    return f"{namespace}\\{name}" if namespace else name


@resolver("php-class")
def php_class(index: RefIndex, origin: str, target: str) -> str | None:
    return class_file(index, target)


@resolver("php-use")
def php_use(index: RefIndex, origin: str, target: str) -> list[str]:
    """An import is a full name. A trait used in a class body follows the namespace rules."""
    base, brace, group = target.partition("{")
    names = [base + m.strip().partition(" as ")[0] for m in group.rstrip("}").split(",")]
    paths = [class_file(index, name) for name in (names if brace else [target])]
    return [p for p in paths if p] or _named(index, origin, target)


def _named(index: RefIndex, origin: str, target: str) -> list[str]:
    """Files of the comma-separated names in ``target``, resolved as the origin file would."""
    out: list[str] = []
    for name in target.split(","):
        full = _full(index, origin, name.strip())
        path = class_file(index, full) if full else None
        if path:
            out.append(path)
    return out


@resolver("php-include")
def php_include(index: RefIndex, origin: str, target: str) -> str | None:
    """A literal include: beside the file (``__DIR__``), else from the package root."""
    prefix, _, relative = target.rpartition(":")
    here = origin.rpartition("/")[0]
    if "dirname" in prefix:
        here = here.rpartition("/")[0]
    bases = [here] if prefix else [here, unit_root(index, origin), ""]
    for base in bases:
        path = index.join(base, relative)
        if index.exists(path):
            return path
    return None


@resolver("php-name")
def php_name(index: RefIndex, origin: str, target: str) -> list[str]:
    return _named(index, origin, target)
