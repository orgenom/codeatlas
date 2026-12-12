"""Kubernetes: what the manifests in a source say runs, and how the parts name each other.

A manifest is any YAML document with ``apiVersion`` and ``kind`` at its top
level, so files are found by content and a file may hold several. Workloads,
Services, routes and config objects become ``runtime`` rows, the names that tie
them together become dependency rows and literals.

The reader is ``yaml_items`` from ``shared/contract_files.py``: block-style YAML by
indentation. It leaves flow style (``ports: [{containerPort: 80}]``) as text,
does not follow anchors and merge keys, and skips text blocks. Go template
lines (``{{- if ... }}``) are not keys, so a Helm template reads as the YAML
around them: whatever a ``range``, ``toYaml`` or ``include`` would render is
missing. ``kind: List`` wrappers and JSON manifests are not read.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from ....paths import glob_to_regex, is_glob
from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, Runtime, SourceFiles
from .. import resolver
from ..shared.compose_files import store_of
from ..shared.contract_files import ITEM, Item, folder_of
from ..shared.k8s_manifests import (
    LIMIT,
    Manifest,
    built_from,
    deploy_targets,
    image_builds,
    manifests,
    split,
    tail,
    templated,
)

#: Kinds whose pod template is what runs. `Rollout` is Argo Rollouts' Deployment.
WORKLOADS = (
    "Deployment", "StatefulSet", "DaemonSet", "Job", "CronJob", "Pod", "ReplicaSet",
    "ReplicationController", "Rollout",
)  # fmt: skip
ROUTES = ("Ingress", "HTTPRoute", "GRPCRoute")
#: Kinds with a row of their own under ``k8s-resource``. Everything else is counted by kind.
RESOURCES = (
    "PersistentVolumeClaim", "HorizontalPodAutoscaler", "NetworkPolicy", "ServiceAccount",
    "Role", "ClusterRole", "RoleBinding", "ClusterRoleBinding",
)  # fmt: skip
_BUILT_IN = ("apps", "batch", "autoscaling", "policy", "extensions")

_INCLUDE = re.compile(r"""(?:include|template)\s+["']([^"']+)["']""")
_FLOW_PAIR = re.compile(r"""["']?([\w./-]+)["']?\s*:\s*["']?([^,"'}]+)""")
_ENV_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_ENV_LIKE = re.compile(r"^[A-Z][A-Z0-9_]*$")
_PORT = re.compile(r"^\d+$")

#: The last two keys of a path that names another object, to what that object is.
_NAMED: dict[tuple[str, ...], str] = {
    ("configMapRef", "name"): "configmap", ("configMapKeyRef", "name"): "configmap",
    ("configMap", "name"): "configmap",
    ("secretRef", "name"): "secret", ("secretKeyRef", "name"): "secret",
    ("secret", "secretName"): "secret",
    ("persistentVolumeClaim", "claimName"): "claim",
}  # fmt: skip
#: What a workload's reference is called as a dependency, and as a literal (None: no literal).
_REFERENCE = {
    "configmap": ("config", "k8s-configmap"),
    "secret": ("secret", "secret"),
    "claim": ("volume-claim", None),
}


# -- images ------------------------------------------------------------------------------


# -- labels ------------------------------------------------------------------------------


def _helpers(doc: Manifest, line: int) -> dict[str, str]:
    """Helm helpers that render a block of labels, as labels of their own.

    ``{{- include "web.selectorLabels" . }}`` under a Service's selector and under a
    Deployment's labels renders the same pairs, so the helper name stands in for them.
    """
    out: dict[str, str] = {}
    text = doc.lines[line - 1].partition(":")[2]
    for raw in [text, *doc.lines[line:]]:
        stripped = raw.strip()
        if stripped and not stripped.startswith("{{"):
            if raw is not text:
                break
            continue
        for name in _INCLUDE.findall(stripped):
            out[f"include:{name}"] = "*"
    return out


def labels(doc: Manifest, *suffix: str) -> dict[str, str]:
    """The label pairs under the mapping whose path ends with ``suffix``."""
    out: dict[str, str] = {}
    size = len(suffix)
    for item in doc.items:
        if item.path[-size:] == suffix:
            if item.value and item.value.startswith("{"):  # flow style: `{app: web}`
                out.update((k, v.strip()) for k, v in _FLOW_PAIR.findall(item.value))
            elif doc.templated:
                out.update(_helpers(doc, item.line))
        elif item.value and item.path[-size - 1 : -1] == suffix:
            out[item.path[-1]] = item.value
    return out


# -- the scan ----------------------------------------------------------------------------


@dataclass
class _Scan:
    found: Findings
    files: SourceFiles
    builds: dict[str, tuple[str, str]]
    #: ``(object, pod labels, row)`` and ``(object, selector, row)``.
    workloads: list[tuple[Manifest, dict[str, str], Runtime]] = field(default_factory=list)
    services: list[tuple[Manifest, dict[str, str], Runtime]] = field(default_factory=list)
    #: ConfigMaps and Secrets a workload loads whole with ``envFrom``: their keys are variables.
    env_from: set[tuple[str, str]] = field(default_factory=set)
    #: ``(configmap or secret, name)`` to the workloads that name it.
    used_by: dict[tuple[str, str], list[str]] = field(default_factory=dict)

    def literal(self, kind: str, value: str, doc: Manifest, line: int, **detail: str) -> None:
        if value and not templated(value):
            facts = {k: v for k, v in detail.items() if v}
            self.found.literals.append(Literal(kind, value, doc.path, line, detail=facts))

    def depends(self, doc: Manifest, on: str, kind: str, line: int) -> None:
        """``detail`` is the kind of the object that names: a Service and a Deployment share names."""
        if templated(on) and kind != "selects":  # a name a template decides points nowhere
            return
        self.found.dependencies.append(Dependency(doc.name, on, kind, doc.path, line, doc.kind))

    def row(self, kind: str, doc: Manifest, detail: dict[str, Any]) -> Runtime:
        facts: dict[str, Any] = {
            "kind": doc.kind,
            "namespace": doc.namespace,
            **detail,
        }
        if doc.templated:
            facts["templated"] = True
        kept = {k: v for k, v in facts.items() if v not in ("", [], {}, None, False)}
        row = Runtime(kind, doc.name or doc.kind, doc.path, doc.line, kept)
        self.found.runtime.append(row)
        return row


def _values(items: list[Item]) -> list[str]:
    return list(dict.fromkeys(i.value for i in items if i.value))


def _named_objects(scan: _Scan, doc: Manifest) -> dict[str, list[str]]:
    """ConfigMaps, Secrets and claims a pod template names, each said once."""
    out: dict[str, list[str]] = {"configmap": [], "secret": [], "claim": []}
    for item in doc.items:
        what = _NAMED.get(item.path[-2:])
        if item.path[-3:] == ("imagePullSecrets", ITEM, "name"):
            what = "secret"
        elif item.path[-4:] == ("volumeClaimTemplates", ITEM, "metadata", "name"):
            what = "claim"
        if not what or not item.value:
            continue
        if "envFrom" in item.path:
            scan.env_from.add((what, item.value))
        if item.value in out[what]:
            continue
        out[what].append(item.value)
        dependency, literal = _REFERENCE[what]
        scan.depends(doc, item.value, dependency, item.line)
        if literal:
            scan.literal(literal, item.value, doc, item.line)
        scan.used_by.setdefault((what, item.value), []).append(doc.name)
    return out


def _images(scan: _Scan, doc: Manifest, detail: dict[str, Any]) -> None:
    """Images of the containers that stay up: what is built here, and what is a known store."""
    built: dict[str, dict[str, str]] = {}
    for item in doc.ending("containers", ITEM, "image"):
        image = item.value or ""
        scan.literal("image", image, doc, item.line)
        hit = None if templated(image) else built_from(scan.builds, image)
        store = None if templated(image) else store_of(image)
        if hit:
            built[image] = {"dockerfile": hit[0], "proof": hit[1]}
            scan.depends(doc, hit[0], "builds", item.line)
        elif store:
            facts = {"engine": store[0], "role": store[1], "image": image, "workload": doc.kind}
            scan.found.runtime.append(Runtime("datastore", doc.name, doc.path, doc.line, facts))
    detail["built_from"] = built


def _workload(scan: _Scan, doc: Manifest) -> None:
    named = _named_objects(scan, doc)
    ports = _values(doc.ending("ports", ITEM, "containerPort"))
    detail: dict[str, Any] = {
        "images": _values(doc.ending("containers", ITEM, "image")),
        "init_images": _values(doc.ending("initContainers", ITEM, "image")),
        "ports": ports,
        "replicas": doc.value("spec", "replicas"),
        "config_maps": named["configmap"],
        "secrets": named["secret"],
        "claims": named["claim"],
    }
    # No container at all: a patch for an object written elsewhere, not a second workload.
    detail["partial"] = not detail["images"] and not detail["init_images"]
    _images(scan, doc, detail)
    for item in doc.ending("initContainers", ITEM, "image"):
        scan.literal("image", item.value or "", doc, item.line)
    for item in doc.ending("ports", ITEM, "containerPort"):
        if _PORT.match(item.value or ""):
            scan.literal("port", item.value or "", doc, item.line)
    for item in doc.ending("env", ITEM, "name"):
        if _ENV_NAME.match(item.value or "") and "volumes" not in item.path:
            scan.literal("env", item.value or "", doc, item.line)
    account = tail(doc.items, "serviceAccountName")
    if account and account.value:
        detail["service_account"] = account.value
        if not templated(account.value):
            scan.depends(doc, account.value, "service-account", account.line)
    if doc.kind in ("Job", "CronJob"):
        scan.literal("job", doc.name, doc, doc.line)
    schedule = tail(doc.items, "spec", "schedule") if doc.kind == "CronJob" else None
    if schedule and schedule.value:
        detail["schedule"] = schedule.value
        scan.found.entry_points.append(
            EntryPoint("schedule", doc.name, doc.path, schedule.line,
                       f"The cluster starts this job on the cron schedule `{schedule.value}`.",
                       trigger_kind="timer")
        )  # fmt: skip
    pod = labels(doc, "metadata", "labels") if doc.kind == "Pod" else {}
    pod.update(labels(doc, "template", "metadata", "labels"))
    pod.update(labels(doc, "spec", "selector", "matchLabels"))
    detail["labels"] = pod
    scan.workloads.append(
        (doc, pod, scan.row("workload", doc, {"platform": "kubernetes", **detail}))
    )


def _service(scan: _Scan, doc: Manifest) -> None:
    selector = labels(doc, "spec", "selector")
    ports = [i for i in doc.items if i.path == ("spec", "ports", ITEM, "port") and i.value]
    detail = {
        "type": doc.value("spec", "type"),
        "ports": _values(ports),
        "selector": selector,
        "external_name": doc.value("spec", "externalName"),
    }
    # The name is the DNS name other pods call, as a compose service name is.
    scan.literal("k8s-service-host", doc.name, doc, doc.line)
    for item in ports:
        if _PORT.match(item.value or ""):
            scan.literal("port", item.value or "", doc, item.line)
    scan.services.append(
        (
            doc,
            selector,
            scan.row("endpoint", doc, {"platform": "kubernetes", "role": "service", **detail}),
        )
    )


@dataclass
class _Route:
    host: str
    path: str
    service: str
    line: int
    port: str = ""


def _ingress_routes(doc: Manifest) -> list[_Route]:
    out: list[_Route] = []
    for rule in split(doc.items, doc.lines, "rules"):
        host = next((i.value for i in rule if len(i.path) == 4 and i.path[-1] == "host"), None)
        for entry in split(rule, doc.lines, "paths"):
            service = tail(entry, "service", "name") or tail(entry, "backend", "serviceName")
            written = tail(entry, "paths", ITEM, "path")
            port = tail(entry, "port", "number") or tail(entry, "port", "name")
            port = port or tail(entry, "backend", "servicePort")
            if service and service.value:
                out.append(_Route(host or "", written.value or "/" if written else "/",
                                  service.value, (written or service).line,
                                  port.value or "" if port else ""))  # fmt: skip
    fallback = [i for i in doc.items if i.path[1:2] in (("defaultBackend",), ("backend",))]
    service = tail(fallback, "service", "name") or tail(fallback, "serviceName")
    if service and service.value:
        out.append(_Route("", "/", service.value, service.line))
    return out


def _gateway_routes(doc: Manifest) -> list[_Route]:
    """Gateway API: every hostname of the route with every path match and backend of a rule."""
    hosts = _values([i for i in doc.items if i.path == ("spec", "hostnames", ITEM)]) or [""]
    out: list[_Route] = []
    for rule in split(doc.items, doc.lines, "rules"):
        paths = [i for i in rule if i.value and i.path[-2:] == ("path", "value")]
        methods = [i for i in rule if i.value and i.path[-2:] in (("method", "service"),)]
        backends = [i for i in rule if i.value and i.path[-3:] == ("backendRefs", ITEM, "name")]
        for backend in backends:
            for host in hosts:
                for match in paths or methods or [None]:
                    out.append(_Route(host, match.value or "/" if match else "/",
                                      backend.value or "", (match or backend).line))  # fmt: skip
    return out


def _routes(scan: _Scan, doc: Manifest) -> None:
    routes = _ingress_routes(doc) if doc.kind == "Ingress" else _gateway_routes(doc)
    seen: set[tuple[str, str]] = set()
    for route in routes:
        if ("route", route.host + route.path) not in seen:
            seen.add(("route", route.host + route.path))
            scan.literal(
                "route", route.path, doc, route.line, host=route.host, service=route.service
            )
        if ("host", route.host) not in seen and doc.kind == "Ingress":
            seen.add(("host", route.host))
            scan.literal("k8s-host", route.host, doc, route.line)
        if ("service", route.service) not in seen and not templated(route.service):
            seen.add(("service", route.service))
            scan.depends(doc, route.service, "routes-to", route.line)
    for item in [i for i in doc.items if i.path == ("spec", "hostnames", ITEM)]:
        scan.literal("k8s-host", item.value or "", doc, item.line)
    secrets = _values(doc.ending("tls", ITEM, "secretName"))
    for item in doc.ending("tls", ITEM, "secretName"):
        scan.literal("secret", item.value or "", doc, item.line)
    detail = {
        "hosts": list(dict.fromkeys(r.host for r in routes if r.host)),
        "routes": [
            {k: v for k, v in (("host", r.host), ("path", r.path), ("service", r.service),
                               ("port", r.port)) if v}
            for r in routes[:LIMIT]
        ],
        "route_count": len(routes),
        "class": doc.value("spec", "ingressClassName")
        or doc.value("metadata", "annotations", "kubernetes.io/ingress.class"),
        "gateways": _values(doc.ending("parentRefs", ITEM, "name")),
        "tls_secrets": secrets,
    }  # fmt: skip
    scan.row("endpoint", doc, {"platform": "kubernetes", "role": "ingress", **detail})
    scan.found.entry_points.append(
        EntryPoint("http-routes", doc.name or doc.kind, doc.path, doc.line,
                   "A request from outside the cluster arrives at one of these hosts and paths.",
                   count=max(1, len(routes)), trigger_kind="request")
    )  # fmt: skip


def _config(scan: _Scan, doc: Manifest) -> None:
    """A ConfigMap or Secret: its name and the names of its keys. Values are never reported."""
    what = "secret" if doc.kind == "Secret" else "configmap"
    keys = [
        i
        for i in doc.items
        if len(i.path) == 2 and i.path[0] in ("data", "stringData", "binaryData")
    ]
    scan.literal("secret" if what == "secret" else "k8s-configmap", doc.name, doc, doc.line)
    loaded = (what, doc.name) in scan.env_from
    for item in keys:
        if what == "configmap":
            scan.literal("config-key", item.path[1], doc, item.line)
        if loaded and _ENV_LIKE.match(item.path[1]):  # `envFrom` turns each key into a variable
            scan.literal("env", item.path[1], doc, item.line)
    detail = {
        "keys": [i.path[1] for i in keys[:LIMIT]],
        "key_count": len(keys),
        "type": doc.value("type"),
        "env_from": loaded,
        "used_by": scan.used_by.get((what, doc.name), []),
    }
    scan.row("k8s-config", doc, detail)


def _subjects(doc: Manifest) -> list[str]:
    out: list[str] = []
    for subject in split(doc.items, doc.lines, "subjects"):
        kind, name = (
            tail(subject, "subjects", ITEM, "kind"),
            tail(subject, "subjects", ITEM, "name"),
        )
        if name and name.value:
            out.append(f"{kind.value if kind else 'Subject'}/{name.value}")
    return out


def _resource(scan: _Scan, doc: Manifest) -> None:
    """The smaller kinds, each with the two or three facts that matter when mapping."""
    detail: dict[str, Any] = {}
    if doc.kind == "PersistentVolumeClaim":
        size = tail(doc.items, "requests", "storage")
        detail = {
            "storage": size.value if size else "",
            "class": doc.value("spec", "storageClassName"),
        }
    elif doc.kind == "HorizontalPodAutoscaler":
        target = tail(doc.items, "scaleTargetRef", "name")
        kind = tail(doc.items, "scaleTargetRef", "kind")
        detail = {"min": doc.value("spec", "minReplicas"), "max": doc.value("spec", "maxReplicas")}
        if target and target.value:
            detail["target"] = f"{kind.value if kind else 'Deployment'}/{target.value}"
            scan.depends(doc, target.value, "scales", target.line)
    elif doc.kind == "NetworkPolicy":
        detail = {
            "pods": labels(doc, "spec", "podSelector", "matchLabels"),
            "types": _values([i for i in doc.items if i.path == ("spec", "policyTypes", ITEM)]),
            "ingress_rules": len(split(doc.items, doc.lines, "ingress")),
            "egress_rules": len(split(doc.items, doc.lines, "egress")),
        }
    elif doc.kind == "ServiceAccount":
        # The annotation that lends the pods a cloud identity (IRSA, GKE Workload Identity).
        cloud = next((i for i in doc.items if i.value and i.path[:2] == ("metadata", "annotations")
                      and i.path[-1].endswith(("/role-arn", "/gcp-service-account", "/client-id"))), None)  # fmt: skip
        detail = {"cloud_identity": cloud.value if cloud else ""}
    elif doc.kind in ("Role", "ClusterRole"):
        detail = {"rules": len(split(doc.items, doc.lines, "rules"))}
    else:  # RoleBinding, ClusterRoleBinding
        role = tail(doc.items, "roleRef", "name")
        detail = {"role": role.value if role else "", "subjects": _subjects(doc)}
        if role and role.value:
            scan.depends(doc, role.value, "binds", role.line)
    scan.row("k8s-resource", doc, detail)


def _definition(scan: _Scan, doc: Manifest) -> str:
    """A CustomResourceDefinition, named by the kind it defines. Returns that kind."""
    kind = tail(doc.items, "spec", "names", "kind")
    versions = _values([i for i in doc.items if i.path == ("spec", "versions", ITEM, "name")])
    row = scan.row("k8s-crd", doc, {
        "group": doc.value("spec", "group"), "scope": doc.value("spec", "scope"),
        "versions": versions or _values(doc.ending("spec", "version")), "object": doc.name,
    })  # fmt: skip
    row.name = kind.value if kind and kind.value else doc.name
    return row.name


# -- joining -----------------------------------------------------------------------------


def _nearest(path: str, hits: list[tuple[Manifest, Runtime]]) -> list[tuple[Manifest, Runtime]]:
    """Same file before same folder before anywhere: `envs/dev` and `envs/prod` repeat names."""
    for near in (lambda p: p == path, lambda p: folder_of(p) == folder_of(path)):
        close = [hit for hit in hits if near(hit[0].path)]
        if close:
            return close
    return hits


def _select(scan: _Scan) -> None:
    """Services to the workloads their selector picks: every selector pair is a pod label."""
    for service, selector, row in scan.services:
        if not selector:
            continue
        hits = [
            (workload, target)
            for workload, pod, target in scan.workloads
            if all(pod.get(key) == value for key, value in selector.items())
            and not (
                service.namespace and workload.namespace and service.namespace != workload.namespace
            )
        ]
        for workload, target in _nearest(service.path, hits):
            row.detail.setdefault("selects", []).append(workload.name)
            target.detail.setdefault("services", []).append(service.name)
            scan.depends(service, workload.name, "selects", service.line)


def _namespaces(scan: _Scan, docs: list[Manifest]) -> None:
    seen: dict[str, tuple[Manifest, int, bool]] = {}
    for doc in docs:
        name = doc.name if doc.kind == "Namespace" else doc.namespace
        if not name or templated(name):
            continue
        first, count, declared = seen.get(name, (doc, 0, False))
        if doc.kind == "Namespace":
            seen[name] = (doc, count, True)
        else:
            seen[name] = (first, count + 1, declared)
    for name, (doc, count, declared) in seen.items():
        scan.found.literals.append(Literal("k8s-namespace", name, doc.path, doc.line))
        scan.found.runtime.append(
            Runtime(
                "k8s-namespace", name, doc.path, doc.line, {"declared": declared, "objects": count}
            )
        )


def _built_in(doc: Manifest) -> bool:
    group = doc.group
    return not group or group in _BUILT_IN or group.endswith(".k8s.io")


def _by_kind(scan: _Scan, docs: list[Manifest], defined: dict[str, str]) -> None:
    """Everything without a row of its own, counted by kind: custom resources above all."""
    groups: dict[tuple[str, str], list[Manifest]] = {}
    for doc in docs:
        groups.setdefault((doc.api, doc.kind), []).append(doc)
    for (api, kind), members in groups.items():
        first = members[0]
        detail: dict[str, Any] = {
            "api": api, "count": len(members), "custom": not _built_in(first),
            "names": _values([Item((), m.name, 0) for m in members])[:8],
            "files": list(dict.fromkeys(m.path for m in members))[:8],
        }  # fmt: skip
        if kind in defined:
            detail["defined_in"] = defined[kind]
        scan.found.runtime.append(Runtime("k8s-objects", kind, first.path, first.line, detail))


def _handler(doc: Manifest) -> Callable[[_Scan, Manifest], None] | None:
    if doc.kind in WORKLOADS:
        return _workload
    if doc.kind == "Service" and doc.api == "v1":  # not Knative's `Service`, which is a workload
        return _service
    if doc.kind in ROUTES:
        return _routes
    if doc.kind in ("ConfigMap", "Secret") and doc.api == "v1":
        return _config
    if doc.kind in RESOURCES:
        return _resource
    return None


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    docs = manifests(files)
    if not docs:
        return found
    scan = _Scan(found, files, image_builds(files))
    rest: list[Manifest] = []
    defined: dict[str, str] = {}
    # Workloads first: a ConfigMap's keys are variables only if some workload loads it whole.
    for doc in sorted(docs, key=lambda d: d.kind not in WORKLOADS):
        handler = _handler(doc)
        if handler:
            handler(scan, doc)
        elif doc.kind == "CustomResourceDefinition":
            defined[_definition(scan, doc)] = doc.path
        elif doc.kind != "Namespace":
            rest.append(doc)
    _select(scan)
    _namespaces(scan, docs)
    _by_kind(scan, rest, defined)
    return found


# -- for the packs that point at folders of manifests ---------------------------------------


@resolver("k8s-path")
def resolve_path(index: RefIndex, origin: str, target: str) -> list[str] | None:
    """A path a dev tool's file names, seen from that file's folder (`skaffold`, `tilt`).

    A file is itself, a glob is what it matches, and a folder is what a tool pointed at it
    reads: its kustomization, its chart, its Dockerfile, else the YAML files in it.
    """
    path = index.join(origin.rpartition("/")[0], target)
    if index.exists(path):
        return [path]
    if is_glob(path):
        pattern = glob_to_regex(path)
        return sorted(p for p in index.all if pattern.fullmatch(p))[:LIMIT] or None
    if path and path not in index.files.folders:
        return None
    targets = deploy_targets(index.all, path)
    dockerfile = f"{path}/Dockerfile" if path else "Dockerfile"
    if index.exists(dockerfile) and not any(
        t.endswith(("ustomization.yaml", "Chart.yaml")) for t in targets
    ):
        return [dockerfile]
    return targets or None
