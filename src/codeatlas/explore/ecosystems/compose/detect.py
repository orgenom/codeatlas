"""Compose: what a stack's files say is built, started, stored and connected.

The ``docker`` pack lists the services. This one reads the same files for what
ties them to the rest: the folder each service is built from, edges between
services, stores proven by a well-known image, named volumes, networks,
published ports and the names of environment variables.

There is no YAML library here on purpose (standard library only). ``read_yaml``
understands the subset compose files use: nested mappings, lists, lists of
mappings and one-line ``[a, b]`` lists. Anchors, merges (``<<``) and multi-document
files are not followed.
"""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import Dependency, Findings, Literal, Runtime, SourceFiles
from .. import resolver
from ..shared.compose_files import (
    Node,
    build_dockerfile,
    compose_build,
    is_compose,
    join_path,
    read_yaml,
    store_of,
)

#: The names the ``docker`` pack reads services from. Others are listed here instead.
_DOCKER_READS = re.compile(r"^(?:docker-compose\.(?:[\w.-]+\.)?ya?ml|compose\.ya?ml)$")
_ENV_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_PORT = re.compile(r"^\d+$")
#: `${NAME}` and `${NAME:-default}`: read from the shell or `.env` when the stack starts.
#: A bare `$NAME` is left out: shell snippets in `command:` look the same.
_SUBSTITUTED = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)(?::?[-?+][^}]*)?\}")
#: What a folder holds that says which unit a build context builds.
_MANIFESTS = (
    "package.json", "pyproject.toml", "requirements.txt", "go.mod", "cargo.toml", "pom.xml",
    "build.gradle", "build.gradle.kts", "gemfile", "composer.json", "mix.exs",
)  # fmt: skip
_MANIFEST_SUFFIXES = (".csproj", ".fsproj", ".sln")


#: Roles that carry messages. Their rows are ``broker``, like the ones celery and spring
#: propose; every other role is a ``datastore``.
BROKER_ROLES = frozenset({"queue", "stream"})


def _names(node: Node | None) -> list[tuple[str, int]]:
    """A list of names written as a list or as the keys of a mapping."""
    if node is None:
        return []
    keys = [(c.key, c.line) for c in node.children if c.key and not c.item]
    return keys or node.values()


def _published(port: Node) -> list[tuple[str, int]]:
    """Host ports: the part other programs connect to. ``8080:80`` publishes 8080."""
    out: list[tuple[str, int]] = []
    for child in port.children:
        if child.item and not child.value:  # long form: `- target: 80` / `published: 8080`
            value = child.text("published") or child.text("target")
            if value:
                out.append((value, child.line))
    for value, line in port.values():
        parts = value.split("/", 1)[0].rsplit(":", 2)
        host = parts[-2] if len(parts) > 1 else parts[-1]
        out.append((host if _PORT.match(host) else value, line))
    return out


def _env_names(node: Node | None) -> list[tuple[str, int]]:
    """Variable names under ``environment:``, as ``KEY: v`` or ``- KEY=v`` or ``- KEY``."""
    if node is None:
        return []
    names = [(c.key, c.line) for c in node.children if c.key and not c.item]
    names += [(value.split("=", 1)[0].strip(), line) for value, line in node.values()]
    return [(name, line) for name, line in names if _ENV_NAME.match(name)]


def _paths(node: Node | None) -> list[tuple[str, int]]:
    """Paths written as one value, a list, or a list of ``path:`` mappings."""
    if node is None:
        return []
    out = node.values()
    out += [(c.text("path"), c.line) for c in node.children if c.item and c.text("path")]
    return out


def _manifests(files: list[str], context: str) -> list[str]:
    """Build manifests directly in a context folder: they say which unit the image holds."""
    prefix = f"{context}/" if context else ""
    out = []
    for path in files:
        base = path[len(prefix) :].lower()
        if path.startswith(prefix) and "/" not in base:
            if base in _MANIFESTS or base.endswith(_MANIFEST_SUFFIXES):
                out.append(path)
    return sorted(out)


def _service(
    found: Findings, files: SourceFiles, path: str, service: Node, builds: dict[str, dict[str, object]]
) -> None:  # fmt: skip
    folder, name = path.rpartition("/")[0], service.key
    image = service.text("image")
    found.literals.append(Literal("compose-service", name, path, service.line))
    build = compose_build(service, folder)
    if build:
        dockerfile = build_dockerfile(set(files.files), build)
        builds[name] = {
            "context": build.context or ".", "dockerfile": dockerfile or build.dockerfile,
            **({"target": build.target} if build.target else {}),
            "manifests": _manifests(files.files, build.context),
        }  # fmt: skip
        found.dependencies.append(
            Dependency(name, dockerfile or build.context or ".", "builds", path, build.line)
        )
    if image:
        image_line = service.get("image")
        found.literals.append(
            Literal("image", image, path, image_line.line if image_line else None)
        )
        store = store_of(image)
        if store and not build:
            found.runtime.append(
                Runtime("broker" if store[1] in BROKER_ROLES else "datastore", name, path,
                        service.line, {"engine": store[0], "role": store[1], "image": image,
                                       "proof": "compose image"})
            )  # fmt: skip
    for other, line in _names(service.get("depends_on")) + _names(service.get("links")):
        found.dependencies.append(
            Dependency(name, other.split(":", 1)[0], "depends_on", path, line)
        )
    extends = service.get("extends")
    if extends is not None and (extends.value or extends.text("service")):
        base = extends.value or extends.text("service")
        found.dependencies.append(Dependency(name, base, "extends", path, extends.line))
    ports = service.get("ports")
    for port, line in _published(ports) if ports else []:
        found.literals.append(Literal("port", port, path, line))
    for variable, line in _env_names(service.get("environment")):
        found.literals.append(Literal("env", variable, path, line))
    for env_file, line in _paths(service.get("env_file")):
        found.literals.append(Literal("compose-env-file", env_file, path, line))
    if not _DOCKER_READS.match(path.rsplit("/", 1)[-1].lower()):
        found.runtime.append(
            Runtime(
                "workload", name, path, service.line, {"platform": "compose", **_detail(service)}
            )
        )


