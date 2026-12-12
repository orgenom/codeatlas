"""JVM: Maven modules, Gradle projects, and imports resolved to files.

Build files say what is built and which module needs which. Source files say
their package on the ``package`` line, so a type's full name is read from the
file itself, with the folder under a source root (``src/main/java``) as the
fallback. Line patterns live in ``pack.toml``.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any
from xml.parsers import expat

from ...refs import RefIndex
from ...survey import Dependency, Findings, SourceFiles, Unit
from .. import resolver, unit_of
from ..shared.gradle import (
    LANGUAGE_DIRS,
    PACKAGE_LINE,
    Catalog,
    pick_build_file,
    read_catalog,
    read_settings,
    source_sets,
)

# -- Maven --------------------------------------------------------------------------------

_DEPENDENCY = re.compile(r"^project/(?:profiles/profile/)?dependencies/dependency$")
_OWN = {
    "project/artifactId": "artifact",
    "project/groupId": "group",
    "project/packaging": "packaging",
    "project/parent/artifactId": "parent",
    "project/parent/groupId": "parent_group",
}


@dataclass
class Pom:
    """What one ``pom.xml`` says about its module. Property placeholders stay as written."""

    own: dict[str, str] = field(default_factory=dict)
    modules: list[str] = field(default_factory=list)
    #: ``(groupId, artifactId, line)``. ``dependencyManagement`` and plugin dependencies are
    #: left out: they pin versions or serve the build, they are not what the module uses.
    dependencies: list[tuple[str, str, int]] = field(default_factory=list)
    plugins: list[str] = field(default_factory=list)
    main_class: str | None = None


def read_pom(text: str) -> Pom | None:
    """Parse a POM. None when it is not well-formed XML."""
    pom = Pom()
    stack: list[str] = []
    chars: list[str] = []
    current: dict[str, Any] = {}
    parser = expat.ParserCreate()

    def start(name: str, _attrs: dict[str, str]) -> None:
        stack.append(name)
        chars.clear()
        if _DEPENDENCY.match("/".join(stack)):
            current.clear()
            current["line"] = parser.CurrentLineNumber

    def end(name: str) -> None:
        path = "/".join(stack)
        text = "".join(chars).strip()
        stack.pop()
        chars.clear()
        if path in _OWN:
            pom.own[_OWN[path]] = text
        elif path.endswith("/modules/module") and text:
            pom.modules.append(text)
        elif _DEPENDENCY.match(path):
            if current.get("artifactId"):
                pom.dependencies.append(
                    (current.get("groupId", ""), current["artifactId"], current["line"])
                )
        elif _DEPENDENCY.match(path.rpartition("/")[0]):
            current[name] = text
        elif path.endswith("plugins/plugin/artifactId") and text not in pom.plugins:
            pom.plugins.append(text)
        elif name in ("mainClass", "start-class") and text:
            pom.main_class = text

    parser.StartElementHandler = start
    parser.EndElementHandler = end
    parser.CharacterDataHandler = chars.append
    try:
        parser.Parse(text, True)
    except expat.ExpatError:
        return None
    return pom


def _folder(path: str) -> str:
    return path.rpartition("/")[0] or "."


def _leaf(folder: str, files: SourceFiles) -> str:
    return files.root.name if folder == "." else folder.rsplit("/", 1)[-1]


def _detail(**values: Any) -> dict[str, Any]:
    return {key: value for key, value in values.items() if value}


def _maven(files: SourceFiles, found: Findings) -> None:
    poms: dict[str, tuple[str, Pom]] = {}
    for manifest in files.named("pom.xml"):
        pom = read_pom(files.text(manifest) or "") or Pom()
        poms[manifest] = (pom.own.get("artifact") or _leaf(_folder(manifest), files), pom)
    here = {name for name, _ in poms.values()}
    for manifest, (name, pom) in poms.items():
        parent = pom.own.get("parent")
        detail = _detail(
            group=pom.own.get("group") or pom.own.get("parent_group"),
            packaging=pom.own.get("packaging"),
            parent=f"{pom.own.get('parent_group', '')}:{parent}" if parent else None,
            modules=pom.modules,
            plugins=pom.plugins,
            main_class=pom.main_class,
        )
        found.units.append(
            Unit("maven-module", name, _folder(manifest), manifest, ["jvm", "maven"], detail)
        )
        for group, artifact, line in pom.dependencies:
            if artifact in here and artifact != name:
                found.dependencies.append(Dependency(name, artifact, "project", manifest, line))
            elif artifact not in here:
                on = f"{group}:{artifact}" if group else artifact
                found.dependencies.append(Dependency(name, on, "package", manifest, line))


# -- Gradle -------------------------------------------------------------------------------

_SETTINGS = ("settings.gradle", "settings.gradle.kts")
_BUILDS = ("build.gradle", "build.gradle.kts")
_WRAP = r"""^\s*(\w+)\s*\(?\s*(?:(?:enforcedP|p)latform\s*\(\s*)?"""
_ON_PROJECT = re.compile(_WRAP + r"""project\(\s*(?:path\s*[:=]\s*)?['"](:[^'"]*)['"]""")
_ON_COORDINATE = re.compile(_WRAP + r"""['"]([\w.\-]+:[\w.\-]+)(?::[^'"]*)?['"]""")
_ON_CATALOG = re.compile(_WRAP + r"""libs\.([\w.]+)""")
#: The word before a dependency must be a configuration, or `exclude("a:b")` would count.
_CONFIGURATION = re.compile(
    r"^(?:implementation|api|compileOnly|runtimeOnly|kapt|ksp|annotationProcessor|classpath)$"
    r"|[a-z](?:Implementation|Api|CompileOnly|RuntimeOnly|Kapt|Ksp|AnnotationProcessor)$"
)
_PLUGIN = re.compile(
    r"""^\s*id\s*\(?\s*['"]([\w.\-]+)['"]|\bapply\s*\(?\s*plugin\s*[:=]\s*['"]([\w.\-]+)['"]"""
)
_KOTLIN_PLUGIN = re.compile(r"""^\s*kotlin\(\s*"([\w.\-]+)"\s*\)""")
_ALIAS_PLUGIN = re.compile(r"\balias\(\s*libs\.plugins\.([\w.]+)\s*\)")
_MAIN_CLASS = re.compile(r"""\bmainClass(?:Name)?(?:\.set\(|\s*=)\s*['"]([\w.$]+)['"]""")


def _nearest(folder: str, known: dict[str, Any]) -> str | None:
    """The deepest key of ``known`` that is ``folder`` or a folder above it."""
    best: str | None = None
    for root in known:
        inside = root == "." or folder == root or folder.startswith(root + "/")
        if inside and (best is None or len(root) > len(best) or best == "."):
            best = root
    return best


def _plugins(lines: list[str], catalog: Catalog) -> list[str]:
    out: list[str] = []
    for line in lines:
        if match := _PLUGIN.search(line):
            out.append(match.group(1) or match.group(2))
        elif match := _KOTLIN_PLUGIN.match(line):
            out.append(f"org.jetbrains.kotlin.{match.group(1)}")
        elif match := _ALIAS_PLUGIN.search(line):
            out.append(catalog.plugins.get(match.group(1), f"libs.plugins.{match.group(1)}"))
    return list(dict.fromkeys(out))


def _gradle_dependencies(lines: list[str], catalog: Catalog) -> list[tuple[str, str, int]]:
    """``(kind, target, line)``: ``project`` with a Gradle path, or ``package`` with a module."""
    out: list[tuple[str, str, int]] = []
    for number, line in enumerate(lines, start=1):
        for kind, pattern in (
            ("project", _ON_PROJECT),
            ("package", _ON_COORDINATE),
            ("catalog", _ON_CATALOG),
        ):
            match = pattern.match(line)
            if not match or not _CONFIGURATION.search(match.group(1)):
                continue
            if kind == "catalog":
                out += [("package", module, number) for module in catalog.library(match.group(2))]
            else:
                out.append((kind, match.group(2), number))
            break
    return out


def _gradle(files: SourceFiles, found: Findings) -> None:
    settings = {
        _folder(path): read_settings(files.text(path) or "", _folder(path))
        for path in files.named(*_SETTINGS)
    }
    catalogs: dict[str, Catalog] = {}
    for path in files.named("libs.versions.toml"):
        folder = _folder(path)
        home = _folder(folder) if folder.rsplit("/", 1)[-1] == "gradle" else folder
        catalogs[home] = read_catalog(files.text(path) or "")
    builds = {_folder(path): path for path in files.named(*_BUILDS)}
    names: dict[str, str] = {}
    for folder in builds:
        own = settings.get(folder)
        names[folder] = (own.name if own and own.name else None) or _leaf(folder, files)
    for folder, manifest in builds.items():
        root = _nearest(folder, settings)
        catalog = catalogs.get(_nearest(folder, catalogs) or "", Catalog())
        lines = files.lines(manifest)
        main = next((m.group(1) for line in lines if (m := _MAIN_CLASS.search(line))), None)
        project = ":" if folder == root else settings[root].projects.get(folder) if root else None
        detail = _detail(project=project, plugins=_plugins(lines, catalog), main_class=main)
        name = names[folder]
        found.units.append(
            Unit("gradle-project", name, folder, manifest, ["jvm", "gradle"], detail)
        )
        for kind, target, line in _gradle_dependencies(lines, catalog):
            if kind == "project":
                relative = target.strip(":").replace(":", "/")
                base = root or "."
                where = (relative if base == "." else f"{base}/{relative}") if relative else base
                target = names.get(where) or target.rsplit(":", 1)[-1]
                if where == folder:
                    continue
            found.dependencies.append(Dependency(name, target, kind, manifest, line))


def _languages(files: SourceFiles, units: list[Unit]) -> None:
    """Add the languages found in each unit's folder to its ``tech``."""
    folders = [unit.path for unit in units]
    seen: dict[str, set[str]] = {}
    for path in files.with_suffix(*LANGUAGE_DIRS):
        seen.setdefault(unit_of(path, folders), set()).add(
            LANGUAGE_DIRS[path[path.rfind(".") :].lower()]
        )
    for unit in units:
        unit.tech += sorted(seen.get(unit.path, ()))


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    _maven(files, found)
    _gradle(files, found)
    _languages(files, found.units)
    return found


# -- imports ------------------------------------------------------------------------------

_IMPORTED = re.compile(r"^\s*import\s+(?:static\s+)?[\w.]*?(\w+)\s*(?:;|$|\s+as\s+(\w+))")
_WORD = re.compile(r"[A-Za-z_]\w*")
_COMMENT = ("//", "*", "/*")


def _used(index: RefIndex, origin: str) -> tuple[set[str], set[str]]:
    """Words in a file's code lines, and the simple names its explicit imports bring in."""
    cache = source_sets(index).used
    if origin not in cache:
        words: set[str] = set()
        imported: set[str] = set()
        for line in index.files.lines(origin):
            if match := _IMPORTED.match(line):
                imported.add(match.group(2) or match.group(1))
            elif not line.lstrip().startswith(_COMMENT) and not PACKAGE_LINE.match(line):
                words.update(_WORD.findall(line))
        cache[origin] = (words, imported)
    return cache[origin]


def _mentioned(index: RefIndex, origin: str, package: str) -> list[str]:
    """Types of ``package`` that ``origin`` names in its code and does not import from elsewhere."""
    words, imported = _used(index, origin)
    out: set[str] = set()
    for name, paths in source_sets(index).types.get(package, {}).items():
        if name in words and name not in imported:
            found = pick_build_file(paths, origin)
            if found:
                out.add(found)
    return sorted(out)


@resolver("jvm-import")
def resolve_import(index: RefIndex, origin: str, target: str) -> str | None:
    """``a.b.C``, ``a.b.C.Inner`` or ``a.b.C.member``: the longest prefix this source declares."""
    names = source_sets(index).names
    parts = target.split(".")
    for n in range(len(parts), 0, -1):
        paths = names.get(".".join(parts[:n]))
        if paths:
            return pick_build_file(paths, origin)
    return None


@resolver("jvm-wildcard")
def resolve_wildcard(index: RefIndex, origin: str, target: str) -> str | list[str] | None:
    """``a.b.*``: the members of a type (static import), or the package's types the file names."""
    if target in source_sets(index).types:
        return _mentioned(index, origin, target)
    return resolve_import(index, origin, target)


@resolver("jvm-package")
def resolve_package(index: RefIndex, origin: str, target: str) -> list[str]:
    """The ``package`` line: the same-package types this file uses with no import."""
    if source_sets(index).package.get(origin) != target:
        return []
    return _mentioned(index, origin, target)
