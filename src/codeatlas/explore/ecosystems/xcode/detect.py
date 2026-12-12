"""Xcode: targets and their sources from ``project.pbxproj``, and the manifests around it.

``project.pbxproj`` is an old-style (NeXT) property list: ``{ key = value; }`` dictionaries,
``( a, b, )`` arrays, quoted or bare strings and ``/* comments */``. ``parse_plist`` reads that
shape and never raises: a stray token is skipped and a missing bracket closes at the end.

What is read from it: every target (native, aggregate, legacy) with its product type, target
and package dependencies, the files of its Sources and Resources phases resolved through the
group tree to paths, folders synchronised with the file system (Xcode 16), configuration names
and a handful of build settings. What is not: ``.xcconfig`` files and inherited settings,
``$(VARIABLES)`` in paths, per-configuration differences (the Release value is taken, or the
first), build rules, script phase bodies, copy phases, cross-project file references and
schemes.

XcodeGen's ``project.yml`` and Tuist's ``Project.swift`` are the source of truth where they
exist: a project file beside one of them is generated, and is not read for units.
"""

from __future__ import annotations

import plistlib
import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

from ...refs import RefIndex
from ...survey import Dependency, Findings, Literal, SourceFiles, Unit
from .. import resolver
from ..shared.contract_files import flow_list, yaml_items
from ..shared.swift_source import (
    blank_comments,
    calls,
    join,
    line_of,
    list_arg,
    module_name,
    representative,
    string_arg,
    strings,
    swift_modules,
)

#: A project file larger than the survey's read limit is still read, up to this size.
MAX_PROJECT = 32 * 1024 * 1024
_TOKEN = re.compile(
    r"""//[^\n]*|/\*.*?\*/
      |"(?P<quoted>(?:\\.|[^"\\])*)"
      |<[0-9a-fA-F\s]*>
      |(?P<mark>[{}()=;,])
      |(?P<bare>(?:(?!/\*)[^\s{}()=;,"])+)""",
    re.S | re.X,
)
_OBJECT_LINE = re.compile(r"^\s*(\w+)\s*(?:/\*.*?\*/)?\s*=\s*\{")
_BUNDLE_ID = re.compile(r'\bPRODUCT_BUNDLE_IDENTIFIER\s*=\s*"?([\w.$(){}:-]+)"?\s*;')
_PREFIX = "com.apple.product-type."
#: Product type (without the common prefix) to unit kind. Longest prefix wins.
KINDS = {
    "application.watchapp": "xcode-watch-app",
    "application.on-demand-install-capable": "xcode-app-clip",
    "application": "xcode-app",
    "watchkit": "xcode-app-extension",
    "app-extension": "xcode-app-extension",
    "extensionkit-extension": "xcode-app-extension",
    "tv-app-extension": "xcode-app-extension",
    "xcode-extension": "xcode-app-extension",
    "framework": "xcode-framework",
    "library": "xcode-library",
    "bundle.unit-test": "xcode-unit-tests",
    "bundle.ui-testing": "xcode-ui-tests",
    "bundle": "xcode-bundle",
    "tool": "xcode-tool",
    "xpc-service": "xcode-xpc-service",
    "system-extension": "xcode-system-extension",
    "driver-extension": "xcode-system-extension",
}
#: Tuist ``product:`` cases and XcodeGen shorthands, as product types.
_PRODUCTS = {
    "app": "application", "appClip": "application.on-demand-install-capable",
    "appExtension": "app-extension", "extensionKitExtension": "extensionkit-extension",
    "framework": "framework", "staticFramework": "framework.static",
    "staticLibrary": "library.static", "dynamicLibrary": "library.dynamic",
    "unitTests": "bundle.unit-test", "uiTests": "bundle.ui-testing", "bundle": "bundle",
    "commandLineTool": "tool", "watch2App": "application.watchapp2",
    "watch2Extension": "watchkit2-extension", "xpc": "xpc-service",
    "systemExtension": "system-extension", "macro": "tool",
}  # fmt: skip
_SETTINGS = {
    "PRODUCT_BUNDLE_IDENTIFIER": "bundle_id",
    "INFOPLIST_FILE": "info_plist",
    "CODE_SIGN_ENTITLEMENTS": "entitlements",
    "SWIFT_OBJC_BRIDGING_HEADER": "bridging_header",
    "SDKROOT": "sdk",
    "TEST_TARGET_NAME": "tests_target",
    "PRODUCT_MODULE_NAME": "module",
}
_CODE = (".swift", ".m", ".mm", ".c", ".cc", ".cpp")
_WIDGET_POINT = "com.apple.widgetkit-extension"


