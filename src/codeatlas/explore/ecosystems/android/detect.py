"""Android: what the manifest, the ``android { }`` block and the resources say.

The ``jvm`` pack already makes a ``gradle-project`` unit for every build file and
resolves imports. This module adds, for the same folder, a unit that says what the
module is to Android (app, library, dynamic feature) with the facts only Android
files hold: ids, SDK levels, variants, the components the manifest declares. They
are one thing seen through two files.

The manifest is the list of everything the system can start. Each component the
system or another app can reach becomes an entry candidate, at the source file of
its class when this source declares it. Line patterns live in ``pack.toml``.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any
from xml.etree import ElementTree

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, Runtime, SourceFiles, Table, Unit
from .. import resolver, unit_of
from ..shared.gradle import Catalog, pick_build_file, read_catalog, read_settings, source_sets

_BUILDS = ("build.gradle", "build.gradle.kts")
_SETTINGS = ("settings.gradle", "settings.gradle.kts")
_MANIFEST = "androidmanifest.xml"
_JVM = (".kt", ".java")
_QUOTED = re.compile(r"""['"]([^'"\n]+)['"]""")


def _folder(path: str) -> str:
    return path.rpartition("/")[0] or "."


def _under(folder: str, relative: str) -> str:
    return relative if folder == "." else f"{folder}/{relative}"


def _detail(**values: Any) -> dict[str, Any]:
    return {key: value for key, value in values.items() if value}


def _line_of(lines: list[str], needle: str) -> int:
    """The first line holding ``needle``. 1 when none does: the file is still the evidence."""
    return next((n for n, line in enumerate(lines, start=1) if needle in line), 1)


# -- the build file -------------------------------------------------------------------------

#: `id("x") version "1" apply false` only puts a plugin on the classpath. It applies nothing.
_APPLY_FALSE = re.compile(r"\bapply\s*\(?\s*false")
_PLUGIN = re.compile(
    r"""\bid\s*\(?\s*['"]([\w.\-]+)['"]|\bapply\s*\(?\s*plugin\s*[:=]\s*['"]([\w.\-]+)['"]"""
)
_ALIAS = re.compile(r"\balias\(\s*libs\.plugins\.([\w.]+)\s*\)")
#: `com.android.application`, and a convention plugin named after it (`acme.android.library`).
_KIND = re.compile(
    r"(?:^|[.\-])android[.\-](?:kotlin[.\-]multiplatform[.\-])?"
    r"(application|library|dynamic[.\-]?feature|test)(?=$|[.\-])"
)
_KINDS = {"application": "android-app", "library": "android-library", "test": "android-test"}
_ANDROID_BLOCK = re.compile(r"^\s*android\s*\{")
_NAMESPACE = re.compile(r"""^\s*namespace\s*=?\s*\(?\s*['"]([\w.]+)['"]""")
_FIELDS = {
    "application_id": re.compile(r"""^\s*applicationId\s*=?\s*\(?\s*['"]([\w.]+)['"]"""),
    "min_sdk": re.compile(r"^\s*minSdk(?:Version)?\s*[=(]?\s*(\d+)"),
    "target_sdk": re.compile(r"^\s*targetSdk(?:Version)?\s*[=(]?\s*(\d+)"),
    "compile_sdk": re.compile(r"^\s*compileSdk(?:Version)?\s*[=(]?\s*(\d+)"),
}
#: `compose = true`, `viewBinding true`, `dataBinding { enabled = true }`, `dataBinding.enabled = true`.
_FEATURE = re.compile(
    r"\b(compose|viewBinding|dataBinding)\s*"
    r"(?:=\s*true|true\b|\{\s*(?:isE|e)nabled\s*=?\s*true|\.(?:isE|e)nabled\s*=\s*true)"
)
#: A library a build file names, by the word that every spelling of it shares
#: (`androidx.room:room-ktx`, `libs.room.ktx`, a convention plugin `acme.android.room`).
_USES = tuple(
    (name, re.compile(pattern, re.IGNORECASE))
    for name, pattern in (
        ("hilt", r"\bhilt\b"),
        ("dagger", r"\bdagger\b(?![.\-:]hilt)"),
        ("koin", r"\bkoin\b"),
        ("room", r"\broom\b"),
        ("retrofit", r"\bretrofit2?\b"),
        ("ktor", r"\bktor\b"),
        ("workmanager", r"\bwork(?:manager)?\b"),
        ("navigation", r"\bnavigation\b"),
        ("datastore", r"\bdatastore\b"),
        ("firebase-messaging", r"\bfirebase[.\-:]messaging\b"),
    )
)
#: `free {`, `create("free") {`, `getByName("release")`, `val free by creating`.
_NAMED = re.compile(
    r"""^\s*(?:(?:create|register|getByName|named|maybeCreate)\s*\(\s*['"]([\w\-]+)['"]"""
    r"""|val\s+(\w+)\s+by\s+(?:creating|getting|registering)|(\w+)\s*\{)"""
)
_NOT_A_NAME = {"all", "configureEach", "forEach", "each", "if", "else", "with", "apply"}


@dataclass
class Build:
    """What one module's build file says about Android. Values held in variables are not read."""

    plugin: str | None = None
    kind: str | None = None
    namespace: str | None = None
    fields: dict[str, Any] = field(default_factory=dict)
    build_types: list[str] = field(default_factory=list)
    flavors: list[str] = field(default_factory=list)
    flavor_dimensions: list[str] = field(default_factory=list)
    features: list[str] = field(default_factory=list)
    uses: list[str] = field(default_factory=list)
    dynamic_features: list[str] = field(default_factory=list)
    android_block: bool = False


def _code(line: str) -> str:
    return line.split("//", 1)[0]


def _applied(lines: list[str], catalog: Catalog) -> list[str]:
    """Plugin ids this build file applies. A catalog alias becomes the id it stands for."""
    out: list[str] = []
    for line in map(_code, lines):
        if _APPLY_FALSE.search(line):
            continue
        for match in _PLUGIN.finditer(line):
            out.append(match.group(1) or match.group(2))
        for match in _ALIAS.finditer(line):
            out.append(catalog.plugins.get(match.group(1), match.group(1)))
    return out


def _block_names(lines: list[str], block: str) -> list[str]:
    """The names declared directly inside ``block { ... }``, by counting braces."""
    opener = re.compile(rf"^\s*{block}\s*\{{")
    names: list[str] = []
    depth = 0
    for line in map(_code, lines):
        if depth <= 0:
            depth = line.count("{") - line.count("}") if opener.match(line) else 0
            continue
        match = _NAMED.match(line) if depth == 1 else None
        name = next((g for g in match.groups() if g), None) if match else None
        if name and name not in _NOT_A_NAME:
            names.append(name)
        depth += line.count("{") - line.count("}")
    return list(dict.fromkeys(names))


def read_build(lines: list[str], catalog: Catalog) -> Build:
    build = Build()
    plugins = _applied(lines, catalog)
    for plugin in plugins:
        if match := _KIND.search(plugin):
            word = match.group(1)
            build.plugin = plugin
            build.kind = _KINDS.get(word, "android-dynamic-feature")
            break
    code = [_code(line) for line in lines]
    for line in code:
        build.android_block = build.android_block or bool(_ANDROID_BLOCK.match(line))
        if not build.namespace and (match := _NAMESPACE.match(line)):
            build.namespace = match.group(1)
        for key, pattern in _FIELDS.items():
            if key not in build.fields and (match := pattern.match(line)):
                value = match.group(1)
                build.fields[key] = int(value) if value.isdigit() else value
        if re.match(r"^\s*flavorDimensions\b", line):
            build.flavor_dimensions += _QUOTED.findall(line)
        if re.match(r"^\s*dynamicFeatures\b", line):
            build.dynamic_features += _QUOTED.findall(line)
    flat = " ".join(code)
    features = {match.group(1) for match in _FEATURE.finditer(flat)}
    if any("compose" in plugin for plugin in plugins):
        features.add("compose")
    build.features = sorted(features)
    build.uses = [name for name, pattern in _USES if any(pattern.search(line) for line in code)]
    build.build_types = _block_names(lines, "buildTypes")
    build.flavors = _block_names(lines, "productFlavors")
    return build


# -- the manifest ---------------------------------------------------------------------------

_NS = "{http://schemas.android.com/apk/res/android}"
_APP_NS = "{http://schemas.android.com/apk/res-auto}"
_PACKAGE = re.compile(r"""<manifest\b[^>]*\bpackage\s*=\s*["']([\w.]+)["']""", re.DOTALL)
_COMPONENTS = {
    "activity": "activities",
    "activity-alias": "activities",
    "service": "services",
    "receiver": "receivers",
    "provider": "providers",
}
_MAIN = "android.intent.action.MAIN"
_VIEW = "android.intent.action.VIEW"
_LAUNCHERS = {"android.intent.category.LAUNCHER", "android.intent.category.LEANBACK_LAUNCHER"}
_FCM = "com.google.firebase.MESSAGING_EVENT"
_PATHS = ("path", "pathPrefix", "pathPattern", "pathAdvancedPattern", "pathSuffix")
#: More URL patterns than this from one intent filter are not spelled out.
_LINK_LIMIT = 12


@dataclass
class Component:
    tag: str
    name: str
    #: Reachable from other apps. Without the attribute a filter made it so before API 31.
    exported: bool = False
    #: The class an `activity-alias` stands for.
    target: str | None = None
    actions: list[str] = field(default_factory=list)
    launcher: bool = False
    #: `scheme://host/path` for every VIEW filter with a `<data>` scheme.
    links: list[str] = field(default_factory=list)
    authorities: list[str] = field(default_factory=list)


@dataclass
class Manifest:
    package: str | None = None
    application: str | None = None
    components: list[Component] = field(default_factory=list)
    uses_permissions: list[str] = field(default_factory=list)
    permissions: list[str] = field(default_factory=list)


def _links(intent_filter: ElementTree.Element) -> list[str]:
    """Android matches any scheme with any host with any path of one filter. So does this."""
    data = intent_filter.findall("data")
    schemes = [s for d in data if (s := d.get(f"{_NS}scheme"))]
    hosts = [h for d in data if (h := d.get(f"{_NS}host"))] or [""]
    paths = [p for d in data for key in _PATHS if (p := d.get(f"{_NS}{key}"))] or [""]
    out = [f"{s}://{h}{p}" for s in schemes for h in hosts for p in paths]
    return list(dict.fromkeys(out))[:_LINK_LIMIT]


def _component(element: ElementTree.Element) -> Component | None:
    name = element.get(f"{_NS}name")
    if not name:
        return None
    component = Component(element.tag, name, target=element.get(f"{_NS}targetActivity"))
    filters = element.findall("intent-filter")
    for intent_filter in filters:
        actions = [a for e in intent_filter.findall("action") if (a := e.get(f"{_NS}name"))]
        categories = {e.get(f"{_NS}name") for e in intent_filter.findall("category")}
        component.actions += [a for a in actions if a not in component.actions]
        if _MAIN in actions and categories & _LAUNCHERS:
            component.launcher = True
        if _VIEW in actions:
            component.links += [u for u in _links(intent_filter) if u not in component.links]
    exported = element.get(f"{_NS}exported")
    by_default = bool(filters) and element.tag != "provider"
    component.exported = exported == "true" or (exported is None and by_default)
    authorities = element.get(f"{_NS}authorities") or ""
    component.authorities = [a for a in authorities.split(";") if a]
    return component


def read_manifest(text: str) -> Manifest | None:
    """Parse a manifest. None when it is not well-formed XML (a template, a merge conflict)."""
    try:
        root = ElementTree.fromstring(text)
    except ElementTree.ParseError:
        return None
    if root.tag != "manifest":
        return None
    manifest = Manifest(package=root.get("package"))
    for tag, into in (
        ("uses-permission", manifest.uses_permissions),
        ("uses-permission-sdk-23", manifest.uses_permissions),
        ("permission", manifest.permissions),
    ):
        into += [n for e in root.findall(tag) if (n := e.get(f"{_NS}name"))]
    application = root.find("application")
    if application is not None:
        manifest.application = application.get(f"{_NS}name")
        for element in application:
            if element.tag in _COMPONENTS and (component := _component(element)):
                manifest.components.append(component)
    return manifest


def full_name(namespace: str, name: str) -> str:
    """A manifest class name in full: `.Main` and `Main` are relative to the namespace."""
    name = name.replace("$", ".")
    if name.startswith("."):
        return namespace + name
    if "." not in name and namespace:
        return f"{namespace}.{name}"
    return name


# -- names to files -------------------------------------------------------------------------


def _folder_namespace(index: RefIndex, folder: str) -> str:
    """The namespace a module folder states: `namespace` in its build file, else the manifest's `package`."""
    for name in _BUILDS:
        path = _under(folder, name)
        if index.exists(path):
            for line in index.files.lines(path):
                if match := _NAMESPACE.match(_code(line)):
                    return match.group(1)
    for relative in (
        "src/main/AndroidManifest.xml",
        "src/androidMain/AndroidManifest.xml",
        "AndroidManifest.xml",
    ):
        path = _under(folder, relative)
        if index.exists(path) and (match := _PACKAGE.search(index.files.text(path) or "")):
            return match.group(1)
    return ""


def namespace_of(index: RefIndex, origin: str) -> str:
    """The namespace relative class names in ``origin`` are read against. Empty when unknown."""
    cache: dict[str, str] = index.cache.setdefault("android-namespace", {})
    folder = _folder(origin)
    while True:
        if folder not in cache:
            cache[folder] = _folder_namespace(index, folder)
        if cache[folder] or folder == ".":
            return cache[folder]
        folder = _folder(folder)


def class_file(index: RefIndex, origin: str, name: str) -> str | None:
    """The source file declaring the class ``name`` as written in ``origin``. Exact names only."""
    if "$" in name and "{" in name:
        return None  # a `${placeholder}` filled in by the build
    full = full_name(namespace_of(index, origin), name)
    names = source_sets(index).names
    paths = names.get(full)
    if paths is None and "$" in name:  # `Outer$Inner` lives in Outer's file
        paths = names.get(full.rpartition(".")[0])
    return pick_build_file(paths, origin) if paths else None


@resolver("android-class")
def resolve_class(index: RefIndex, origin: str, target: str) -> str | None:
    return class_file(index, origin, target)


_RES = re.compile(r"(?:^|/)res/([a-z]+)(?:-[^/]+)?/(\w+)\.xml$")


def _module(path: str) -> str:
    """The folder that holds a file's `src` (or `res`, in the old layout): its module."""
    match = re.search(r"(?:^|/)(?:src|res)/", path)
    return path[: match.start()] if match else _folder(path)


def _resources(index: RefIndex) -> dict[tuple[str, str], list[str]]:
    if "android-resources" not in index.cache:
        table: dict[tuple[str, str], list[str]] = {}
        for path in sorted(index.all):
            if match := _RES.search(path):
                table.setdefault((match.group(1), match.group(2)), []).append(path)
        index.cache["android-resources"] = table
    return index.cache["android-resources"]


def _resource(index: RefIndex, origin: str, kind: str, name: str) -> list[str]:
    """Every variant (`layout`, `layout-land`) of a resource, in the origin's module if it has
    one, else in the only module that does."""
    paths = _resources(index).get((kind, name), [])
    own = [p for p in paths if _module(p) == _module(origin)]
    if own:
        return own
    return paths if len({_module(p) for p in paths}) == 1 else []


@resolver("android-resource")
def resolve_resource(index: RefIndex, origin: str, target: str) -> list[str]:
    kind, _, name = target.partition(":")
    return _resource(index, origin, kind, name)


@resolver("android-binding")
def resolve_binding(index: RefIndex, origin: str, target: str) -> list[str]:
    """`ActivityMain` (from `ActivityMainBinding`) is the layout `activity_main.xml`."""
    snake = re.sub(r"(?<!^)(?=[A-Z])", "_", target).lower()
    return _resource(index, origin, "layout", snake)


# -- entries from the manifest --------------------------------------------------------------


def _short(actions: list[str]) -> str:
    names = [a.rsplit(".", 1)[-1] for a in actions if a not in (_MAIN, _VIEW)]
    more = f" and {len(names) - 3} more" if len(names) > 3 else ""
    return ", ".join(names[:3]) + more


def _triggers(component: Component) -> Iterator[tuple[str, str, str, int]]:
    """``(what, trigger, trigger_kind, count)`` for each way a component is started from outside."""
    reach = " Exported: other apps can reach it." if component.exported else ""
    actions = _short(component.actions)
    named = f" (actions: {actions})" if actions else ""
    if component.tag in ("activity", "activity-alias"):
        if component.launcher:
            yield (
                "android-launcher",
                "The user taps the app icon: the system starts this activity.",
                "person",
                1,
            )
        if component.links:
            first = component.links[0]
            yield (
                "android-deep-link",
                f"A link or another app opens {first}.",
                "request",
                len(component.links),
            )
        elif not component.launcher and (component.exported or component.actions):
            yield (
                "android-intent-activity",
                f"Another app or the system starts this activity with an intent{named}.{reach}",
                "event",
                1,
            )
    elif component.tag == "service":
        if _FCM in component.actions:
            yield (
                "message-listener",
                "A push message arrives from Firebase Cloud Messaging.",
                "event",
                1,
            )
        else:
            yield (
                "android-service",
                f"A component starts or binds this service{named}.{reach}",
                "event",
                1,
            )
    elif component.tag == "receiver":
        yield "android-receiver", f"A broadcast intent arrives{named}.{reach}", "event", 1
    elif component.tag == "provider":
        uri = (
            f"content://{component.authorities[0]}" if component.authorities else "its content URI"
        )
        yield (
            "android-provider",
            f"A component reads or writes {uri}. The system creates it at process start, before Application.onCreate.{reach}",
            "request",
            1,
        )


@dataclass
class Scan:
    """One survey's shared state while the manifests are read."""

    files: SourceFiles
    index: RefIndex
    found: Findings

    def place(self, manifest: str, name: str) -> tuple[str, int, bool]:
        """Where a manifest class is: its source file and line, else the manifest line naming it."""
        source = class_file(self.index, manifest, name)
        if source:
            simple = name.replace("$", ".").rsplit(".", 1)[-1]
            declared = re.compile(rf"\b(?:class|object|interface)\s+{re.escape(simple)}\b")
            lines = self.files.lines(source)
            line = next((n for n, text in enumerate(lines, start=1) if declared.search(text)), 1)
            return source, line, True
        return manifest, _line_of(self.files.lines(manifest), f'"{name}"'), False

    def entry(
        self,
        what: str,
        name: str,
        where: tuple[str, int, bool],
        trigger: str,
        kind: str,
        count: int = 1,
    ) -> None:
        self.found.entry_points.append(
            EntryPoint(what, name, where[0], where[1], trigger, count, kind)
        )

    def literal(self, kind: str, value: str, path: str, needle: str | None = None) -> None:
        line = _line_of(self.files.lines(path), needle or value)
        self.found.literals.append(Literal(kind, value, path, line))


def _manifest_findings(scan: Scan, path: str, manifest: Manifest) -> None:
    namespace = namespace_of(scan.index, path)
    for permission in manifest.uses_permissions:
        scan.literal("android-permission", permission, path)
    for permission in manifest.permissions:
        scan.literal("android-permission-defined", permission, path)
    if manifest.application:
        scan.entry(
            "android-application", full_name(namespace, manifest.application),
            scan.place(path, manifest.application),
            "The process is created, for any reason: Application.onCreate runs before every activity, service and receiver.",
            "lifecycle",
        )  # fmt: skip
    for component in manifest.components:
        where = scan.place(path, component.target or component.name)
        name = full_name(namespace, component.target or component.name)
        for what, trigger, kind, count in _triggers(component):
            # The FirebaseMessagingService line pattern already lists a service found in source.
            if what == "message-listener" and where[2]:
                continue
            scan.entry(what, name, where, trigger, kind, count)
        for link in component.links:
            scan.literal("android-deep-link", link, path, link.partition("://")[0])
        for action in component.actions:
            if action not in (_MAIN, _VIEW):
                scan.literal("android-action", action, path)
        for authority in component.authorities:
            scan.literal("android-authority", authority, path)


# -- navigation graphs, Room ------------------------------------------------------------

_NOT_A_DESTINATION = {"action", "argument", "deepLink", "include", "include-dynamic"}


def _navigation(scan: Scan, path: str) -> tuple[int, int]:
    """Destinations and actions of one `res/navigation` graph. Its deep links become literals."""
    try:
        root = ElementTree.fromstring(scan.files.text(path) or "")
    except ElementTree.ParseError:
        return 0, 0
    destinations = actions = 0
    for element in root.iter():
        if element.tag == "action":
            actions += 1
        elif element.tag == "deepLink":
            if uri := element.get(f"{_APP_NS}uri"):
                scan.literal("android-deep-link", uri, path)
        elif element is not root and element.tag not in _NOT_A_DESTINATION:
            destinations += 1
    return destinations, actions


_ENTITY = re.compile(r"^\s*@Entity\b")
_DATABASE = re.compile(r"^\s*@Database\b")
_DAO = re.compile(r"^\s*@Dao\b")
_CLASS = re.compile(r"\b(?:class|interface|record)\s+(\w+)")
_TABLE_NAME = re.compile(r"""\btableName\s*=\s*"([^"]+)\"""")
_CLASS_REF = re.compile(r"\b(\w+)(?:::class|\.class)")
#: How many lines an annotation and its class header may span.
_HEADER = 20


def _header(lines: list[str], start: int) -> tuple[str, int, str | None]:
    """An annotation's text up to the class it is on: ``(text, class line, class name)``."""
    for offset, line in enumerate(lines[start : start + _HEADER]):
        declared = _CLASS.search(line.split("@", 1)[0]) or (offset and _CLASS.search(line))
        if declared:
            text = " ".join(lines[start : start + offset + 1])
            return text.split(declared.group(0))[0], start + offset + 1, declared.group(1)
    return lines[start], start + 1, None


def _database_file(files: SourceFiles, paths: list[str], name: str) -> str | None:
    """The file name given to `Room.databaseBuilder(context, Name::class.java, "x.db")`."""
    pattern = re.compile(
        rf"""databaseBuilder\s*\([^"]*?\b{re.escape(name)}(?:::class\.java|\.class)\s*,\s*"([^"]+)\""""
    )
    for path in paths:
        text = files.text(path) or ""
        if "databaseBuilder" in text and (match := pattern.search(text)):
            return match.group(1)
    return None


def _room(files: SourceFiles, found: Findings) -> None:
    """Tables, and one sqlite store per `@Database` class. Room's default table name is the class name."""
    sources = files.with_suffix(*_JVM)
    stores: list[Runtime] = []
    daos: list[str] = []
    for path in sources:
        if "androidx.room" not in (files.text(path) or ""):
            continue
        lines = files.lines(path)
        for number, line in enumerate(lines):
            if _ENTITY.match(line):
                text, at, name = _header(lines, number)
                table = _TABLE_NAME.search(text)
                if table:
                    at = _line_of(lines, table.group(0))
                    found.tables.append(Table("table", table.group(1), path, at, "room"))
                elif name:
                    found.tables.append(Table("table", name, path, at, "room"))
            elif _DAO.match(line):
                daos += [name for _, _, name in [_header(lines, number)] if name]
            elif _DATABASE.match(line):
                text, at, name = _header(lines, number)
                if not name:
                    continue
                version = re.search(r"\bversion\s*=\s*(\d+)", text)
                database = _database_file(files, sources, name)
                detail = _detail(
                    engine="sqlite", database=database, proof="room @Database", database_class=name,
                    entities=_CLASS_REF.findall(text), version=int(version.group(1)) if version else None,
                )  # fmt: skip
                stores.append(Runtime("datastore", database or name, path, at, detail))
    if len(stores) == 1 and daos:
        stores[0].detail["daos"] = sorted(daos)
    found.runtime += stores


# -- modules --------------------------------------------------------------------------------

_SOURCE_SET = re.compile(r"^src/([^/]+)/")
_MANIFEST_HOME = re.compile(r"^(?:(.*)/)?src/[^/]+/[^/]+$")
_DATA_BINDING = re.compile(r"^\s*<layout\b", re.MULTILINE)
#: Source sets every module has. Anything else is a build type, a flavor or a KMP target.
_USUAL_SETS = {"main", "test", "androidTest"}
#: How many names a detail list carries.
_LIST_LIMIT = 12


@dataclass
class Module:
    """Everything found under one module folder."""

    folder: str
    build_file: str | None = None
    build: Build = field(default_factory=Build)
    manifests: dict[str, Manifest] = field(default_factory=dict)
    resources: Counter[str] = field(default_factory=Counter)
    source_sets: set[str] = field(default_factory=set)
    graphs: list[str] = field(default_factory=list)
    destinations: int = 0
    actions: int = 0
    data_binding_layouts: int = 0

    def main_manifest(self) -> str | None:
        """The `main` source set's manifest, which the others are merged into."""
        ranked = sorted(self.manifests, key=lambda p: ("/src/main/" not in f"/{p}", len(p), p))
        return ranked[0] if ranked else None


def _manifest_home(path: str) -> str:
    """The module a manifest belongs to: above its `src/<set>/`, else its own folder."""
    match = _MANIFEST_HOME.match(path)
    return (match.group(1) or ".") if match else _folder(path)


def _catalogs(files: SourceFiles) -> dict[str, Catalog]:
    out: dict[str, Catalog] = {}
    for path in files.named("libs.versions.toml"):
        folder = _folder(path)
        home = _folder(folder) if folder.rsplit("/", 1)[-1] == "gradle" else folder
        out[home] = read_catalog(files.text(path) or "")
    return out


def _catalog_for(folder: str, catalogs: dict[str, Catalog]) -> Catalog:
    homes = [h for h in catalogs if h == "." or folder == h or folder.startswith(h + "/")]
    return catalogs[max(homes, key=lambda h: (h != ".", len(h)))] if homes else Catalog()


def _modules(scan: Scan) -> dict[str, Module]:
    files = scan.files
    modules: dict[str, Module] = {}
    catalogs = _catalogs(files)
    for path in files.named(*_BUILDS):
        folder = _folder(path)
        build = read_build(files.lines(path), _catalog_for(folder, catalogs))
        modules[folder] = Module(folder, path, build)
    for path in files.named(_MANIFEST):
        manifest = read_manifest(files.text(path) or "")
        if manifest is not None:
            home = _manifest_home(path)
            modules.setdefault(home, Module(home)).manifests[path] = manifest
    folders = list(modules)
    for path in files.files:
        module = modules.get(unit_of(path, folders))
        if module is None:
            continue
        inside = path if module.folder == "." else path[len(module.folder) + 1 :]
        if match := _SOURCE_SET.match(inside):
            module.source_sets.add(match.group(1))
        if match := _RES.search(path):
            _resource_file(scan, module, path, match.group(1))
    return modules


def _resource_file(scan: Scan, module: Module, path: str, kind: str) -> None:
    module.resources[kind] += 1
    if kind == "navigation":
        destinations, actions = _navigation(scan, path)
        module.graphs.append(path)
        module.destinations += destinations
        module.actions += actions
    elif kind == "layout" and _DATA_BINDING.search(scan.files.text(path) or ""):
        module.data_binding_layouts += 1


def _component_detail(scan: Scan, module: Module) -> dict[str, Any]:
    """What the module's manifests declare, as counts and the few names that matter."""
    counts: Counter[str] = Counter()
    exported: list[str] = []
    out: dict[str, Any] = {}
    for path in sorted(module.manifests, key=lambda p: p != module.main_manifest()):
        manifest = module.manifests[path]
        namespace = namespace_of(scan.index, path)
        if manifest.application and "application" not in out:
            out["application"] = full_name(namespace, manifest.application)
        for component in manifest.components:
            counts[_COMPONENTS[component.tag]] += 1
            name = full_name(namespace, component.target or component.name)
            if component.launcher and "launcher" not in out:
                out["launcher"] = name
            if component.exported and not component.launcher:
                exported.append(name.rsplit(".", 1)[-1])
    out["components"] = dict(sorted(counts.items()))
    out["exported"] = sorted(set(exported))[:_LIST_LIMIT]
    return out


def _unit(scan: Scan, module: Module, name: str) -> Unit | None:
    build = module.build
    main = module.main_manifest()
    kind = build.kind
    if kind is None:
        if not main and not build.android_block:
            return None  # a plain JVM module, or the root build file
        kind = "android-module"
    namespace = build.namespace or (namespace_of(scan.index, main) if main else None)
    navigation = _detail(
        graphs=module.graphs[:_LIST_LIMIT], destinations=module.destinations, actions=module.actions
    )
    detail = _detail(
        plugin=build.plugin,
        namespace=namespace,
        **build.fields,
        build_types=build.build_types,
        flavors=build.flavors,
        flavor_dimensions=build.flavor_dimensions,
        source_sets=sorted(module.source_sets - _USUAL_SETS),
        features=build.features,
        uses=build.uses,
        dynamic_features=build.dynamic_features,
        manifest=main,
        **_component_detail(scan, module),
        resources=dict(sorted(module.resources.items())),
        navigation=navigation,
        data_binding_layouts=module.data_binding_layouts,
    )
    tech = ["android"] + (["compose"] if "compose" in build.features else [])
    return Unit(kind, name, module.folder, module.build_file or main or module.folder, tech, detail)


def _names(files: SourceFiles) -> dict[str, str]:
    """A Gradle build's own name for its root folder, as the `jvm` pack names that unit."""
    out: dict[str, str] = {}
    for path in files.named(*_SETTINGS):
        folder = _folder(path)
        name = read_settings(files.text(path) or "", folder).name
        if name:
            out[folder] = name
    return out


def _leaf(folder: str, files: SourceFiles) -> str:
    return files.root.name if folder == "." else folder.rsplit("/", 1)[-1]


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    scan = Scan(files, RefIndex(files), found)
    modules = _modules(scan)
    names = _names(files)
    for folder, module in modules.items():
        unit = _unit(scan, module, names.get(folder) or _leaf(folder, files))
        if unit:
            found.units.append(unit)
        for path, manifest in module.manifests.items():
            _manifest_findings(scan, path, manifest)
    _room(files, found)
    return found
