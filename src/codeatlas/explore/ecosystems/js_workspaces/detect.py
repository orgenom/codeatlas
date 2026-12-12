"""JS workspaces: the root, its members, their role, and the links between members.

What is read: ``workspaces`` in ``package.json`` (npm, Yarn, Bun), ``packages`` in
``pnpm-workspace.yaml`` and in ``lerna.json``. The node pack already makes a
``node-package`` unit for every ``package.json``; this adds what only the workspace
knows: which packages belong together, which are deployable, and which use which.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

from ....paths import glob_to_regex
from ...refs import RefIndex
from ...survey import Dependency, Findings, SourceFiles, Unit
from .. import resolver
from ..shared.js_paths import resolve_relative
from ..shared.tsconfig import alias_target

#: A file directly in a member folder that only something deployed or run has.
#: ``vite.config.*`` and ``app.json`` are absent on purpose: libraries have them too.
APP_FILES = (
    "next.config.*", "nuxt.config.*", "astro.config.*", "svelte.config.*", "remix.config.*",
    "gatsby-config.*", "angular.json", "dockerfile", "procfile", "wrangler.toml", "wrangler.json",
    "wrangler.jsonc", "vercel.json", "netlify.toml", "fly.toml", "firebase.json",
    "serverless.yml", "serverless.yaml", "serverless.ts", "electron-builder.*",
    "capacitor.config.*",
)  # fmt: skip
#: A ``start`` script that runs a server or an app, not a watcher or a storybook.
_START = re.compile(
    r"^(?:cross-env\s+(?:\w+=\S+\s+)+|dotenv\s+(?:-\S+\s+)*(?:--\s+)?)?"
    r"(?:node|nodemon|ts-node|tsx|bun|deno|next|nest|nuxt|remix-serve|react-scripts|expo|electron)\b"
)
#: Manifest fields that only something meant to be imported declares.
LIBRARY_FIELDS = ("exports", "types", "typings", "publishConfig")
#: Dependency fields, and the kind a link to another member gets.
DEPENDENCY_FIELDS = (
    ("dependencies", "project"), ("peerDependencies", "project"),
    ("optionalDependencies", "project"), ("devDependencies", "project-dev"),
)  # fmt: skip
#: Folders a manifest points into that are built, where the source is beside them in ``src``.
OUTPUT_FOLDERS = ("dist", "build", "lib", "out", "esm", "cjs", "es")
#: Which condition of an ``exports`` entry to prefer: the one nearest the source.
CONDITIONS = ("source", "development", "import", "default", "require", "types")
_PNPM_ITEM = re.compile(r"""^\s*-\s*['"]?([^'"#\s]+)['"]?""")
_QUOTED = re.compile(r"""['"]([^'"]+)['"]""")
_TYPES = re.compile(r"\.d\.[mc]?ts$")


@dataclass
class Package:
    """One ``package.json``. ``folder`` is ``""`` at the source root."""

    folder: str
    manifest: str
    data: dict[str, Any]

    @property
    def name(self) -> str:
        """The same name the node pack gives the unit, so the two can be joined."""
        name = self.data.get("name")
        return name if isinstance(name, str) and name else (self.folder or ".")


@dataclass
class Workspace:
    root: str
    #: ``npm``, ``yarn``, ``bun``, ``pnpm`` or ``lerna``.
    tool: str
    #: The file that holds the list of member globs.
    declared_in: str
    patterns: list[str]
    lerna: bool = False
    members: list[Package] = field(default_factory=list)


def read_packages(files: SourceFiles) -> dict[str, Package]:
    """Every readable ``package.json``, by folder."""
    out: dict[str, Package] = {}
    for manifest in files.named("package.json"):
        try:
            data = json.loads(files.text(manifest) or "")
        except json.JSONDecodeError:
            continue
        if isinstance(data, dict):
            folder = manifest.rpartition("/")[0]
            out[folder] = Package(folder, manifest, data)
    return out


def _manifest_patterns(data: dict[str, Any]) -> list[str]:
    """``workspaces``: a list, or Yarn 1's ``{"packages": [...]}``."""
    spaces = data.get("workspaces")
    if isinstance(spaces, dict):
        spaces = spaces.get("packages")
    return [s for s in spaces if isinstance(s, str)] if isinstance(spaces, list) else []


def pnpm_patterns(lines: list[str]) -> list[str]:
    """The ``packages:`` list of ``pnpm-workspace.yaml``, read without a YAML library.

    Block and flow lists are both read. Without the key pnpm takes every sub-folder.
    """
    out: list[str] = []
    inside = found = False
    for line in lines:
        if re.match(r"packages\s*:", line):
            inside = found = True
            out += _QUOTED.findall(line.partition(":")[2])
        elif inside and (match := _PNPM_ITEM.match(line)):
            out.append(match.group(1))
        elif inside and line.strip() and not line.lstrip().startswith("#"):
            inside = False
    return out if found else ["**"]