def parse_plist(text: str) -> Any:
    """An old-style property list as dicts, lists and strings. Tolerant: it never raises."""
    tokens: list[tuple[bool, str]] = []  # (is punctuation, text)
    for match in _TOKEN.finditer(text):
        if match.group("mark"):
            tokens.append((True, match.group("mark")))
        elif match.group("quoted") is not None:
            tokens.append((False, match.group("quoted").replace('\\"', '"')))
        elif match.group("bare"):
            tokens.append((False, match.group("bare")))
    at = 0
    total = len(tokens)

    def mark(char: str) -> bool:
        return at < total and tokens[at] == (True, char)

    def value() -> Any:
        nonlocal at
        if at >= total:
            return ""
        is_mark, word = tokens[at]
        at += 1
        if not is_mark:
            return word
        if word == "{":
            table: dict[str, Any] = {}
            while at < total and not mark("}"):
                is_mark, key = tokens[at]
                at += 1
                if is_mark:
                    continue  # a stray separator
                if mark("="):
                    at += 1
                    table[key] = value()
                if mark(";"):
                    at += 1
            at += 1
            return table
        if word == "(":
            items: list[Any] = []
            while at < total and not mark(")"):
                if tokens[at][0] and tokens[at][1] not in "({":
                    at += 1  # a comma, or a stray separator
                else:
                    items.append(value())
            at += 1
            return items
        return ""

    return value()


def read_big(files: SourceFiles, path: str) -> str | None:
    """A file's text even when it is over the survey's read limit. Project files get large."""
    text = files.text(path)
    if text is not None:
        return text
    try:
        file = files.root / path
        if file.stat().st_size > MAX_PROJECT:
            return None
        return file.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None


def _list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def _dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _text(value: Any) -> str:
    return value if isinstance(value, str) else ""


def kind_of(product_type: str) -> str:
    """The unit kind of a product type such as ``com.apple.product-type.app-extension``."""
    short = product_type.removeprefix(_PREFIX)
    for prefix in sorted(KINDS, key=len, reverse=True):
        if short.startswith(prefix):
            return KINDS[prefix]
    return "xcode-target"


@dataclass
class Target:
    """One target, wherever it was declared: a project file, project.yml or Project.swift."""

    name: str
    product_type: str
    manifest: str
    line: int
    #: The folder holding the manifest's project: paths in settings are relative to it.
    base: str = "."
    #: Source files compiled into the target, as paths of this source.
    sources: list[str] = field(default_factory=list)
    resources: list[str] = field(default_factory=list)
    #: Folders whose whole content belongs to the target.
    folders: list[str] = field(default_factory=list)
    #: ``(name, kind, line)``: kind is ``project`` for a target or local package, else ``package``.
    needs: list[tuple[str, str, int]] = field(default_factory=list)
    settings: dict[str, str] = field(default_factory=dict)
    configurations: list[str] = field(default_factory=list)
    extra: dict[str, Any] = field(default_factory=dict)

    @property
    def module(self) -> str:
        return module_name(self.settings.get("module") or self.name)


