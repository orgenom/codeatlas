"""Apple apps: what Info.plist and entitlements declare, data models, and scene to class links.

Property lists are read with ``plistlib`` (XML and binary). A plist that does not parse is
skipped. Build-setting variables such as ``$(PRODUCT_MODULE_NAME)`` stay as written, apart
from a module prefix on a class name, which is dropped.
"""

from __future__ import annotations

import plistlib
import re
from collections.abc import Iterator
from typing import Any

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, Runtime, SourceFiles, Table
from .. import resolver

_CLASS = re.compile(r"^\s*(?:(?:@\w+(?:\([^)]*\))?|public|open|internal|private|fileprivate|final)\s+)*class\s+(?!func\b|var\b|let\b)(\w+)")  # fmt: skip
_IMPLEMENTATION = re.compile(r"^\s*@implementation\s+(\w+)")
_ENTITY = re.compile(r'<entity\b[^>]*?\bname="([^"]+)"')
_MODEL = re.compile(r"^\s*@Model\b(.*)$")
_MODEL_CLASS = re.compile(r"\bclass\s+(\w+)")
_INITIAL = re.compile(r'\binitialViewController="([^"]+)"')
#: Entitlement key to the literal kind its values are collected as.
_ENTITLEMENTS = {
    "com.apple.security.application-groups": "apple-app-group",
    "com.apple.developer.associated-domains": "apple-associated-domain",
    "keychain-access-groups": "apple-keychain-group",
    "com.apple.developer.icloud-container-identifiers": "apple-icloud-container",
}
_STORYBOARD_KEYS = ("UIMainStoryboardFile", "NSMainStoryboardFile", "UISceneStoryboardFile")


def load_plist(files: SourceFiles, path: str) -> dict[str, Any]:
    """A property list as a dict. Empty when it is not one or does not parse."""
    text = files.text(path)
    if not text:
        return {}
    try:
        data = plistlib.loads(text.encode())
    except Exception:
        return {}
    return data if isinstance(data, dict) else {}


def _line(lines: list[str], needle: str) -> int:
    """The first line holding ``needle``. 1 when it is not written out (a binary plist)."""
    return next((n for n, line in enumerate(lines, start=1) if needle in line), 1)