def _tool(files: SourceFiles, package: Package) -> str:
    """Which program reads ``workspaces``: said by ``packageManager``, else by the lock file."""
    manager = package.data.get("packageManager")
    if isinstance(manager, str) and manager.partition("@")[0] in ("npm", "yarn", "pnpm", "bun"):
        return manager.partition("@")[0]
    prefix = f"{package.folder}/" if package.folder else ""
    beside = {f[len(prefix) :] for f in [*files.files, *files.generated] if f.startswith(prefix)}
    if beside & {"yarn.lock", ".yarnrc.yml", ".yarnrc"}:
        return "yarn"
    if beside & {"bun.lock", "bun.lockb"}:
        return "bun"
    return "npm"


def _expand(space: Workspace, packages: dict[str, Package]) -> list[Package]:
    """The packages whose folder one of the globs names. ``!glob`` takes folders out again."""

    def clean(pattern: str) -> str:
        return pattern.removeprefix("./").rstrip("/")

    include = [glob_to_regex(clean(p)) for p in space.patterns if not p.startswith("!")]
    exclude = [glob_to_regex(clean(p[1:])) for p in space.patterns if p.startswith("!")]
    prefix = f"{space.root}/" if space.root else ""
    members: list[Package] = []
    for folder, package in sorted(packages.items()):
        if folder == space.root or not folder.startswith(prefix):
            continue
        inner = folder[len(prefix) :]
        if any(rx.fullmatch(inner) for rx in include) and not any(
            rx.fullmatch(inner) for rx in exclude
        ):
            members.append(package)
    return members


def workspaces(files: SourceFiles, packages: dict[str, Package]) -> list[Workspace]:
    """Every declared workspace. One per root: pnpm's file wins over ``package.json``."""
    found: dict[str, Workspace] = {}
    for path in files.named("pnpm-workspace.yaml"):
        root = path.rpartition("/")[0]
        found[root] = Workspace(root, "pnpm", path, pnpm_patterns(files.lines(path)))
    for root, package in packages.items():
        patterns = _manifest_patterns(package.data)
        if patterns and root not in found:
            found[root] = Workspace(root, _tool(files, package), package.manifest, patterns)
    for path in files.named("lerna.json"):
        root = path.rpartition("/")[0]
        if root in found:
            found[root].lerna = True
            continue
        try:
            data = json.loads(files.text(path) or "")
        except json.JSONDecodeError:
            continue
        listed = data.get("packages") if isinstance(data, dict) else None
        patterns = [p for p in listed if isinstance(p, str)] if isinstance(listed, list) else []
        found[root] = Workspace(root, "lerna", path, patterns or ["packages/*"], lerna=True)
    for space in found.values():
        space.members = _expand(space, packages)
    return [found[root] for root in sorted(found)]


def _children(files: SourceFiles) -> dict[str, set[str]]:
    """Folder to the lowercase names of the files directly in it."""
    out: dict[str, set[str]] = {}
    for path in files.files:
        folder, _, name = path.rpartition("/")
        out.setdefault(folder, set()).add(name.lower())
    return out


def app_proof(package: Package, beside: set[str]) -> list[str]:
    """What shows this member is run or deployed: a platform file or a ``start`` script."""
    tests = [glob_to_regex(glob) for glob in APP_FILES]
    proof = sorted(name for name in beside if any(rx.fullmatch(name) for rx in tests))
    scripts = package.data.get("scripts")
    start = scripts.get("start") if isinstance(scripts, dict) else None
    if isinstance(start, str) and _START.match(start.strip()):
        proof.append(f"scripts.start: {start.strip()}")
    return proof


def _line_of(lines: list[str], key: str) -> int | None:
    return next((i for i, text in enumerate(lines, 1) if f'"{key}"' in text), None)


def _links(files: SourceFiles, package: Package, names: set[str]) -> list[Dependency]:
    """One link per member this manifest names, whatever field names it first."""
    out: list[Dependency] = []
    seen = {package.name}
    lines = files.lines(package.manifest)
    for key, kind in DEPENDENCY_FIELDS:
        section = package.data.get(key)
        for dep in section if isinstance(section, dict) else {}:
            if dep in names and dep not in seen:
                seen.add(dep)
                out.append(
                    Dependency(package.name, dep, kind, package.manifest, _line_of(lines, dep))
                )
    return out