class Project:
    """One ``project.pbxproj``: its object table, and paths worked out through the group tree."""

    def __init__(self, files: SourceFiles, path: str, text: str) -> None:
        self.files = files
        self.path = path
        #: The folder that holds the ``.xcodeproj`` bundle.
        self.folder = path.rsplit("/", 2)[0] if path.count("/") >= 2 else "."
        root = _dict(parse_plist(text))
        self.objects: dict[str, dict[str, Any]] = {
            key: obj for key, obj in _dict(root.get("objects")).items() if isinstance(obj, dict)
        }
        self.project = self.obj(root.get("rootObject"))
        self.lines: dict[str, int] = {}
        for number, line in enumerate(text.splitlines(), start=1):
            if match := _OBJECT_LINE.match(line):
                self.lines.setdefault(match.group(1), number)
        self.parents: dict[str, str] = {}
        for key, obj in self.objects.items():
            for child in _list(obj.get("children")):
                if isinstance(child, str):
                    self.parents.setdefault(child, key)
        self._paths: dict[str, str | None] = {}

    def obj(self, key: Any) -> dict[str, Any]:
        return self.objects.get(key, {}) if isinstance(key, str) else {}

    def path_of(self, key: str, depth: int = 0) -> str | None:
        """Where a file reference or group is, relative to the source. None if outside it."""
        if key in self._paths:
            return self._paths[key]
        obj = self.obj(key)
        tree = _text(obj.get("sourceTree"))
        written = _text(obj.get("path"))
        parent = self.parents.get(key)
        if "$(" in written or depth > 40:
            found = None
        elif tree == "SOURCE_ROOT" or (tree == "<group>" and parent is None):
            base = join(self.folder, _text(self.project.get("projectDirPath")))
            found = join(base, written)
        elif tree == "<group>" and parent is not None:
            above = self.path_of(parent, depth + 1)
            found = join(above, written) if above is not None else None
        else:
            found = None  # absolute, or inside the SDK or the build folder
        self._paths[key] = found
        return found

    def _files_of(self, key: str) -> list[str]:
        """The files a build file's reference stands for. A variant or version group is several."""
        obj = self.obj(key)
        if obj.get("isa") == "PBXVariantGroup":
            keys = [c for c in _list(obj.get("children")) if isinstance(c, str)]
            return [p for c in keys if (p := self.path_of(c))]
        path = self.path_of(key)
        return [path] if path else []

    def phase_files(self, target: dict[str, Any], isa: str) -> list[str]:
        out: list[str] = []
        for phase in map(self.obj, _list(target.get("buildPhases"))):
            if phase.get("isa") != isa:
                continue
            for build_file in map(self.obj, _list(phase.get("files"))):
                ref = build_file.get("fileRef")
                if isinstance(ref, str):
                    out += [p for p in self._files_of(ref) if p not in out]
        return out

    def settings(self, owner: dict[str, Any]) -> tuple[list[str], dict[str, Any]]:
        """Configuration names of a target or project, and the settings of Release (or the first)."""
        configs = [
            self.obj(k) for k in _list(self.obj(owner.get("buildConfigurationList")).get("buildConfigurations"))
        ]  # fmt: skip
        names = [_text(c.get("name")) for c in configs]
        chosen = next((c for c in configs if c.get("name") == "Release"), configs[0] if configs else {})  # fmt: skip
        return names, _dict(chosen.get("buildSettings"))

    def _needs(self, key: str, target: dict[str, Any]) -> Iterator[tuple[str, str, int]]:
        line = self.lines.get(key, 1)
        for dependency in map(self.obj, _list(target.get("dependencies"))):
            other = self.obj(dependency.get("target"))
            proxy = self.obj(dependency.get("targetProxy"))
            name = _text(other.get("name")) or _text(proxy.get("remoteInfo"))
            if name:
                yield name, "project", line
            elif product := self.obj(dependency.get("productRef")):
                yield from self._product(product, line)
        for product in map(self.obj, _list(target.get("packageProductDependencies"))):
            yield from self._product(product, line)

    def _product(self, product: dict[str, Any], line: int) -> Iterator[tuple[str, str, int]]:
        name = _text(product.get("productName")).removeprefix("plugin:")
        package = self.obj(product.get("package"))
        local = package.get("isa") == "XCLocalSwiftPackageReference" or not package
        if name:
            yield name, "project" if local else "package", line

    def _synced(self, key: str, target: dict[str, Any]) -> tuple[list[str], list[str]]:
        """Folders Xcode 16 keeps in step with the disk, and the code files they give the target."""
        folders: list[str] = []
        sources: list[str] = []
        for group_key in _list(target.get("fileSystemSynchronizedGroups")):
            folder = self.path_of(group_key) if isinstance(group_key, str) else None
            if not folder:
                continue
            left_out: set[str] = set()
            for rule in map(self.obj, _list(self.obj(group_key).get("exceptions"))):
                if rule.get("target") == key:
                    left_out |= {join(folder, _text(p)) for p in _list(rule.get("membershipExceptions"))}  # fmt: skip
            folders.append(folder)
            prefix = "" if folder == "." else folder + "/"
            sources += [
                p for p in self.files.files
                if p.startswith(prefix) and p.endswith(_CODE) and p not in left_out
            ]  # fmt: skip
        return folders, sources

    def targets(self) -> list[Target]:
        out: list[Target] = []
        _, shared = self.settings(self.project)
        for key in _list(self.project.get("targets")):
            obj = self.obj(key)
            name = _text(obj.get("name"))
            if not name:
                continue
            names, own = self.settings(obj)
            merged = {**shared, **own}
            folders, synced = self._synced(key, obj)
            sources = [p for p in self.phase_files(obj, "PBXSourcesBuildPhase") if p not in synced]
            target = Target(
                name=name,
                product_type=_text(obj.get("productType")) or _text(obj.get("isa")),
                manifest=self.path,
                line=self.lines.get(key, 1),
                base=self.folder,
                sources=sources + synced,
                resources=self.phase_files(obj, "PBXResourcesBuildPhase"),
                folders=folders,
                needs=list(dict.fromkeys(self._needs(key, obj))),
                settings={short: _text(merged[k]) for k, short in _SETTINGS.items() if _text(merged.get(k))},
                configurations=names,
            )  # fmt: skip
            scripts = [
                _text(p.get("name")) for p in map(self.obj, _list(obj.get("buildPhases")))
                if p.get("isa") == "PBXShellScriptBuildPhase" and _text(p.get("name"))
            ]  # fmt: skip
            if scripts:
                target.extra["script_phases"] = scripts
            out.append(target)
        return out