def _strings(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []


def _walk(value: Any, key: str) -> Iterator[Any]:
    """Every value stored under ``key``, at any depth."""
    if isinstance(value, dict):
        for name, inner in value.items():
            if name == key:
                yield inner
            yield from _walk(inner, key)
    elif isinstance(value, list):
        for inner in value:
            yield from _walk(inner, key)


def class_files(files: SourceFiles) -> dict[str, list[str]]:
    """Class name to the files that define it: Swift ``class`` and Objective-C ``@implementation``."""
    declared: dict[str, list[str]] = {}
    for path in files.with_suffix(".swift", ".m", ".mm"):
        pattern = _CLASS if path.endswith(".swift") else _IMPLEMENTATION
        for line in files.lines(path):
            match = pattern.match(line)
            if match and path not in declared.setdefault(match.group(1), []):
                declared[match.group(1)].append(path)
    return declared


def _named_file(files: SourceFiles, name: str, suffix: str) -> str | None:
    """The one ``name.suffix`` of the source. Localised copies give way to ``Base.lproj``."""
    wanted = f"{name}{suffix}".lower()
    found = sorted(p for p in files.files if p.rsplit("/", 1)[-1].lower() == wanted)
    base = [p for p in found if "/Base.lproj/" in f"/{p}"]
    if len(base) == 1 or (base and len(found) > 1):
        return base[0]
    return found[0] if len(found) == 1 else None


def _initial_class(files: SourceFiles, storyboard: str) -> str | None:
    """The class of a storyboard's initial view controller, when it has a custom one."""
    text = files.text(storyboard) or ""
    match = _INITIAL.search(text)
    if not match:
        return None
    tag = re.search(r'<[^>]*\bid="' + re.escape(match.group(1)) + r'"[^>]*>', text)
    custom = re.search(r'\bcustomClass="(\w+)"', tag.group(0)) if tag else None
    return custom.group(1) if custom else None


def _info_plist(files: SourceFiles, path: str, classes: dict[str, list[str]]) -> Findings:
    found = Findings()
    data = load_plist(files, path)
    lines = files.lines(path)
    for scheme in (s for v in _walk(data, "CFBundleURLSchemes") for s in _strings(v)):
        found.literals.append(Literal("uri-scheme", scheme, path, _line(lines, scheme), "consumer"))
    for mode in _strings(data.get("UIBackgroundModes")):
        found.literals.append(Literal("apple-background-mode", mode, path, _line(lines, mode)))
    for task in _strings(data.get("BGTaskSchedulerPermittedIdentifiers")):
        found.literals.append(Literal("job", task, path, _line(lines, task)))
    for key in _STORYBOARD_KEYS:
        for name in (n for v in _walk(data, key) for n in _strings(v)):
            storyboard = _named_file(files, name, ".storyboard")
            if storyboard:
                first = _initial_class(files, storyboard)
                found.entry_points.append(
                    EntryPoint("main-storyboard", name, storyboard, 1,
                               "The system loads this storyboard's initial view controller at launch.",
                               trigger_kind="lifecycle", detail=f"initial: {first}" if first else None)
                )  # fmt: skip
    extension = data.get("NSExtension")
    if isinstance(extension, dict):
        entry = _extension(files, path, extension, classes, lines)
        if entry:
            found.entry_points.append(entry)
    return found


def _extension(files: SourceFiles, path: str, extension: dict[str, Any],
               classes: dict[str, list[str]], lines: list[str]) -> EntryPoint | None:  # fmt: skip
    """An app extension starts in its principal class or main storyboard, named in Info.plist.

    Nothing for an extension that names neither (a widget): its ``@main`` type is in the code.
    """
    point = extension.get("NSExtensionPointIdentifier")
    principal = extension.get("NSExtensionPrincipalClass")
    storyboard = extension.get("NSExtensionMainStoryboard")
    where, line, name = path, 1, None
    if isinstance(principal, str):
        name = principal.rsplit(".", 1)[-1]
        owners = classes.get(name, [])
        if len(owners) == 1:
            where = owners[0]
            line = next((n for n, text in enumerate(files.lines(where), start=1)
                         if re.search(rf"\b(?:class|@implementation)\s+{re.escape(name)}\b", text)), 1)  # fmt: skip
        else:
            line = _line(lines, principal)
    elif isinstance(storyboard, str):
        name = storyboard
        where = _named_file(files, storyboard, ".storyboard") or path
    if name is None:
        return None
    return EntryPoint(
        "app-extension", name, where, line,
        "The system loads the extension when its extension point is used.",
        trigger_kind="event", detail=point if isinstance(point, str) else None,
    )  # fmt: skip


def _entitlements(files: SourceFiles, path: str) -> Findings:
    found = Findings()
    data = load_plist(files, path)
    lines = files.lines(path)
    for key, kind in _ENTITLEMENTS.items():
        for value in _strings(data.get(key)):
            found.literals.append(Literal(kind, value, path, _line(lines, value)))
    if "aps-environment" in data:
        found.runtime.append(
            Runtime("external-service", "apple-push-notifications", path,
                    _line(lines, "aps-environment"), {"proof": "aps-environment entitlement"})
        )  # fmt: skip
    if "CloudKit" in _strings(data.get("com.apple.developer.icloud-services")):
        containers = _strings(data.get("com.apple.developer.icloud-container-identifiers"))
        found.runtime.append(
            Runtime("datastore", "cloudkit", path, _line(lines, "CloudKit"),
                    {"engine": "cloudkit", "proof": "iCloud entitlement", "containers": containers})
        )  # fmt: skip
    return found


def _current_version(files: SourceFiles, bundle: str, versions: list[str]) -> str:
    """The model version in use: named by ``.xccurrentversion``, else the last by name."""
    chosen = load_plist(files, f"{bundle}/.xccurrentversion").get("_XCCurrentVersionName")
    wanted = f"{bundle}/{chosen}/contents"
    return wanted if isinstance(chosen, str) and wanted in versions else sorted(versions)[-1]


def _core_data(files: SourceFiles) -> Findings:
    """Entities of each Core Data model, from its current version only."""
    found = Findings()
    bundles: dict[str, list[str]] = {}
    for path in files.named("contents"):
        folder = path.rpartition("/")[0]
        if folder.endswith(".xcdatamodel"):
            parent = folder.rpartition("/")[0]
            bundles.setdefault(parent if parent.endswith(".xcdatamodeld") else folder, []).append(path)  # fmt: skip
    for bundle, versions in sorted(bundles.items()):
        path = _current_version(files, bundle, versions)
        count = 0
        for number, line in enumerate(files.lines(path), start=1):
            for match in _ENTITY.finditer(line):
                count += 1
                found.tables.append(Table("table", match.group(1), path, number, "coredata"))
        name = bundle.rsplit("/", 1)[-1].rsplit(".", 1)[0]
        detail = {"engine": "coredata", "proof": "Core Data model file", "model": name,
                  "entities": count, "versions": len(versions)}  # fmt: skip
        found.runtime.append(Runtime("datastore", "coredata", path, 1, detail))
    return found


def _swift_data(files: SourceFiles) -> Findings:
    """``@Model`` classes: each is a table of the app's SwiftData store."""
    found = Findings()
    first: tuple[str, int] | None = None
    for path in files.with_suffix(".swift"):
        if "@Model" not in (files.text(path) or ""):
            continue
        lines = files.lines(path)
        for index, line in enumerate(lines):
            marked = _MODEL.match(line)
            if not marked:
                continue
            for text in [marked.group(1), *lines[index + 1 : index + 3]]:
                if match := _MODEL_CLASS.search(text):
                    found.tables.append(
                        Table("table", match.group(1), path, index + 1, "swiftdata")
                    )
                    first = first or (path, index + 1)
                    break
    if first:
        detail = {"engine": "swiftdata", "proof": "@Model classes", "models": len(found.tables)}
        found.runtime.append(Runtime("datastore", "swiftdata", first[0], first[1], detail))
    return found


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    classes = class_files(files)
    for path in files.with_suffix(".plist"):
        if path.rsplit("/", 1)[-1].lower().endswith("info.plist"):
            found.extend(_info_plist(files, path, classes))
    for path in files.with_suffix(".entitlements"):
        found.extend(_entitlements(files, path))
    found.extend(_core_data(files))
    found.extend(_swift_data(files))
    return found


@resolver("apple-class")
def resolve_class(index: RefIndex, origin: str, target: str) -> str | None:
    """A class named in a storyboard, xib or data model, to the one file that defines it."""
    if "apple-classes" not in index.cache:
        index.cache["apple-classes"] = class_files(index.files)
    paths = index.cache["apple-classes"].get(target, [])
    return paths[0] if len(paths) == 1 else None


@resolver("apple-storyboard")
def resolve_storyboard(index: RefIndex, origin: str, target: str) -> str | None:
    return _named_file(index.files, target, ".storyboard")


@resolver("apple-nib")
def resolve_nib(index: RefIndex, origin: str, target: str) -> str | None:
    return _named_file(index.files, target, ".xib")
