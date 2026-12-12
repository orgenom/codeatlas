"""Flutter: what a pubspec's ``flutter:`` section and the folders beside it say.

The app is one thing built for several platforms. The shell folders (``android``, ``ios``,
``web``, ``macos``, ``windows``, ``linux``) each hold a small native project that boots the engine;
they are recorded on the app's unit, not as apps of their own.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterator
from typing import Any

from ...refs import RefIndex
from ...survey import Findings, Literal, Runtime, SourceFiles, Unit
from .. import resolver
from ..shared.pubspec import ITEM, Pubspec, pubspecs

#: Folders `flutter create` writes, one native host project per platform.
SHELLS = ("android", "ios", "web", "macos", "windows", "linux")
#: How many files one asset folder may add as references. A folder of images is one fact.
ASSET_LIMIT = 25

_FLAVORS = re.compile(r"\bproductFlavors\b")
#: `dev {` (Groovy), `create("dev") {` / `register("dev") {` / `"dev" {` (Kotlin script).
_FLAVOR = re.compile(r"""^\s*(?:(?:create|register|maybeCreate)\(\s*)?["']?(\w+)["']?\s*\)?\s*\{""")
_PROJECT_ID = re.compile(r"""\bprojectId:\s*['"]([^'"]+)['"]""")


def _under(folder: str, name: str) -> str:
    return name if folder == "." else f"{folder}/{name}"


def uses_flutter(spec: Pubspec) -> bool:
    return "flutter" in spec.sdks


def _plugin(spec: Pubspec) -> dict[str, Any]:
    """``flutter: plugin:`` as written: the class each platform registers, or the package that
    implements it (a federated plugin's app-facing package names `default_package`)."""
    platforms: dict[str, dict[str, str]] = {}
    for item in spec.items:
        path = item.path
        if path[:3] != ("flutter", "plugin", "platforms") or len(path) < 4:
            continue
        platform = platforms.setdefault(path[3], {})
        if len(path) == 5 and item.value:
            platform[path[4]] = item.value
    out: dict[str, Any] = {"platforms": platforms}
    if implements := spec.value("flutter", "plugin", "implements"):
        out["implements"] = implements
    return out


def _fonts(spec: Pubspec) -> list[str]:
    return [
        i.value for i in spec.items if i.path == ("flutter", "fonts", ITEM, "family") and i.value
    ]


def _unit(files: SourceFiles, spec: Pubspec, flavors: list[str]) -> Unit | None:
    """The Flutter facts of a pubspec's folder. None for a plain package of widgets:
    the dart pack's unit already says everything there is to say about it."""
    is_plugin = spec.has("flutter", "plugin")
    starts = [
        p for p in files.with_suffix(".dart")
        if p.startswith(_under(spec.folder, "lib/")) and any("runApp(" in line for line in files.lines(p))
    ]  # fmt: skip
    if not is_plugin and not starts:
        return None
    detail: dict[str, Any] = {}
    shells = [s for s in SHELLS if _under(spec.folder, s) in files.folders]
    if shells:
        detail["shells"] = shells
    if is_plugin:
        detail["plugin"] = _plugin(spec)
    if starts:
        detail["starts"] = sorted(starts)
    assets = spec.listed("flutter", "assets")
    if assets:
        detail["assets"] = assets
    if fonts := _fonts(spec):
        detail["fonts"] = fonts
    if flavors:
        detail["flavors"] = flavors
    kind = "flutter-plugin" if is_plugin else "flutter-app"
    return Unit(kind, spec.name, spec.folder, spec.manifest, ["flutter", "dart"], detail)


def gradle_flavors(lines: list[str]) -> Iterator[tuple[str, int]]:
    """Names declared directly inside ``productFlavors { ... }`` of an Android build file."""
    depth = 0
    inside: int | None = None  # brace depth of the productFlavors block's body
    for number, line in enumerate(lines, start=1):
        code = line.split("//", 1)[0]
        if inside is None and _FLAVORS.search(code) and "{" in code:
            inside = depth + 1
        elif inside is not None and depth == inside and (match := _FLAVOR.match(code)):
            yield match.group(1), number
        depth += code.count("{") - code.count("}")
        if inside is not None and depth < inside:
            inside = None


def _flavors(files: SourceFiles, spec: Pubspec, found: Findings) -> list[str]:
    names: list[str] = []
    for name in ("build.gradle", "build.gradle.kts"):
        path = _under(spec.folder, f"android/app/{name}")
        if path not in files.files:
            continue
        for flavor, line in gradle_flavors(files.lines(path)):
            names.append(flavor)
            found.literals.append(Literal("flutter-flavor", flavor, path, line))
    return names


def _firebase(files: SourceFiles) -> Iterator[Runtime]:
    """A Firebase project the app is configured for. `firebase_options.dart` (written by
    `flutterfire configure`) proves it; without one, the Android `google-services.json` does."""
    seen = False
    for path in files.named("firebase_options.dart"):
        for number, line in enumerate(files.lines(path), start=1):
            if match := _PROJECT_ID.search(line):
                seen = True
                yield Runtime(
                    "external-service", "firebase", path, number, {"project_id": match.group(1)}
                )
                break
        else:
            seen = True
            yield Runtime("external-service", "firebase", path, 1)
    if seen:
        return
    for path in files.named("google-services.json"):
        try:
            data = json.loads(files.text(path) or "")
            project = data["project_info"]["project_id"]
        except (ValueError, KeyError, TypeError):
            continue
        yield Runtime("external-service", "firebase", path, 1, {"project_id": str(project)})


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for spec in pubspecs(files):
        if not uses_flutter(spec):
            continue
        unit = _unit(files, spec, _flavors(files, spec, found))
        if unit:
            found.units.append(unit)
    found.runtime.extend(_firebase(files))
    return found


def _package_folder(index: RefIndex, origin: str) -> str:
    """The folder of the deepest pubspec above a file (``""`` is the source root)."""
    parts = origin.split("/")[:-1]
    for n in range(len(parts), -1, -1):
        folder = "/".join(parts[:n])
        if index.exists(f"{folder}/pubspec.yaml" if folder else "pubspec.yaml"):
            return folder
    return ""


def _asset(index: RefIndex, folder: str, target: str) -> str | list[str] | None:
    path = index.join(folder, target)
    if target.endswith("/"):
        inside = sorted(p for p in index.all if p.rpartition("/")[0] == path)
        return inside[:ASSET_LIMIT] or None
    return path if index.exists(path) else None


@resolver("flutter-asset")
def resolve_declared(index: RefIndex, origin: str, target: str) -> str | list[str] | None:
    """An `assets:` or `fonts:` item of a pubspec: a file, or the files directly in a folder."""
    return _asset(index, origin.rpartition("/")[0], target.strip())


@resolver("flutter-asset-use")
def resolve_used(index: RefIndex, origin: str, target: str) -> str | None:
    """An asset key in Dart code is a path from the pubspec of the package that bundles it."""
    if target.startswith("packages/") or target.endswith("/"):
        return None
    found = _asset(index, _package_folder(index, origin), target)
    return found if isinstance(found, str) else None