def _xcodegen(files: SourceFiles, manifest: str) -> list[Target]:
    """Targets of an XcodeGen ``project.yml``: type, platform, source folders, dependencies."""
    folder = manifest.rpartition("/")[0] or "."
    found: dict[str, Target] = {}
    for item in yaml_items(files.lines(manifest)):
        path = item.path
        if len(path) < 2 or path[0] != "targets":
            continue
        target = found.setdefault(path[1], Target(path[1], "", manifest, item.line, folder))
        rest, value = path[2:], item.value
        if rest == ("type",) and value:
            target.product_type = _PREFIX + _PRODUCTS.get(value, value)
        elif rest == ("platform",) and value:
            target.extra["platform"] = value
        elif rest in (("sources",), ("sources", "-"), ("sources", "-", "path")) and value:
            target.folders += [join(folder, v) for v in flow_list(value)]
        elif rest[:2] == ("dependencies", "-") and len(rest) == 3 and value:
            kind = "project" if rest[2] == "target" else "package"
            if rest[2] in ("target", "package", "framework", "carthage", "sdk"):
                target.needs.append((value, kind, item.line))
        elif rest[-1:] == ("PRODUCT_BUNDLE_IDENTIFIER",) and value:
            target.settings["bundle_id"] = value
        elif rest == ("info", "path") and value:
            target.settings["info_plist"] = value
        elif rest == ("entitlements", "path") and value:
            target.settings["entitlements"] = value
    return list(found.values())


def _tuist(files: SourceFiles, manifest: str) -> list[Target]:
    """Targets of a Tuist ``Project.swift``, read as text the way Package.swift is."""
    folder = manifest.rpartition("/")[0] or "."
    text = blank_comments(files.text(manifest) or "")
    out: list[Target] = []
    for _, args, offset in calls(text, ("Target", "target")):
        name = string_arg(args, "name")
        product = re.search(r"\bproduct\s*:\s*\.(\w+)", args)
        if not name or not product:
            continue
        kind = _PRODUCTS.get(product.group(1), product.group(1))
        target = Target(name, _PREFIX + kind, manifest, line_of(text, offset), folder)
        sources = list_arg(args, "sources")
        globs = strings(sources) if sources is not None else [string_arg(args, "sources") or ""]
        target.folders = [join(folder, g.split("*", 1)[0]) for g in globs if g]
        if bundle := string_arg(args, "bundleId"):
            target.settings["bundle_id"] = bundle
        for call, inner, _ in calls(list_arg(args, "dependencies") or "", ("target", "project", "external", "package", "sdk")):  # fmt: skip
            on = string_arg(inner, "name") or string_arg(inner, "target") or string_arg(inner, "product")  # fmt: skip
            if on:
                target.needs.append((on, "project" if call in ("target", "project") else "package", target.line))  # fmt: skip
        out.append(target)
    return out


def _is_tuist(files: SourceFiles, path: str) -> bool:
    return "import ProjectDescription" in (files.text(path) or "")


