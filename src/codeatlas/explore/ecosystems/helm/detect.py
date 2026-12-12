"""Helm: charts, what their values set, and the releases a helmfile installs.

A chart is a unit: it is versioned, packaged and installed alone. Its
``templates/`` are Kubernetes manifests with Go template actions and are read by
the ``kubernetes`` pack. This pack reads what is plain YAML: ``Chart.yaml``,
the values files and ``helmfile.yaml``.

Values have no schema, so only the shapes ``helm create`` and the common charts
use are recognised: ``image.repository``, ``service.port``, ``env`` lists and
maps, ``ingress.hosts``. Anything else in a values file is not reported.
"""

from __future__ import annotations

import re
from typing import Any

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, Runtime, SourceFiles, Unit
from .. import resolver
from ..shared.compose_files import STORES
from ..shared.contract_files import ITEM, Item, folder_of, join_path, yaml_items
from ..shared.k8s_manifests import (
    LIMIT,
    built_from,
    deploy_targets,
    image_builds,
    split,
    tail,
    templated,
)

_HELMFILE = re.compile(r"^helmfile(?:\.[\w-]+)?\.ya?ml(?:\.gotmpl)?$")
_VALUES = re.compile(r"^values(?:[-._]([\w-]+))?\.ya?ml$")
_DEFINE = re.compile(r"""\{\{-?\s*define\s+"([^"]+)\"""")
_ENV_LIKE = re.compile(r"^[A-Z][A-Z0-9_]*$")
_PORT = re.compile(r"^\d+$")
_ENV_KEYS = ("env", "extraEnv", "extraEnvVars", "envVars")


def is_helmfile(path: str) -> bool:
    folder, _, base = path.rpartition("/")
    return bool(_HELMFILE.match(base.lower())) or folder.endswith("helmfile.d")


def chart_roots(files: SourceFiles) -> list[str]:
    """Folders holding a ``Chart.yaml``, deepest first. ``""`` is the source root."""
    known = set(files.files) | set(files.all_files)
    roots = [p.rpartition("/")[0] for p in known if p.rsplit("/", 1)[-1] == "Chart.yaml"]
    return sorted(roots, key=lambda r: -len(r))


def chart_of(roots: list[str], path: str) -> str | None:
    """The chart a file belongs to: the nearest folder above it with a ``Chart.yaml``."""
    return next((r for r in roots if not r or path.startswith(r + "/")), None)


def _under(folder: str, path: str) -> str | None:
    """``path`` relative to ``folder``, or None when it is not inside."""
    if not folder:
        return path
    return path[len(folder) + 1 :] if path.startswith(folder + "/") else None


# -- values ------------------------------------------------------------------------------


def _values_files(files: SourceFiles, folder: str) -> list[tuple[str, str]]:
    """``(path, environment)`` for a chart's values files. The default file has no environment."""
    out: list[tuple[str, str]] = []
    for path in files.files:
        inside = _under(folder, path)
        if inside is None:
            continue
        head, _, base = inside.rpartition("/")
        named = _VALUES.match(base.lower())
        if not head and named:
            out.append((path, named.group(1) or ""))
        elif head in ("values", "environments", "envs") and base.lower().endswith(
            (".yaml", ".yml")
        ):
            out.append((path, base.rsplit(".", 1)[0]))
    return sorted(out, key=lambda pair: (pair[1] != "", pair[0]))


def _value_literals(items: list[Item]) -> list[tuple[str, str, int]]:
    """``(kind, value, line)`` for the shapes of values the usual charts agree on."""
    out: list[tuple[str, str, int]] = []
    for item in items:
        path, value = item.path, item.value
        if path[-1:] == ("image",) and value and not value.startswith("{"):
            out.append(("image", value, item.line))
        elif path[-2:] == ("image", "repository") and value:
            out.append(("image", value, item.line))
        elif path[-2:] == ("service", "port") and value and _PORT.match(value):
            out.append(("port", value, item.line))
        elif path[-3:-1] in [(key, ITEM) for key in _ENV_KEYS] and path[-1] == "name" and value:
            out.append(("env", value, item.line))
        elif len(path) > 1 and path[-2] in _ENV_KEYS and _ENV_LIKE.match(path[-1]):
            out.append(("env", path[-1], item.line))
        elif "ingress" in path and value and path[-1:] == ("host",):
            out.append(("k8s-host", value, item.line))
        elif (
            "ingress" in path
            and value
            and (path[-3:] == ("paths", ITEM, "path") or path[-2:] == ("paths", ITEM))
        ):
            out.append(("route", value, item.line))
    return [(kind, value, line) for kind, value, line in out if not templated(value)]