def _member_unit(
    space: Workspace, package: Package, apps: list[str], users: list[str]
) -> Unit | None:
    """A member whose role a file proves. An app that is also imported stays an app."""
    library = [f"package.json `{key}`" for key in LIBRARY_FIELDS if key in package.data]
    if users:
        library.append(f"used by {', '.join(sorted(users))}")
    if not apps and not library:
        return None
    detail: dict[str, Any] = {"workspace": space.root or ".", "proof": apps or library}
    if apps and users:
        detail["used_by"] = sorted(users)
    kind = "workspace-app" if apps else "workspace-library"
    tech = [space.tool]
    return Unit(
        kind, package.name, package.folder or ".", package.manifest, tech, detail, refines=True
    )


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    packages = read_packages(files)
    children = _children(files)
    for space in workspaces(files, packages):
        root = packages.get(space.root)
        names = {member.name for member in space.members}
        links = [
            link
            for package in ([root] if root else []) + space.members
            for link in _links(files, package, names)
        ]
        found.dependencies += links
        unclassified: list[str] = []
        for member in space.members:
            users = [link.unit for link in links if link.on == member.name]
            apps = app_proof(member, children.get(member.folder, set()))
            unit = _member_unit(space, member, apps, users)
            if unit:
                found.units.append(unit)
            else:
                unclassified.append(member.folder)
        fallback = space.root.rsplit("/", 1)[-1] if space.root else files.root.name
        detail: dict[str, Any] = {
            # Said here too: folded into the root package's unit, the manifest is package.json.
            "declared_in": space.declared_in,
            "patterns": space.patterns,
            "members": [member.folder for member in space.members],
        }
        if unclassified:
            detail["unclassified"] = unclassified
        tech = [space.tool] + (["lerna"] if space.lerna and space.tool != "lerna" else [])
        name = root.name if root and root.name != "." else fallback
        found.units.append(
            Unit(
                "js-workspace",
                name,
                space.root or ".",
                space.declared_in,
                tech,
                detail,
                refines=True,
            )
        )
    return found


def _targets(value: Any) -> list[str]:
    """The files one ``exports`` value may mean, the condition nearest the source first."""
    if isinstance(value, str):
        return [value]
    if isinstance(value, list):
        return [target for item in value for target in _targets(item)]
    if isinstance(value, dict):
        keys = [k for k in CONDITIONS if k in value] + [k for k in value if k not in CONDITIONS]
        return [target for key in keys for target in _targets(value[key])]
    return []


def exported(exports: Any, key: str) -> list[str]:
    """What ``exports`` says the subpath ``key`` (``.`` or ``./x``) is. Reads ``./*`` patterns."""
    if not isinstance(exports, dict) or not any(k.startswith(".") for k in exports):
        return _targets(exports) if key == "." else []
    if key in exports:
        return _targets(exports[key])
    for pattern, value in exports.items():
        before, star, after = pattern.partition("*")
        if (
            star
            and key.startswith(before)
            and key.endswith(after)
            and len(key) >= len(before) + len(after)
        ):
            middle = key[len(before) : len(key) - len(after)]
            return [target.replace("*", middle) for target in _targets(value)]
    return []


def _variants(written: str) -> list[str]:
    """A manifest path, and where its source is if the path points at build output."""
    path = _TYPES.sub("", written.removeprefix("./"))
    first, _, rest = path.partition("/")
    return [path, f"src/{rest}", rest] if rest and first in OUTPUT_FOLDERS else [path]


def entry_file(index: RefIndex, package: Package, subpath: str) -> str | None:
    """The source file ``name`` or ``name/subpath`` loads, by the manifest then by convention."""
    written = exported(package.data.get("exports"), f"./{subpath}" if subpath else ".")
    if not subpath:
        fields = (package.data.get(key) for key in ("source", "module", "main", "types"))
        written += [value for value in fields if isinstance(value, str)]
    written += [subpath, f"src/{subpath}"] if subpath else ["src/index", "index"]
    for path in written:
        for variant in _variants(path):
            hit = resolve_relative(index, package.manifest, f"./{variant}")
            if isinstance(hit, str) and hit != package.manifest:
                return hit
    return None


def _members(index: RefIndex) -> dict[str, Package]:
    """Member name to package, for every workspace. A name two members share is left out."""
    if "js-workspaces" not in index.cache:
        table: dict[str, Package | None] = {}
        for space in workspaces(index.files, read_packages(index.files)):
            for member in space.members:
                table[member.name] = None if member.name in table else member
        index.cache["js-workspaces"] = {name: pkg for name, pkg in table.items() if pkg}
    return index.cache["js-workspaces"]


@resolver("js-workspace-package")
def resolve_package(index: RefIndex, origin: str, target: str) -> str | None:
    """``@scope/name/sub`` to a file, when ``@scope/name`` is a member of a workspace here."""
    parts = target.split("/")
    size = 2 if target.startswith("@") else 1
    package = _members(index).get("/".join(parts[:size]))
    if package is None or alias_target(index, origin, target):
        return None  # not a member, or a `paths` alias the tsconfig pack has already counted
    return entry_file(index, package, "/".join(parts[size:]))