def _detail(service: Node) -> dict[str, object]:
    """A service as the ``docker`` pack would list it, for the files it does not read."""
    out: dict[str, object] = {}
    for key in ("image", "build", "command"):
        node = service.get(key)
        if node is not None and (node.value or node.text("context")):
            out[key] = node.value or node.text("context")
    for key in ("ports", "depends_on", "profiles"):
        names = [name for name, _ in _names(service.get(key))]
        if names:
            out[key] = names
    return out


def _substituted(found: Findings, files: SourceFiles, path: str) -> None:
    """Names the stack takes from outside with ``${NAME}``, once per name and file."""
    seen: set[str] = set()
    for number, line in enumerate(files.lines(path), start=1):
        for name in _SUBSTITUTED.findall(line):
            if name not in seen and not line.lstrip().startswith("#"):
                seen.add(name)
                found.literals.append(Literal("compose-variable", name, path, number))


def _stack(found: Findings, files: SourceFiles, folder: str, paths: list[str]) -> None:
    """One folder's compose files: together they are one stack, started as one thing."""
    services: list[str] = []
    builds: dict[str, dict[str, object]] = {}
    name = ""
    for path in paths:
        tree = read_yaml(files.lines(path))
        _substituted(found, files, path)
        name = name or tree.text("name")
        block = tree.get("services")
        for service in block.children if block else []:
            if service.key and not service.item:
                if service.key not in services:
                    services.append(service.key)
                _service(found, files, path, service, builds)
        for kind in ("volumes", "networks"):
            for entry, line in _names(tree.get(kind)):
                found.runtime.append(Runtime(kind[:-1], entry, path, line))
    if not services:
        return
    label = name or (folder.rsplit("/", 1)[-1] if folder else files.root.name)
    detail: dict[str, object] = {"folder": folder or ".", "files": paths, "services": services}
    if builds:
        detail["builds"] = builds
    # A runtime row, as the `docker` pack does for images and services, and not a build unit:
    # a stack is started, not built, and the code it runs already has units of its own.
    found.runtime.append(Runtime("compose-project", label, paths[0], 1, detail))


def _order(path: str) -> tuple[int, str]:
    """The base file before its overrides: ``compose.yaml`` before ``compose.prod.yaml``."""
    return (path.rsplit("/", 1)[-1].count("."), path)


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    folders: dict[str, list[str]] = {}
    for path in files.files:
        if is_compose(path):
            folders.setdefault(path.rpartition("/")[0], []).append(path)
    for folder, paths in sorted(folders.items()):
        _stack(found, files, folder, sorted(paths, key=_order))
    return found


def _targets(index: RefIndex, path: str) -> dict[str, list[str]]:
    """Every path a compose file names, as written, to the files in the source it means."""
    folder = path.rpartition("/")[0]
    tree = read_yaml(index.files.lines(path))
    table: dict[str, list[str]] = {}

    def add(written: str, target: str | None) -> None:
        if target and index.exists(target) and target not in table.setdefault(written, []):
            table[written].append(target)

    block = tree.get("services")
    for service in block.children if block else []:
        build = compose_build(service, folder)
        if build:
            dockerfile = build_dockerfile(index.all, build)
            for written in build.written:
                add(written, dockerfile)
        for written, _ in _paths(service.get("env_file")):
            add(written, join_path(folder, written))
        extends = service.get("extends")
        if extends is not None and extends.text("file"):
            add(extends.text("file"), join_path(folder, extends.text("file")))
        volumes = service.get("volumes")
        for written, _ in volumes.values() if volumes else []:
            source = written.split(":", 1)[0]
            if source.startswith((".", "/")):  # a bind mount. A bare name is a named volume.
                add(written, join_path(folder, source))
    for written, _ in _paths(tree.get("include")):
        add(written, join_path(folder, written))
    return table


@resolver("compose-path")
def resolve_path(index: RefIndex, origin: str, target: str) -> list[str] | None:
    """A path written in a compose file, seen from that file's folder."""
    if not is_compose(origin):
        return None
    tables = index.cache.setdefault("compose-paths", {})
    if origin not in tables:
        tables[origin] = _targets(index, origin)
    return tables[origin].get(target)