def _read_values(found: Findings, files: SourceFiles, chart: str, path: str,
                 builds: dict[str, tuple[str, str]]) -> list[str]:  # fmt: skip
    """Literals of one values file. Returns its top-level keys."""
    items = yaml_items(files.lines(path))
    for kind, value, line in _value_literals(items):
        found.literals.append(Literal(kind, value, path, line))
        hit = built_from(builds, value) if kind == "image" else None
        if hit:
            found.dependencies.append(
                Dependency(chart, hit[0], "builds", path, line, f"proof: {hit[1]}")
            )
    return [i.path[0] for i in items if len(i.path) == 1]


# -- charts ------------------------------------------------------------------------------


def _dependencies(
    found: Findings, files: SourceFiles, chart: str, path: str
) -> list[dict[str, str]]:
    """``dependencies:`` of a ``Chart.yaml`` (or Helm 2's ``requirements.yaml``)."""
    lines = files.lines(path)
    out: list[dict[str, str]] = []
    for entry in split(yaml_items(lines), lines, "dependencies"):
        facts = {
            key: item.value or ""
            for key in ("name", "version", "repository", "alias", "condition")
            if (item := tail(entry, "dependencies", ITEM, key))
        }
        name = facts.get("name")
        if not name:
            continue
        out.append(facts)
        line = entry[0].line
        note = " ".join(v for v in (facts.get("version"), facts.get("repository")) if v) or None
        found.dependencies.append(Dependency(chart, name, "helm-dependency", path, line, note))
        store = STORES.get(name.lower())
        if store:  # a chart named after a store installs that store beside the release
            detail = {"engine": store[0], "role": store[1], "chart": name, "needed_by": chart,
                      "condition": facts.get("condition", "")}  # fmt: skip
            found.runtime.append(Runtime("datastore", facts.get("alias") or name, path, line,
                                         {k: v for k, v in detail.items() if v}))  # fmt: skip
    return out


def _chart(found: Findings, files: SourceFiles, manifest: str, roots: list[str],
           builds: dict[str, tuple[str, str]]) -> None:  # fmt: skip
    folder = manifest.rpartition("/")[0]
    top = {i.path[0]: i.value or "" for i in yaml_items(files.lines(manifest)) if len(i.path) == 1}
    name = top.get("name") or (folder.rsplit("/", 1)[-1] if folder else files.root.name)
    dependencies = _dependencies(found, files, name, manifest)
    legacy = f"{folder}/requirements.yaml" if folder else "requirements.yaml"
    if legacy in files.files:
        dependencies += _dependencies(found, files, name, legacy)
    values = _values_files(files, folder)
    keys: list[str] = []
    for path, environment in values:
        found_keys = _read_values(found, files, name, path, builds)
        keys = keys or found_keys
        if environment:
            found.literals.append(Literal("deploy-environment", environment, path, 1))
    templates = [p for p in files.files if (_under(folder, p) or "").startswith("templates/")]
    parent = next((r for r in roots if r != folder and (folder.startswith(r + "/") or not r)
                   and "/charts/" in f"/{_under(r, folder)}/"), None)  # fmt: skip
    detail: dict[str, Any] = {
        "version": top.get("version", ""),
        "app_version": top.get("appVersion", ""),
        "type": top.get("type", ""),
        "dependencies": [d.get("alias") or d["name"] for d in dependencies],
        "values_files": [path for path, _ in values],
        "environments": [environment for _, environment in values if environment],
        "values_keys": keys[:LIMIT],
        "templates": len(templates),
        "subchart_of": (parent or ".") if parent is not None else "",
    }
    kept = {k: v for k, v in detail.items() if v not in ("", [], 0)}
    found.units.append(Unit("helm-chart", name, folder or ".", manifest, ["helm"], kept))


# -- helmfile ----------------------------------------------------------------------------


