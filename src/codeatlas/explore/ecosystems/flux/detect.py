"""Flux: what is reconciled into the cluster, from which source, in which order.

A Flux ``Kustomization`` applies a path of a source (plain manifests or a
kustomize overlay). A ``HelmRelease`` installs a chart. Sources (GitRepository,
OCIRepository, HelmRepository, Bucket) say where both come from. The objects
are read from the ``kubernetes`` pack's manifests.

Whether a GitRepository is this repository is not in any file: a path that
exists here is a reference by name. ``postBuild`` substitutions and values
taken from ConfigMaps and Secrets (``valuesFrom``) are named, not followed.
"""

from __future__ import annotations

from typing import Any

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, Runtime, SourceFiles
from .. import resolver
from ..shared.compose_files import STORES
from ..shared.contract_files import ITEM, join_path
from ..shared.k8s_manifests import Manifest, deploy_targets, manifests, tail, templated

_GROUP = ".toolkit.fluxcd.io"
SOURCES = ("GitRepository", "OCIRepository", "HelmRepository", "Bucket", "HelmChart")


def objects(files: SourceFiles) -> list[Manifest]:
    return [d for d in manifests(files) if d.group.endswith(_GROUP)]


def written_path(doc: Manifest) -> str:
    """The folder a Kustomization applies, or the chart folder of a HelmRelease in a Git source."""
    if doc.kind == "Kustomization":
        return doc.value("spec", "path")
    chart = doc.value("spec", "chart", "spec", "chart")
    return chart if doc.kind == "HelmRelease" and chart.startswith(("./", "../", "/")) else ""


def local_targets(files: SourceFiles, doc: Manifest) -> list[str]:
    """The files of this source a Kustomization or HelmRelease would read, if its path is here."""
    written = written_path(doc)
    if not written or templated(written):
        return []
    folder = join_path(".", written)
    if folder and folder not in files.folders:
        return []
    targets = deploy_targets(set(files.files) | set(files.all_files), folder)
    if doc.kind == "HelmRelease":
        return [t for t in targets if t.endswith("Chart.yaml")]
    return targets


def _common(found: Findings, doc: Manifest, detail: dict[str, Any]) -> None:
    """What a Kustomization and a HelmRelease share: source, order, namespace, interval."""
    source = tail(doc.items, "sourceRef", "name")
    kind = tail(doc.items, "sourceRef", "kind")
    if source and source.value:
        detail["source"] = f"{kind.value if kind else 'Source'}/{source.value}"
        found.dependencies.append(
            Dependency(doc.name, source.value, "flux-source", doc.path, source.line, doc.kind)
        )
    order = [i for i in doc.items if i.value and i.path == ("spec", "dependsOn", ITEM, "name")]
    for item in order:
        found.dependencies.append(
            Dependency(doc.name, item.value or "", "depends_on", doc.path, item.line, doc.kind)
        )
    target = doc.value("spec", "targetNamespace")
    if target and not templated(target):
        line = next(i.line for i in doc.items if i.path == ("spec", "targetNamespace"))
        found.literals.append(Literal("k8s-namespace", target, doc.path, line))
    detail.update({
        "namespace": doc.namespace,
        "target_namespace": target,
        "depends_on": [i.value for i in order],
        "interval": doc.value("spec", "interval"),
    })  # fmt: skip


def _reconciled(found: Findings, files: SourceFiles, doc: Manifest) -> None:
    detail: dict[str, Any] = {"kind": doc.kind}
    if doc.kind == "Kustomization":
        detail["path"] = doc.value("spec", "path")
        row = "flux-kustomization"
    else:
        chart = doc.value("spec", "chart", "spec", "chart") or doc.value("spec", "chartRef", "name")
        detail["chart"] = chart
        detail["version"] = doc.value("spec", "chart", "spec", "version")
        detail["values_from"] = [
            i.value for i in doc.items if i.value and i.path == ("spec", "valuesFrom", ITEM, "name")
        ]
        store = STORES.get(chart.rsplit("/", 1)[-1].lower()) if chart else None
        if store:  # a chart named after a store: the release is that store
            found.runtime.append(Runtime("datastore", doc.name, doc.path, doc.line,
                                         {"engine": store[0], "role": store[1], "chart": chart}))  # fmt: skip
        row = "flux-helmrelease"
    _common(found, doc, detail)
    detail["local"] = local_targets(files, doc)[:8]
    found.runtime.append(Runtime(row, doc.name, doc.path, doc.line,
                                 {k: v for k, v in detail.items() if v not in ("", [])}))  # fmt: skip
    found.entry_points.append(
        EntryPoint("gitops-sync", doc.name, doc.path, doc.line,
                   "Flux reconciles this on its interval and when its source changes.",
                   trigger_kind="pipeline")
    )  # fmt: skip


def _source(found: Findings, doc: Manifest) -> None:
    url = doc.value("spec", "url") or doc.value("spec", "endpoint")
    ref = next((i.value for i in doc.items if i.value and i.path[:2] == ("spec", "ref")), "")
    if url and not templated(url):
        line = next(i.line for i in doc.items if i.path in (("spec", "url"), ("spec", "endpoint")))
        found.literals.append(Literal("gitops-repo", url, doc.path, line))
    detail = {"kind": doc.kind, "url": url, "ref": ref, "namespace": doc.namespace}
    found.runtime.append(Runtime("flux-source", doc.name, doc.path, doc.line,
                                 {k: v for k, v in detail.items() if v}))  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for doc in objects(files):
        if doc.kind in ("Kustomization", "HelmRelease"):
            _reconciled(found, files, doc)
        elif doc.kind in SOURCES:
            _source(found, doc)
    return found


@resolver("flux-path")
def resolve_path(index: RefIndex, origin: str, target: str) -> list[str] | None:
    """``spec.path`` of a Kustomization or a local ``chart`` of a HelmRelease, when it is here."""
    tables = index.cache.get("flux-paths")
    if tables is None:
        tables = index.cache["flux-paths"] = {}
        for doc in objects(index.files):
            targets = local_targets(index.files, doc)
            if targets:
                tables.setdefault(doc.path, {}).setdefault(written_path(doc), []).extend(targets)
    return tables.get(origin, {}).get(target) or None
