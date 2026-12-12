"""Kubernetes manifests: YAML documents with apiVersion and kind, and what builds their images."""

from __future__ import annotations

import re
from dataclasses import dataclass
from weakref import WeakKeyDictionary

from ...survey import SourceFiles
from .compose_files import build_dockerfile, compose_build, is_compose, read_yaml
from .contract_files import ITEM, Item, folder_of, join_path, yaml_items
from .dockerfiles import image_name, is_dockerfile

YAML = (".yaml", ".yml")


#: API groups of files that have ``apiVersion`` and ``kind`` and are never applied to a cluster.
LOCAL_CONFIG = ("kustomize.config.k8s.io", "skaffold", "backstage.io", "kind.x-k8s.io")


#: How many names, keys or routes a row lists before it only counts.
LIMIT = 40


_API = re.compile(r"^apiVersion:", re.MULTILINE)


_KIND = re.compile(r"^kind:", re.MULTILINE)


_SEPARATOR = re.compile(r"^---(?:\s|$)")


@dataclass
class Manifest:
    """One YAML document that is a Kubernetes object."""

    path: str
    #: The line of its ``kind:``.
    line: int
    api: str
    kind: str
    name: str
    #: Empty when not written, or when a template decides it.
    namespace: str
    items: list[Item]
    #: The lines of the whole file. ``Item.line`` counts in these.
    lines: list[str]
    #: True when the document has Go template actions in it (a Helm template).
    templated: bool

    @property
    def group(self) -> str:
        return self.api.rpartition("/")[0]

    def value(self, *path: str) -> str:
        return next((i.value for i in self.items if i.path == path and i.value), "")

    def ending(self, *suffix: str) -> list[Item]:
        """Items with a value whose path ends with ``suffix``."""
        return [i for i in self.items if i.value and i.path[-len(suffix) :] == suffix]


def split(items: list[Item], lines: list[str], key: str) -> list[list[Item]]:
    """The entries of the list under ``key``, each as its own items.

    ``yaml_items`` gives every entry of a list the same path, so the entries
    are told apart by the ``-`` their first line starts with.
    """
    groups: list[list[Item]] = []
    for item in items:
        path = item.path
        if key not in path:
            continue
        at = path.index(key)
        if len(path) < at + 2 or path[at + 1] != ITEM:
            continue
        dashed = lines[item.line - 1].lstrip().startswith("-")
        if not groups or (dashed and len(path) - at <= 3):
            groups.append([])
        groups[-1].append(item)
    return groups


def tail(items: list[Item], *suffix: str) -> Item | None:
    """The first item with a value whose path ends with ``suffix``."""
    return next((i for i in items if i.value and i.path[-len(suffix) :] == suffix), None)


def templated(value: str) -> bool:
    return "{{" in value


def _documents(lines: list[str]) -> list[tuple[int, list[str]]]:
    """``(lines before it, its lines)`` for each document of a file."""
    out: list[tuple[int, list[str]]] = []
    start = 0
    for number, line in enumerate(lines):
        if _SEPARATOR.match(line):
            out.append((start, lines[start:number]))
            start = number + 1
    out.append((start, lines[start:]))
    return out


def _read(files: SourceFiles, path: str) -> list[Manifest]:
    text = files.text(path)
    if not text or not _API.search(text) or not _KIND.search(text):
        return []
    lines = text.splitlines()
    out: list[Manifest] = []
    for offset, chunk in _documents(lines):
        items = [Item(i.path, i.value, i.line + offset) for i in yaml_items(chunk)]
        top = {i.path[0]: i for i in items if len(i.path) == 1}
        api, kind = top.get("apiVersion"), top.get("kind")
        if not (api and kind and api.value and kind.value) or templated(kind.value):
            continue
        if api.value.startswith(LOCAL_CONFIG):
            continue
        doc = Manifest(path, kind.line, api.value, kind.value, "", "", items, lines,
                       any("{{" in line for line in chunk))  # fmt: skip
        doc.name = doc.value("metadata", "name") or doc.value("metadata", "generateName")
        namespace = doc.value("metadata", "namespace")
        doc.namespace = "" if templated(namespace) else namespace
        out.append(doc)
    return out