def targets(files: SourceFiles) -> list[Target]:
    """Every target of the source. A generated project file gives way to its manifest."""
    out: list[Target] = []
    generated: set[str] = set()
    for manifest in files.named("project.yml"):
        found = _xcodegen(files, manifest)
        if found:
            generated.add(manifest.rpartition("/")[0] or ".")
            out += found
    for manifest in files.named("Project.swift"):
        if _is_tuist(files, manifest):
            generated.add(manifest.rpartition("/")[0] or ".")
            out += _tuist(files, manifest)
    for target in out:
        _fill_folders(files, target)
    projects: list[Target] = []
    for path in files.named("project.pbxproj"):
        text = read_big(files, path)
        if text is None:
            continue
        project = Project(files, path, text)
        if project.folder not in generated:
            projects += project.targets()
    return out + projects


def _fill_folders(files: SourceFiles, target: Target) -> None:
    """A manifest names folders, not files: the code files under them are the target's sources."""
    known = set(target.sources)
    for folder in target.folders:
        prefix = "" if folder == "." else folder.rstrip("/") + "/"
        for path in files.files:
            if path.startswith(prefix) and path.endswith(_CODE) and path not in known:
                known.add(path)
                target.sources.append(path)


def _common(paths: list[str]) -> str | None:
    """The deepest folder holding every path."""
    if not paths:
        return None
    parts = [p.split("/")[:-1] for p in paths]
    shared = parts[0]
    for other in parts[1:]:
        size = 0
        while size < min(len(shared), len(other)) and shared[size] == other[size]:
            size += 1
        shared = shared[:size]
    return "/".join(shared) or "."


def _unit_path(files: SourceFiles, target: Target) -> str:
    here = [p for p in target.sources if p in files.files]
    if here:
        return _common(here) or "."
    if target.folders:
        return target.folders[0]
    named = join(target.base, target.name)
    return named if named in files.folders else target.base


def _extension_point(files: SourceFiles, target: Target) -> str | None:
    """``NSExtensionPointIdentifier`` of the target's Info.plist: what kind of extension it is."""
    written = target.settings.get("info_plist")
    if not written or "$(" in written:
        return None
    text = files.text(join(target.base, written))
    try:
        data = plistlib.loads(text.encode()) if text else {}
    except Exception:
        return None
    point = _dict(_dict(data).get("NSExtension")).get("NSExtensionPointIdentifier")
    return point if isinstance(point, str) else None


def _unit(files: SourceFiles, target: Target) -> Unit:
    kind = kind_of(target.product_type)
    here = [p for p in target.sources if p in files.files]
    detail: dict[str, Any] = {"product_type": target.product_type.removeprefix(_PREFIX)}
    detail.update(target.settings)
    detail.update(target.extra)
    if target.configurations:
        detail["configurations"] = target.configurations
    if target.sources:
        detail["sources"] = len(here)
        if len(here) < len(target.sources):
            detail["sources_missing"] = len(target.sources) - len(here)
        counts: dict[str, int] = {}
        for path in here:
            folder = path.rpartition("/")[0] or "."
            counts[folder] = counts.get(folder, 0) + 1
        top = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:8]
        detail["source_folders"] = dict(top)
    if target.resources:
        detail["resources"] = [p for p in target.resources if p in files.all_files][:12]
    point = _extension_point(files, target) if kind == "xcode-app-extension" else None
    if point:
        detail["extension_point"] = point
        if point == _WIDGET_POINT:
            kind = "xcode-widget-extension"
    tech = ["xcode"]
    tech += ["swift"] if any(p.endswith(".swift") for p in here) else []
    tech += ["objective-c"] if any(p.endswith((".m", ".mm")) for p in here) else []
    return Unit(kind, target.name, _unit_path(files, target), target.manifest, tech, detail)


def _target_findings(files: SourceFiles) -> Findings:
    found = Findings()
    for target in targets(files):
        found.units.append(_unit(files, target))
        for on, kind, line in target.needs:
            found.dependencies.append(Dependency(target.name, on, kind, target.manifest, line))
    for path in files.named("project.pbxproj"):
        seen: set[str] = set()
        for number, line in enumerate((read_big(files, path) or "").splitlines(), start=1):
            match = _BUNDLE_ID.search(line)
            if match and match.group(1) not in seen:
                seen.add(match.group(1))
                found.literals.append(Literal("apple-bundle-id", match.group(1), path, number))
    return found


_FILE_REF = re.compile(r'<FileRef\s+location\s*=\s*"(\w+):([^"]*)"')


