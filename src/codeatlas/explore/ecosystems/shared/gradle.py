"""Gradle and Maven projects: settings includes, version catalogs, source roots."""

from __future__ import annotations

import re
import tomllib
from dataclasses import dataclass, field

from ...refs import RefIndex

#: ``include(":a", ":b:c")`` or ``include ':a', ':b'``, on one line or several.
#: ``includeBuild`` is a separate build, not a module of this one, and does not match.
_INCLUDE = re.compile(r"""(?<![\w.])include\s*\(?\s*((?:['"][^'"\n]+['"]\s*,?\s*)+)""")


_QUOTED = re.compile(r"""['"]([^'"\n]+)['"]""")


_ROOT_NAME = re.compile(r"""rootProject\.name\s*=\s*['"]([^'"]+)['"]""")


@dataclass
class Catalog:
    """A version catalog: the names build scripts use, to what they stand for."""

    libraries: dict[str, str] = field(default_factory=dict)
    bundles: dict[str, list[str]] = field(default_factory=dict)
    plugins: dict[str, str] = field(default_factory=dict)

    def library(self, accessor: str) -> list[str]:
        """``libs.a.b`` to ``group:artifact``. A bundle gives several. Unknown gives none."""
        parts = accessor.split(".")
        for n in range(len(parts), 0, -1):  # drops a trailing `.get` or `.asProvider`
            key = ".".join(parts[:n])
            if parts[0] == "bundles":
                names = self.bundles.get(".".join(parts[1:n]), [])
                found = [self.libraries[m] for m in names if m in self.libraries]
            else:
                found = [self.libraries[key]] if key in self.libraries else []
            if found:
                return found
        return []


def _alias(name: str) -> str:
    """Gradle turns ``-`` and ``_`` in a catalog alias into ``.`` in the accessor."""
    return re.sub(r"[-_]", ".", name)


def read_catalog(text: str) -> Catalog:
    catalog = Catalog()
    try:
        data = tomllib.loads(text)
    except tomllib.TOMLDecodeError:
        return catalog
    for alias, spec in (data.get("libraries") or {}).items():
        if isinstance(spec, str):
            module = ":".join(spec.split(":")[:2])
        elif isinstance(spec, dict):
            module = spec.get("module") or f"{spec.get('group', '')}:{spec.get('name', '')}"
        else:
            continue
        catalog.libraries[_alias(alias)] = str(module)
    for alias, members in (data.get("bundles") or {}).items():
        if isinstance(members, list):
            catalog.bundles[_alias(alias)] = [_alias(str(m)) for m in members]
    for alias, spec in (data.get("plugins") or {}).items():
        plugin = spec.get("id") if isinstance(spec, dict) else str(spec).split(":")[0]
        if plugin:
            catalog.plugins[_alias(alias)] = str(plugin)
    return catalog


@dataclass
class Settings:
    """One ``settings.gradle``: the build's name and the folders of its modules."""

    name: str | None = None
    #: Folder to Gradle project path. A `projectDir` moved by the script is not followed.
    projects: dict[str, str] = field(default_factory=dict)


def read_settings(text: str, root: str) -> Settings:
    settings = Settings()
    if match := _ROOT_NAME.search(text):
        settings.name = match.group(1)
    for match in _INCLUDE.finditer(text):
        for path in _QUOTED.findall(match.group(1)):
            folder = path.strip(":").replace(":", "/")
            if folder:
                where = folder if root == "." else f"{root}/{folder}"
                settings.projects[where] = ":" + path.strip(":")
    return settings


LANGUAGE_DIRS = {".java": "java", ".kt": "kotlin", ".scala": "scala", ".groovy": "groovy"}


PACKAGE_LINE = re.compile(r"^\s*package\s+([\w.]+)")


#: A source root: `src/main/java`, `src/test/kotlin`, and other source sets of the same shape.
_SOURCE_ROOT = re.compile(r"(?:^|/)src/[^/]+/(?:java|kotlin|scala|groovy)/")


#: A type declared at column 0, so nested and local types are not indexed.
_TYPE = re.compile(
    r"^(?:(?:public|internal|private|abstract|final|sealed|non-sealed|open|data|enum|annotation"
    r"|value|inline|fun|expect|actual|strictfp)\s+)*"
    r"(?:class|interface|object|record|enum|@interface|typealias)\s+(\w+)"
)


#: A top-level Kotlin function or property, which other files import by name.
_MEMBER = re.compile(
    r"^(?:(?:public|internal|inline|suspend|const|tailrec|operator|infix|expect|actual)\s+)*"
    r"(?:fun|val|var)\s+(?:<[^>]*>\s*)?(?:[\w<>?, ]+\.)?(\w+)"
)


#: How far down a file the `package` line is looked for. Licence headers come first.
_HEADER = 200


@dataclass
class Sources:
    """Full names to the files that declare them, read once per survey."""

    #: ``a.b.Name`` to files. A type, or a top-level Kotlin function or property.
    names: dict[str, list[str]] = field(default_factory=dict)
    #: Package to its types by simple name. Used where no import names the type.
    types: dict[str, dict[str, list[str]]] = field(default_factory=dict)
    package: dict[str, str] = field(default_factory=dict)
    used: dict[str, tuple[set[str], set[str]]] = field(default_factory=dict)


def _package_of(path: str, lines: list[str]) -> str:
    for line in lines[:_HEADER]:
        if match := PACKAGE_LINE.match(line):
            return match.group(1)
    under = _SOURCE_ROOT.split(path, maxsplit=1)
    return under[1].rpartition("/")[0].replace("/", ".") if len(under) == 2 else ""


def source_sets(index: RefIndex) -> Sources:
    if "jvm" in index.cache:
        return index.cache["jvm"]
    out = Sources()
    for path in sorted(index.all):
        if not path.lower().endswith(tuple(LANGUAGE_DIRS)):
            continue
        lines = index.files.lines(path)
        package = out.package[path] = _package_of(path, lines)
        types = {path.rsplit("/", 1)[-1].rsplit(".", 1)[0]}
        types.update(m.group(1) for line in lines if (m := _TYPE.match(line)))
        members: set[str] = set()
        if path.lower().endswith(".kt"):
            members.update(m.group(1) for line in lines if (m := _MEMBER.match(line)))
        for name in types | members:
            out.names.setdefault(f"{package}.{name}" if package else name, []).append(path)
        for name in types:
            out.types.setdefault(package, {}).setdefault(name, []).append(path)
    index.cache["jvm"] = out
    return out


def _module(path: str) -> str:
    """The folder that holds a file's `src`: its Maven module or Gradle project."""
    match = re.search(r"(?:^|/)src/", path)
    return path[: match.start()] if match else ""


def pick_build_file(paths: list[str], origin: str) -> str | None:
    """One file for a name. With several, the one in the origin's own module, else none."""
    choices = [p for p in paths if p != origin]
    if len(choices) > 1:
        choices = [p for p in choices if _module(p) == _module(origin)]
    return choices[0] if len(choices) == 1 else None