_cache: WeakKeyDictionary[SourceFiles, list[Manifest]] = WeakKeyDictionary()


def manifests(files: SourceFiles) -> list[Manifest]:
    """Every Kubernetes object written in the source. Read once: other packs ask too."""
    if files not in _cache:
        _cache[files] = [
            doc
            for path in files.with_suffix(*YAML)
            if not is_compose(path)
            for doc in _read(files, path)
        ]
    return _cache[files]


def repository(image: str) -> str:
    """An image without its tag or digest: ``ghcr.io/acme/web:1.2`` is ``ghcr.io/acme/web``."""
    repo = image.split("@", 1)[0]
    if ":" in repo.rsplit("/", 1)[-1]:
        repo = repo[: repo.rindex(":")]
    return repo


def _skaffold_builds(files: SourceFiles, known: set[str], out: dict[str, tuple[str, str]]) -> None:
    """``build.artifacts`` of a skaffold file: the image name beside the folder it is built from."""
    for path in files.named("skaffold.yaml", "skaffold.yml"):
        lines = files.lines(path)
        for artifact in split(yaml_items(lines), lines, "artifacts"):
            image = tail(artifact, "artifacts", ITEM, "image")
            context = tail(artifact, "artifacts", ITEM, "context")
            named = tail(artifact, "docker", "dockerfile")
            relative = (
                f"{context.value if context else '.'}/{named.value if named else 'Dockerfile'}"
            )
            dockerfile = join_path(folder_of(path), relative)
            if image and image.value and dockerfile in known:
                out[repository(image.value)] = (dockerfile, "skaffold")


def _compose_builds(files: SourceFiles, known: set[str], out: dict[str, tuple[str, str]]) -> None:
    """A compose service with both ``image:`` and ``build:`` names the image its build makes."""
    for path in files.files:
        if not is_compose(path):
            continue
        block = read_yaml(files.lines(path)).get("services")
        for service in block.children if block else []:
            build = compose_build(service, path.rpartition("/")[0])
            dockerfile = build_dockerfile(known, build) if build else None
            if dockerfile and service.text("image"):
                out[repository(service.text("image"))] = (dockerfile, "compose")


def image_builds(files: SourceFiles) -> dict[str, tuple[str, str]]:
    """Image repository (or its last part) to ``(Dockerfile in the source, proof)``.

    The proof is ``skaffold`` or ``compose`` when a file pairs the image name with a build,
    and ``name`` when exactly one Dockerfile is named like the image (its folder, or the part
    after ``Dockerfile.``). A name match is a convention, not a fact: open it.
    """
    known = set(files.files)
    named: dict[str, list[str]] = {}
    for path in files.files:
        if is_dockerfile(path):
            named.setdefault(image_name(path, files.root.name).lower(), []).append(path)
    out = {name: (paths[0], "name") for name, paths in named.items() if len(paths) == 1}
    paired: dict[str, tuple[str, str]] = {}
    _compose_builds(files, known, paired)
    _skaffold_builds(files, known, paired)
    for repo, hit in paired.items():
        out[repo.rsplit("/", 1)[-1].lower()] = hit
    out.update(paired)
    return out


def built_from(builds: dict[str, tuple[str, str]], image: str) -> tuple[str, str] | None:
    """The Dockerfile in the source that builds ``image``, if a file proves it."""
    repo = repository(image)
    return builds.get(repo) or builds.get(repo.rsplit("/", 1)[-1].lower())


def deploy_targets(known: set[str], folder: str) -> list[str]:
    """The files a tool reads when it is pointed at ``folder``.

    A kustomization if there is one, else a chart, else the YAML files directly in it.
    """
    prefix = f"{folder}/" if folder not in ("", ".") else ""
    for names in (("kustomization.yaml", "kustomization.yml", "Kustomization"), ("Chart.yaml",)):
        hits = [prefix + name for name in names if prefix + name in known]
        if hits:
            return hits[:1]
    return sorted(
        path
        for path in known
        if path.startswith(prefix) and "/" not in path[len(prefix) :] and path.endswith(YAML)
    )
