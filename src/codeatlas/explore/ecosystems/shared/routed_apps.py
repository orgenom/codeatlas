"""What the file-routed web packs (nuxt, sveltekit, remix, vue) all need to ask of a source.

Which folder an app lives in, what its package is called, which packages list a
dependency, and one entry candidate for a whole surface. No pack owns these.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable
from typing import Any

from ...survey import EntryPoint, Literal, SourceFiles

SECTIONS = ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies")
#: Declarations, tests and mocks: not the program.
NOT_PROGRAM = re.compile(r"\.d\.[cm]?ts$|\.(?:test|spec)\.\w+$|(?:^|/)__(?:tests|mocks)__/")
#: NODE_ENV is set by the tool that runs the app. It is not configuration.
_ENV = re.compile(
    r"""\bprocess\.env(?:\.(?!NODE_ENV\b)([A-Za-z_]\w*)|\[\s*['"]([A-Za-z_]\w*)['"]\s*\])"""
)


def folder(path: str) -> str:
    return path.rpartition("/")[0]


def under(root: str, path: str) -> bool:
    """Whether ``path`` is inside ``root``. ``""`` is the source root."""
    return not root or path.startswith(root + "/")


def join(*parts: str) -> str:
    return "/".join(p for p in parts if p)


def nearest(path: str, folders: Iterable[str]) -> str | None:
    """The deepest of ``folders`` that contains ``path``."""
    inside = [f for f in folders if under(f, path)]
    return max(inside, key=len) if inside else None


def stem(name: str, extensions: tuple[str, ...]) -> str | None:
    """A file name without its extension, if the extension is one of ``extensions``."""
    return name[: name.rfind(".")] if name.lower().endswith(extensions) else None


def config_roots(paths: list[str], config: re.Pattern[str]) -> list[tuple[str, str]]:
    """``(folder, config file)`` for every file whose name fully matches ``config``."""
    return sorted((folder(p), p) for p in paths if config.fullmatch(p.rsplit("/", 1)[-1].lower()))


def own_files(root: str, roots: Iterable[str], files: SourceFiles) -> list[str]:
    """The files of the app at ``root``: under it, and not under a deeper app."""
    roots = list(roots)
    return [f for f in files.files if under(root, f) and nearest(f, roots) == root]


def manifest(root: str, files: SourceFiles) -> dict[str, Any]:
    """The ``package.json`` beside an app, or an empty table."""
    try:
        data = json.loads(files.text(join(root, "package.json")) or "")
    except json.JSONDecodeError:
        return {}
    return data if isinstance(data, dict) else {}


def dependencies(data: dict[str, Any]) -> set[str]:
    return {dep for key in SECTIONS if isinstance(data.get(key), dict) for dep in data[key]}


def depending_on(files: SourceFiles, names: Iterable[str]) -> list[str]:
    """Folders of the ``package.json`` files that list one of ``names``. ``""`` is the root."""
    wanted = set(names)
    return [
        folder(path)
        for path in files.named("package.json")
        if wanted & dependencies(manifest(folder(path), files))
    ]


def package_name(root: str, files: SourceFiles) -> str:
    """The package name beside the config, or the folder."""
    name = manifest(root, files).get("name")
    if isinstance(name, str) and name:
        return name
    return root.rsplit("/", 1)[-1] if root else files.root.name


def group(what: str, noun: str, paths: list[str], trigger: str, kind: str) -> EntryPoint:
    """One candidate for a whole surface: forty pages are one line with a count."""
    paths = sorted(paths)
    name = paths[0] if len(paths) == 1 else f"{len(paths)} {noun}"
    return EntryPoint(what, name, paths[0], 1, trigger, count=len(paths), trigger_kind=kind)


def env_literals(files: SourceFiles, paths: Iterable[str]) -> list[Literal]:
    """``process.env.X`` in server-side files of an app, where no backend pack reads them.

    The node-server pack collects the same lines in a package that lists a server
    framework (a Remix app behind Express). The loader reports a line two packs
    find once, so this only has to match the same value on the same line.
    """
    found: list[Literal] = []
    for path in paths:
        if NOT_PROGRAM.search(path):
            continue
        for number, line in enumerate(files.lines(path), start=1):
            for match in _ENV.finditer(line):
                found.append(Literal("env", match.group(1) or match.group(2), path, number))
    return found