def _workspaces(files: SourceFiles) -> Iterator[Unit]:
    """A workspace lists the projects built together. The one inside a project bundle is skipped."""
    for path in files.named("contents.xcworkspacedata"):
        bundle = path.rpartition("/")[0]
        if ".xcodeproj/" in path or not bundle.endswith(".xcworkspace"):
            continue
        folder = bundle.rpartition("/")[0] or "."
        projects = [
            join(folder, where) for kind, where in _FILE_REF.findall(files.text(path) or "")
            if kind in ("group", "container") and where.endswith(".xcodeproj")
        ]  # fmt: skip
        name = bundle.rsplit("/", 1)[-1].removesuffix(".xcworkspace")
        yield Unit("xcode-workspace", name, folder, path, ["xcode"], {"projects": projects})


_POD_TARGET = re.compile(r"""^(\s*)(?:abstract_)?target\s+['"]([^'"]+)['"]""")
_POD = re.compile(r"""^\s*pod\s+['"]([^'"]+)['"](.*)$""")
_CART = re.compile(r'^\s*(github|git|binary)\s+"([^"]+)"')
_SPEC_NAME = re.compile(r"""^\s*\w+\.name\s*=\s*['"]([^'"]+)['"]""")
_SPEC_NEED = re.compile(r"""^\s*\w+\.dependency\s+['"]([^'"]+)['"]""")


def _pods(files: SourceFiles) -> Iterator[Dependency]:
    """``pod 'Name'`` lines, under the target block they sit in. ``:path =>`` is a pod kept here."""
    for path in files.named("Podfile"):
        default = path.rpartition("/")[0].rsplit("/", 1)[-1] or files.root.name
        stack: list[tuple[str, str]] = []
        for number, line in enumerate(files.lines(path), start=1):
            if match := _POD_TARGET.match(line):
                stack.append((match.group(1), match.group(2)))
            elif stack and line.rstrip() == stack[-1][0] + "end":
                stack.pop()
            elif match := _POD.match(line):
                kind = "project" if re.search(r":path\s*=>|\bpath:", match.group(2)) else "package"
                unit = stack[-1][1] if stack else default
                yield Dependency(unit, match.group(1), kind, path, number, "cocoapods")


def _carthage(files: SourceFiles) -> Iterator[Dependency]:
    for path in files.named("Cartfile", "Cartfile.private"):
        unit = path.rpartition("/")[0].rsplit("/", 1)[-1] or files.root.name
        for number, line in enumerate(files.lines(path), start=1):
            if match := _CART.match(line):
                yield Dependency(unit, match.group(2), "package", path, number, "carthage")


def _podspecs(files: SourceFiles) -> Findings:
    """A ``.podspec`` is a library published on its own."""
    found = Findings()
    for path in files.with_suffix(".podspec"):
        lines = files.lines(path)
        name = next((m.group(1) for line in lines if (m := _SPEC_NAME.match(line))), None)
        name = name or path.rsplit("/", 1)[-1].removesuffix(".podspec")
        found.units.append(Unit("cocoapod", name, path.rpartition("/")[0] or ".", path, ["cocoapods"]))  # fmt: skip
        for number, line in enumerate(lines, start=1):
            if match := _SPEC_NEED.match(line):
                found.dependencies.append(Dependency(name, match.group(1), "package", path, number, "cocoapods"))  # fmt: skip
    return found


def detect(files: SourceFiles) -> Findings:
    found = _target_findings(files)
    found.units.extend(_workspaces(files))
    found.dependencies.extend(_pods(files))
    found.dependencies.extend(_carthage(files))
    found.extend(_podspecs(files))
    return found


@resolver("xcode-import")
def resolve_import(index: RefIndex, origin: str, target: str) -> str | None:
    """``import Module`` to one source file of the Xcode target that builds the module.

    Nothing for a module a SwiftPM target here already answers for (the swift pack's row), or
    for the importing file's own target.
    """
    if target in swift_modules(index):
        return None
    if "xcode-modules" not in index.cache:
        modules: dict[str, tuple[str, set[str]]] = {}
        for found in targets(index.files):
            here = sorted(p for p in found.sources if index.exists(p))
            if here:
                folder = _common(here) or "."
                named = [p for p in here if p.rsplit("/", 1)[-1] == f"{found.module}.swift"]
                file = (named or [representative(index.files, folder, found.module) or here[0]])[0]
                modules.setdefault(found.module, (file if file in here else here[0], set(here)))
        index.cache["xcode-modules"] = modules
    entry = index.cache["xcode-modules"].get(target)
    if not entry or origin in entry[1]:
        return None
    return entry[0]
