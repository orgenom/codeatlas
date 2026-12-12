"""Kustomize: what each kustomization pulls together, and which ones are environments.

A kustomization lists manifests, other kustomizations (bases and components),
patches and files to generate ConfigMaps and Secrets from. One that builds on
another kustomization in the source is an overlay: in practice an environment.

Read with ``yaml_items`` (block-style YAML by indentation). Inline patches are
text blocks and are skipped, flow-style lists (``resources: [a.yaml]``) are
missed, and what a patch changes is not worked out.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from ...refs import RefIndex
from ...survey import Dependency, Findings, Literal, Runtime, SourceFiles
from .. import resolver
from ..shared.contract_files import ITEM, Item, folder_of, is_url, join_path, yaml_items
from ..shared.k8s_manifests import LIMIT, deploy_targets, split, tail, templated

NAMES = ("kustomization.yaml", "kustomization.yml", "kustomization")
#: Top-level lists whose items are paths, to what the item is.
_LISTS = {
    "resources": "resource", "bases": "resource", "components": "component",
    "patchesStrategicMerge": "patch", "crds": "file", "configurations": "file",
    "generators": "file", "transformers": "file",
}  # fmt: skip
#: Keys inside a list entry whose value is a path.
_PATH_KEYS = (
    ("patches", ITEM, "path"), ("patchesJson6902", ITEM, "path"), ("replacements", ITEM, "path"),
    ("helmCharts", ITEM, "valuesFile"), ("configMapGenerator", ITEM, "env"),
    ("secretGenerator", ITEM, "env"),
)  # fmt: skip
_GENERATORS = {
    "configMapGenerator": ("ConfigMap", "k8s-configmap"),
    "secretGenerator": ("Secret", "secret"),
}


def is_kustomization(files: SourceFiles, path: str) -> bool:
    """A file kustomize reads. Flux names its own object ``Kustomization`` too: not that one."""
    if path.rsplit("/", 1)[-1].lower() not in NAMES:
        return False
    return "toolkit.fluxcd.io" not in (files.text(path) or "")[:2048]


@dataclass
class Named:
    """One path written in a kustomization: what it is for and what it means in the source."""

    written: str
    what: str
    line: int
    targets: list[str] = field(default_factory=list)
    #: The folder, when the path is a folder holding another kustomization.
    folder: str = ""
    remote: bool = False


def _remote(value: str) -> bool:
    return is_url(value) or "?ref=" in value or value.startswith(("github.com/", "git@", "oci:"))


def _named(items: list[Item]) -> list[tuple[str, str, int]]:
    """``(what, path as written, line)`` for every place a kustomization names a file."""
    out: list[tuple[str, str, int]] = []
    for item in items:
        value, path = item.value, item.path
        if not value or templated(value):
            continue
        if len(path) == 2 and path[1] == ITEM and path[0] in _LISTS:
            out.append((_LISTS[path[0]], value, item.line))
        elif path in _PATH_KEYS:
            out.append(("patch" if path[0].startswith("patch") else "file", value, item.line))
        elif len(path) == 4 and path[0] in _GENERATORS and path[2] in ("files", "envs"):
            out.append(("file", value.rpartition("=")[2], item.line))  # `key=path` or `path`
    return out


def read(files: SourceFiles, path: str) -> list[Named]:
    """Every path a kustomization names, resolved against the files of the source."""
    known = set(files.files) | set(files.all_files)
    folder = folder_of(path)
    out: list[Named] = []
    for what, value, line in _named(yaml_items(files.lines(path))):
        if _remote(value):
            out.append(Named(value, what, line, remote=True))
            continue
        target = join_path(folder, value)
        if target in known:
            out.append(Named(value, what, line, [target]))
        elif target in files.folders or not target:
            targets = deploy_targets(known, target)
            inner = bool(targets) and targets[0].rsplit("/", 1)[-1].lower() in NAMES
            out.append(Named(value, what, line, targets, (target or ".") if inner else ""))
        elif " " not in value:
            out.append(Named(value, what, line))  # named, and not in the source
    return out


def _images(items: list[Item], lines: list[str]) -> list[tuple[str, str, int]]:
    """``images:`` overrides as ``(what is replaced, what it becomes, line)``."""
    out: list[tuple[str, str, int]] = []
    for entry in split([i for i in items if i.path[0] == "images"], lines, "images"):
        name = tail(entry, "images", ITEM, "name")
        new, tag = tail(entry, "images", ITEM, "newName"), tail(entry, "images", ITEM, "newTag")
        if name and name.value:
            image = (new.value if new else name.value) or name.value
            out.append((name.value, f"{image}:{tag.value}" if tag else image, name.line))
    return out


def _kustomization(
    found: Findings, files: SourceFiles, path: str, used_by: dict[str, list[str]]
) -> None:
    lines = files.lines(path)
    items = yaml_items(lines)
    top = {i.path[0]: i.value or "" for i in items if len(i.path) == 1}
    folder = folder_of(path)
    name = folder.rsplit("/", 1)[-1] if folder != "." else files.root.name
    named = read(files, path)
    bases = [n for n in named if n.folder and n.what == "resource"]
    role = "component" if top.get("kind") == "Component" else "overlay" if bases else "base"
    generated: list[str] = []
    for key, (kind, literal) in _GENERATORS.items():
        for item in items:
            if item.path == (key, ITEM, "name") and item.value:
                generated.append(f"{kind}/{item.value}")
                found.literals.append(Literal(literal, item.value, path, item.line))
    images = _images(items, lines)
    for _, image, line in images:
        found.literals.append(Literal("image", image, path, line))
    for other in named:
        if other.folder:
            kind = "kustomize-component" if other.what == "component" else "kustomize-base"
            found.dependencies.append(Dependency(folder, other.folder, kind, path, other.line))
        elif other.remote:
            found.dependencies.append(
                Dependency(folder, other.written, "kustomize-remote", path, other.line)
            )
    namespace = top.get("namespace", "")
    if namespace:
        line = next(i.line for i in items if i.path == ("namespace",))
        found.literals.append(Literal("k8s-namespace", namespace, path, line))
    detail: dict[str, Any] = {
        "role": role,
        "environment": name if role == "overlay" else "",
        "namespace": namespace,
        "name_prefix": top.get("namePrefix", ""),
        "name_suffix": top.get("nameSuffix", ""),
        "bases": [n.folder for n in bases],
        "components": [n.folder or n.written for n in named if n.what == "component"],
        "resources": [
            n.written for n in named if n.what == "resource" and not n.folder and not n.remote
        ][:LIMIT],
        "remote": [n.written for n in named if n.remote],
        "patches": len([n for n in named if n.what == "patch"])
        + len(
            [
                i
                for i in items
                if i.path in (("patches", ITEM, "patch"), ("patchesJson6902", ITEM, "patch"))
            ]
        ),
        "images": [f"{old} -> {new}" for old, new, _ in images],
        "generates": generated,
        "helm_charts": [
            i.value for i in items if i.path == ("helmCharts", ITEM, "name") and i.value
        ],
        "missing": [n.written for n in named if not n.targets and not n.remote],
        "used_by": used_by.get(folder, []),
    }
    if role == "overlay":  # the same kind the CI packs use for a deploy job's environment
        found.literals.append(Literal("deploy-environment", name, path, 1))
    kept = {k: v for k, v in detail.items() if v not in ("", [], 0)}
    found.runtime.append(Runtime("kustomize-kustomization", name, path, 1, kept))


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    paths = [p for p in files.files if is_kustomization(files, p)]
    used_by: dict[str, list[str]] = {}
    for path in paths:
        for other in read(files, path):
            if other.folder:
                used_by.setdefault(other.folder, []).append(folder_of(path))
    for path in paths:
        _kustomization(found, files, path, used_by)
    return found


@resolver("kustomize-path")
def resolve_path(index: RefIndex, origin: str, target: str) -> list[str] | None:
    """A path written in a kustomization, seen from its folder. A folder is its kustomization."""
    if not is_kustomization(index.files, origin):
        return None
    tables = index.cache.setdefault("kustomize-paths", {})
    if origin not in tables:
        table: dict[str, list[str]] = {}
        for named in read(index.files, origin):
            table.setdefault(named.written, []).extend(named.targets)
        tables[origin] = table
    return tables[origin].get(target.rpartition("=")[2]) or None
