"""Argo CD: what each Application deploys, from where, to where.

An Application points a cluster at a path of a Git repository (plain manifests,
a kustomization or a chart) or at a chart of a Helm repository, and keeps the
two in step. The objects are read from the ``kubernetes`` pack's manifests.

Whether ``repoURL`` is this repository is not in any file. A source path that
exists here is reported as a reference by name, not as a fact. Generators of
an ApplicationSet (``{{path}}``, ``{{name}}``) are left as written.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, Runtime, SourceFiles
from .. import resolver
from ..shared.compose_files import STORES
from ..shared.contract_files import ITEM, Item, join_path
from ..shared.k8s_manifests import Manifest, deploy_targets, manifests, split, tail, templated

KINDS = ("Application", "ApplicationSet")


@dataclass
class Source:
    repo: str = ""
    path: str = ""
    chart: str = ""
    revision: str = ""
    line: int = 0
    value_files: list[str] = field(default_factory=list)

    def facts(self) -> dict[str, Any]:
        pairs = (("repo", self.repo), ("path", self.path), ("chart", self.chart),
                 ("revision", self.revision), ("value_files", self.value_files))  # fmt: skip
        return {k: v for k, v in pairs if v}


def applications(files: SourceFiles) -> list[Manifest]:
    return [d for d in manifests(files) if d.group == "argoproj.io" and d.kind in KINDS]


def _source(items: list[Item], key: str) -> Source | None:
    def text(name: str) -> str:
        found = next((i for i in items if i.value and i.path[-1] == name
                      and i.path[-2] in (key, ITEM)), None)  # fmt: skip
        return found.value or "" if found else ""

    if not items:
        return None
    files = [i.value for i in items if i.value and i.path[-2:] == ("valueFiles", ITEM)]
    return Source(text("repoURL"), text("path"), text("chart"), text("targetRevision"),
                  items[0].line, files)  # fmt: skip


def sources(doc: Manifest) -> list[Source]:
    """``spec.source`` and each entry of ``spec.sources``, also inside an ApplicationSet's template."""
    single = [i for i in doc.items if "source" in i.path and "sources" not in i.path]
    many = [i for i in doc.items if "sources" in i.path]
    found = [
        _source(single, "source"),
        *(_source(g, "sources") for g in split(many, doc.lines, "sources")),
    ]
    return [s for s in found if s and (s.repo or s.path or s.chart)]


def local_targets(files: SourceFiles, source: Source) -> dict[str, list[str]]:
    """What a source names, as written, to the files of this source it would mean."""
    known = set(files.files) | set(files.all_files)
    out: dict[str, list[str]] = {}
    if not source.path or templated(source.path) or source.chart:
        return out
    folder = join_path(".", source.path)
    if folder in files.folders or not folder:
        out[source.path] = deploy_targets(known, folder)
        for written in source.value_files:
            target = join_path(folder, written)
            if target in known:
                out[written] = [target]
    return {written: targets for written, targets in out.items() if targets}


def _application(found: Findings, files: SourceFiles, doc: Manifest) -> None:
    listed = sources(doc)
    namespace = tail(doc.items, "destination", "namespace")
    cluster = tail(doc.items, "destination", "name") or tail(doc.items, "destination", "server")
    automated = any("automated" in i.path for i in doc.items)
    local: list[str] = []
    for source in listed:
        where = source.repo + (f"//{source.path}" if source.path else "") or source.chart
        found.dependencies.append(Dependency(doc.name, where, "argocd-source", doc.path, source.line,
                                             source.chart or source.revision or None))  # fmt: skip
        if source.repo and not templated(source.repo):
            found.literals.append(Literal("gitops-repo", source.repo, doc.path, source.line))
        for targets in local_targets(files, source).values():
            local += [t for t in targets if t not in local]
        store = STORES.get(source.chart.lower()) if source.chart else None
        if store:  # a chart named after a store: the application is that store
            found.runtime.append(Runtime("datastore", doc.name, doc.path, doc.line,
                                         {"engine": store[0], "role": store[1], "chart": source.chart}))  # fmt: skip
    if namespace and namespace.value and not templated(namespace.value):
        found.literals.append(Literal("k8s-namespace", namespace.value, doc.path, namespace.line))
    detail: dict[str, Any] = {
        "kind": doc.kind,
        "project": doc.value("spec", "project") or doc.value("spec", "template", "spec", "project"),
        "sources": [s.facts() for s in listed],
        "cluster": cluster.value if cluster else "",
        "namespace": namespace.value if namespace else "",
        "automated": automated,
        "local": local[:8],
    }
    found.runtime.append(Runtime("argocd-application", doc.name or doc.kind, doc.path, doc.line,
                                 {k: v for k, v in detail.items() if v not in ("", [], False)}))  # fmt: skip
    trigger = (
        "Argo CD applies the source whenever its tracked revision changes."
        if automated
        else "A person or a pipeline syncs the application in Argo CD."
    )
    found.entry_points.append(
        EntryPoint("gitops-sync", doc.name or doc.kind, doc.path, doc.line, trigger,
                   trigger_kind="pipeline" if automated else "person")
    )  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for doc in applications(files):
        _application(found, files, doc)
    return found


@resolver("argocd-path")
def resolve_path(index: RefIndex, origin: str, target: str) -> list[str] | None:
    """A source ``path`` or value file of an Application, when it exists in this source."""
    tables = index.cache.get("argocd-paths")
    if tables is None:
        tables = index.cache["argocd-paths"] = {}
        for doc in applications(index.files):
            table = tables.setdefault(doc.path, {})
            for source in sources(doc):
                for written, targets in local_targets(index.files, source).items():
                    table.setdefault(written, []).extend(targets)
    return tables.get(origin, {}).get(target) or None