def _helmfile(found: Findings, files: SourceFiles, path: str) -> None:
    lines = files.lines(path)
    items = yaml_items(lines)
    known = set(files.files)
    releases = split(items, lines, "releases")
    for release in releases:
        name, chart = (
            tail(release, "releases", ITEM, "name"),
            tail(release, "releases", ITEM, "chart"),
        )
        if not (name and name.value):
            continue
        namespace = tail(release, "releases", ITEM, "namespace")
        version = tail(release, "releases", ITEM, "version")
        written = chart.value or "" if chart else ""
        local = (
            deploy_targets(known, join_path(folder_of(path), written)) if written[:1] == "." else []
        )
        detail = {
            "chart": written,
            "local_chart": next((p for p in local if p.endswith("Chart.yaml")), ""),
            "namespace": namespace.value if namespace else "",
            "version": version.value if version else "",
            "values": [
                i.value for i in release if i.path == ("releases", ITEM, "values", ITEM) and i.value
            ],
        }
        found.runtime.append(Runtime("helm-release", name.value, path, name.line,
                                     {k: v for k, v in detail.items() if v}))  # fmt: skip
        if written:
            found.dependencies.append(
                Dependency(name.value, written, "helm-chart", path, name.line)
            )
        store = STORES.get(written.rsplit("/", 1)[-1].lower()) if written[:1] != "." else None
        if store:  # `bitnami/rabbitmq`: the release is that store
            found.runtime.append(Runtime("datastore", name.value, path, name.line,
                                         {"engine": store[0], "role": store[1], "chart": written}))  # fmt: skip
        if namespace and namespace.value and not templated(namespace.value):
            found.literals.append(Literal("k8s-namespace", namespace.value, path, namespace.line))
    for item in items:
        if len(item.path) == 2 and item.path[0] == "environments":
            found.literals.append(Literal("deploy-environment", item.path[1], path, item.line))
    if releases:
        found.entry_points.append(
            EntryPoint("task-pipeline", "helmfile", path, 1,
                       "A person or a deploy job runs `helmfile apply`: every release is rendered and installed.",
                       count=len(releases), trigger_kind="person")
        )  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    roots = chart_roots(files)
    builds = image_builds(files)
    for manifest in files.files:
        if manifest.rsplit("/", 1)[-1] == "Chart.yaml":
            _chart(found, files, manifest, roots, builds)
        elif is_helmfile(manifest):
            _helmfile(found, files, manifest)
    return found


# -- references --------------------------------------------------------------------------


def _roots(index: RefIndex) -> list[str]:
    if "helm-roots" not in index.cache:
        index.cache["helm-roots"] = chart_roots(index.files)
    return index.cache["helm-roots"]


def _defined(index: RefIndex) -> dict[str, dict[str, str]]:
    """Chart folder to ``{named template: file that defines it}``."""
    if "helm-defines" not in index.cache:
        roots = _roots(index)
        table: dict[str, dict[str, str]] = {}
        for path in index.files.files:
            chart = chart_of(roots, path)
            if chart is None or not (_under(chart, path) or "").startswith("templates/"):
                continue
            for line in index.files.lines(path):
                for name in _DEFINE.findall(line):
                    table.setdefault(chart, {}).setdefault(name, path)
        index.cache["helm-defines"] = table
    return index.cache["helm-defines"]


@resolver("helm-define")
def resolve_define(index: RefIndex, origin: str, target: str) -> str | None:
    """``include "name"``: the file of this chart that defines it, else the only one anywhere."""
    chart = chart_of(_roots(index), origin)
    if chart is None:
        return None
    table = _defined(index)
    own = table.get(chart, {}).get(target)
    if own:
        return own
    others = {names[target] for names in table.values() if target in names}
    return others.pop() if len(others) == 1 else None


@resolver("helm-values")
def resolve_values(index: RefIndex, origin: str, target: str) -> str | None:
    """A template that reads ``.Values``: the default values file of its chart."""
    chart = chart_of(_roots(index), origin)
    if chart is None:
        return None
    for name in ("values.yaml", "values.yml"):
        path = f"{chart}/{name}" if chart else name
        if index.exists(path):
            return path
    return None


@resolver("helm-file")
def resolve_file(index: RefIndex, origin: str, target: str) -> str | None:
    """``.Files.Get "x"``: a path from the chart's root."""
    chart = chart_of(_roots(index), origin)
    path = index.join(chart or "", target)
    return path if chart is not None and index.exists(path) else None


@resolver("helm-local-chart")
def resolve_local_chart(index: RefIndex, origin: str, target: str) -> str | None:
    """``repository: file://../common``: that folder's ``Chart.yaml``."""
    path = index.join(origin.rpartition("/")[0], f"{target}/Chart.yaml")
    return path if index.exists(path) else None


@resolver("helmfile-path")
def resolve_helmfile_path(index: RefIndex, origin: str, target: str) -> list[str] | None:
    """A path in a helmfile: a values file, a nested helmfile, or a chart folder (its ``Chart.yaml``)."""
    if not is_helmfile(origin):
        return None
    path = index.join(origin.rpartition("/")[0], target)
    if index.exists(path):
        return [path]
    if path in index.files.folders:
        return [p for p in deploy_targets(index.all, path) if p.endswith("Chart.yaml")] or None
    return None
