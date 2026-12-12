"""The deployment-shape packs: kubernetes, kustomize, helm, argocd, flux, skaffold and tilt."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems
from codeatlas.explore.survey import survey_source

NEW = {"kubernetes", "kustomize", "helm", "argocd", "flux", "skaffold", "tilt"}


def _repo(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _on(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def _entries(result: dict[str, Any]) -> set[tuple[str, str, str, str]]:
    return {(e["what"], e["name"], e["path"], e["trigger_kind"]) for e in result["entry_points"]}


def _literals(result: dict[str, Any], kind: str, path: str = "") -> set[str]:
    return {x["value"] for x in result["literals"] if x["kind"] == kind and path in x["path"]}


def _refs(result: dict[str, Any]) -> set[tuple[str, str]]:
    return {(r[0], r[1]) for r in result["references"]}


def _runtime(result: dict[str, Any], kind: str) -> dict[str, dict[str, Any]]:
    return {r["name"]: r["detail"] for r in result["runtime"] if r["kind"] == kind}


def _deps(result: dict[str, Any], kind: str) -> set[tuple[str, str]]:
    return {(d["unit"], d["on"]) for d in result["dependencies"] if d["kind"] == kind}


# YAML that is not a manifest: settings, a workflow, an OpenAPI document, a Helm-less values
# file, a Backstage catalog entry (it has `apiVersion` and `kind` and is never applied).
PLAIN = {
    "pyproject.toml": '[project]\nname = "plain"\n',
    "plain/main.py": "print('hi')\n",
    "config/settings.yml": "database:\n  host: db\n  path: ./data\nkind: sqlite\n",
    "config/values.yaml": "image:\n  repository: acme/plain\nservice:\n  port: 80\n",
    ".github/workflows/ci.yml": "name: ci\non: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pytest\n",
    "api.yaml": "openapi: 3.0.0\ninfo:\n  title: x\n  version: '1'\npaths: {}\n",
    "catalog-info.yaml": "apiVersion: backstage.io/v1alpha1\nkind: Component\nmetadata:\n  name: plain\nspec:\n  type: service\n",
}

SHOP = {
    "skaffold.yaml": """\
apiVersion: skaffold/v4beta6
kind: Config
build:
  artifacts:
    - image: ghcr.io/acme/shop-worker
      context: services/worker
manifests:
  rawYaml:
    - k8s/base/*.yaml
""",
    "k8s/base/api.yaml": """\
apiVersion: v1
kind: Namespace
metadata:
  name: shop
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
  namespace: shop
  labels:
    app: api
spec:
  replicas: 3
  selector:
    matchLabels:
      app: api
  template:
    metadata:
      labels:
        app: api
        tier: web
    spec:
      serviceAccountName: api-sa
      initContainers:
        - name: wait
          image: postgres:16
      containers:
        - name: api
          image: ghcr.io/acme/api:1.4.2
          ports:
            - containerPort: 8000
          env:
            - name: LOG_LEVEL
              value: info
            - name: DB_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: db-credentials
                  key: password
          envFrom:
            - configMapRef:
                name: api-config
          volumeMounts:
            - name: uploads
              mountPath: /data
      volumes:
        - name: uploads
          persistentVolumeClaim:
            claimName: uploads
---
apiVersion: v1
kind: Service
metadata:
  name: api
  namespace: shop
spec:
  type: ClusterIP
  selector:
    app: api
  ports:
    - port: 80
      targetPort: 8000
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: shop
  namespace: shop
spec:
  ingressClassName: nginx
  tls:
    - hosts: [shop.example.com]
      secretName: shop-tls
  rules:
    - host: shop.example.com
      http:
        paths:
          - path: /api
            pathType: Prefix
            backend:
              service:
                name: api
                port:
                  number: 80
          - backend:
              service:
                name: web
                port:
                  name: http
            path: /
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-config
  namespace: shop
data:
  DATABASE_URL: postgres://db:5432/shop
  feature-flags.json: |
    {"a": true}
    key: not-a-key
---
apiVersion: v1
kind: Secret
metadata:
  name: db-credentials
  namespace: shop
type: Opaque
stringData:
  password: hunter2-do-not-leak
""",
    "k8s/base/data.yaml": """\
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: db
  namespace: shop
spec:
  serviceName: db
  selector:
    matchLabels: {app: db}
  template:
    metadata:
      labels: {app: db}
    spec:
      containers:
        - name: postgres
          image: postgres:16
          ports:
            - containerPort: 5432
  volumeClaimTemplates:
    - metadata:
        name: pgdata
      spec:
        resources:
          requests:
            storage: 10Gi
---
apiVersion: v1
kind: Service
metadata:
  name: db
  namespace: shop
spec:
  selector: {app: db}
  ports:
    - port: 5432
---
apiVersion: batch/v1
kind: CronJob
metadata:
  name: nightly-report
  namespace: shop
spec:
  schedule: "0 3 * * *"
  jobTemplate:
    spec:
      template:
        spec:
          containers:
            - name: report
              image: ghcr.io/acme/shop-worker:2.0
              env:
                - name: REPORT_BUCKET
                  value: reports
          restartPolicy: OnFailure
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: uploads
  namespace: shop
spec:
  storageClassName: gp3
  resources:
    requests:
      storage: 5Gi
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: api
  namespace: shop
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: api
  minReplicas: 2
  maxReplicas: 10
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: api-sa
  namespace: shop
  annotations:
    eks.amazonaws.com/role-arn: arn:aws:iam::123:role/shop-api
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: api-reads-config
  namespace: shop
roleRef:
  kind: Role
  name: config-reader
subjects:
  - kind: ServiceAccount
    name: api-sa
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: db-only-from-api
  namespace: shop
spec:
  podSelector:
    matchLabels:
      app: db
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app: api
---
apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: widgets.acme.io
spec:
  group: acme.io
  scope: Namespaced
  names:
    kind: Widget
    plural: widgets
  versions:
    - name: v1
      served: true
---
apiVersion: acme.io/v1
kind: Widget
metadata:
  name: blue
---
apiVersion: acme.io/v1
kind: Widget
metadata:
  name: red
---
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: admin
  namespace: shop
spec:
  parentRefs:
    - name: public
  hostnames:
    - admin.example.com
  rules:
    - matches:
        - path:
            type: PathPrefix
            value: /admin
      backendRefs:
        - name: api
          port: 80
""",
    "k8s/base/kustomization.yaml": """\
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - api.yaml
  - data.yaml
configMapGenerator:
  - name: api-settings
    files:
      - settings.ini=conf/settings.ini
    envs:
      - conf/api.env
""",
    "k8s/base/conf/api.env": """\
A=1
""",
    "k8s/base/conf/settings.ini": """\
a=1
""",
    "k8s/components/tracing/kustomization.yaml": """\
apiVersion: kustomize.config.k8s.io/v1alpha1
kind: Component
patches:
  - path: sidecar.yaml
""",
    "k8s/components/tracing/sidecar.yaml": """\
- op: add
""",
    "k8s/overlays/prod/kustomization.yaml": """\
namespace: shop-prod
namePrefix: prod-
resources:
  - ../../base
  - github.com/acme/platform//monitoring?ref=v1.2.0
components:
  - ../../components/tracing
patches:
  - path: replicas.yaml
    target:
      kind: Deployment
      name: api
  - patch: |-
      - op: replace
        path: /spec/replicas
        value: 5
images:
  - name: ghcr.io/acme/api
    newTag: 1.5.0
secretGenerator:
  - name: api-keys
    envs:
      - secrets.env
""",
    "k8s/overlays/prod/replicas.yaml": """\
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  replicas: 6
""",
    "services/api/Dockerfile": """\
FROM python:3.12-slim
CMD ["uvicorn", "app:app"]
""",
    "services/worker/Dockerfile": """\
FROM python:3.12-slim
CMD ["uvicorn", "app:app"]
""",
}

HELM = {
    "charts/common/Chart.yaml": """\
apiVersion: v2
name: common
type: library
version: 0.1.0
""",
    "charts/common/templates/_labels.tpl": """\
{{- define "common.labels" -}}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}
""",
    "charts/web/Chart.yaml": """\
apiVersion: v2
name: web
description: The storefront
type: application
version: 0.3.1
appVersion: "1.9.0"
dependencies:
  - name: redis
    version: 19.x.x
    repository: https://charts.bitnami.com/bitnami
    alias: cache
    condition: cache.enabled
  - name: common
    version: 0.1.0
    repository: file://../common
""",
    "charts/web/values-prod.yaml": """\
replicaCount: 6
ingress:
  hosts:
    - host: shop.example.com
      paths:
        - path: /
""",
    "charts/web/values.yaml": """\
replicaCount: 2
image:
  repository: ghcr.io/acme/web
  tag: ""
service:
  type: ClusterIP
  port: 8080
env:
  - name: SESSION_SECRET
    value: ""
extraEnv:
  API_URL: http://api
ingress:
  enabled: true
  hosts:
    - host: shop.local
      paths:
        - path: /
          pathType: Prefix
cache:
  enabled: true
""",
    "charts/web/files/motd.txt": """\
motd
""",
    "charts/web/templates/_helpers.tpl": """\
{{- define "web.fullname" -}}
{{- .Release.Name | trunc 63 }}
{{- end }}
{{- define "web.selectorLabels" -}}
app.kubernetes.io/name: web
{{- end }}
""",
    "charts/web/templates/deployment.yaml": """\
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ include "web.fullname" . }}
  labels:
    {{- include "common.labels" . | nindent 4 }}
spec:
  {{- if not .Values.autoscaling.enabled }}
  replicas: {{ .Values.replicaCount }}
  {{- end }}
  selector:
    matchLabels:
      {{- include "web.selectorLabels" . | nindent 6 }}
  template:
    metadata:
      labels:
        {{- include "web.selectorLabels" . | nindent 8 }}
    spec:
      containers:
        - name: {{ .Chart.Name }}
          image: "{{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}"
          ports:
            - name: http
              containerPort: {{ .Values.service.port }}
          env:
            - name: MOTD
              value: {{ .Files.Get "files/motd.txt" | quote }}
            {{- toYaml .Values.env | nindent 12 }}
          envFrom:
            - secretRef:
                name: {{ include "web.fullname" . }}-env
""",
    "charts/web/templates/migrate-job.yaml": """\
apiVersion: batch/v1
kind: Job
metadata:
  name: {{ include "web.fullname" . }}-migrate
  annotations:
    "helm.sh/hook": pre-upgrade,pre-install
spec:
  template:
    spec:
      containers:
        - name: migrate
          image: "{{ .Values.image.repository }}:{{ .Values.image.tag }}"
""",
    "charts/web/templates/service.yaml": """\
apiVersion: v1
kind: Service
metadata:
  name: {{ include "web.fullname" . }}
spec:
  type: {{ .Values.service.type }}
  ports:
    - port: {{ .Values.service.port }}
      targetPort: http
  selector:
    {{- include "web.selectorLabels" . | nindent 4 }}
""",
    "deploy/helmfile.yaml": """\
repositories:
  - name: bitnami
    url: https://charts.bitnami.com/bitnami
environments:
  staging:
  prod:
releases:
  - name: web
    namespace: shop
    chart: ../charts/web
    values:
      - values/web.yaml
      - values/{{ .Environment.Name }}.yaml
  - name: queue
    namespace: shop
    chart: bitnami/rabbitmq
    version: 14.0.0
""",
    "deploy/values/web.yaml": """\
replicaCount: 3
""",
    "web/Dockerfile": """\
FROM node:22
""",
}

GITOPS = {
    "Tiltfile": """\
docker_build('ghcr.io/acme/api', './services/api')
k8s_yaml(kustomize('apps/shop/prod'))
k8s_yaml(helm('charts/api'))
k8s_resource('api', port_forwards=8000)
""",
    "skaffold.yaml": """\
apiVersion: skaffold/v4beta6
kind: Config
build:
  artifacts:
    - image: ghcr.io/acme/api
      context: services/api
manifests:
  rawYaml:
    - apps/shop/base/*.yaml
""",
    "apps/shop/base/deploy.yaml": """\
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  template:
    spec:
      containers:
        - name: api
          image: ghcr.io/acme/api:1
""",
    "apps/shop/base/kustomization.yaml": """\
resources:
  - deploy.yaml
""",
    "apps/shop/prod/kustomization.yaml": """\
resources:
  - ../base
""",
    "argocd/shop.yaml": """\
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: shop-prod
  namespace: argocd
spec:
  project: default
  source:
    repoURL: https://github.com/acme/gitops.git
    targetRevision: main
    path: apps/shop/prod
  destination:
    server: https://kubernetes.default.svc
    namespace: shop
  syncPolicy:
    automated:
      prune: true
---
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: api-chart
spec:
  sources:
    - repoURL: https://github.com/acme/gitops.git
      path: charts/api
      helm:
        valueFiles:
          - values-prod.yaml
    - repoURL: https://charts.bitnami.com/bitnami
      chart: redis
      targetRevision: 19.0.0
  destination:
    name: prod
    namespace: shop
""",
    "charts/api/Chart.yaml": """\
apiVersion: v2
name: api
version: 1.0.0
""",
    "charts/api/values-prod.yaml": """\
replicas: 4
""",
    "charts/api/values.yaml": """\
replicas: 1
""",
    "clusters/prod/shop.yaml": """\
apiVersion: source.toolkit.fluxcd.io/v1
kind: GitRepository
metadata:
  name: gitops
  namespace: flux-system
spec:
  interval: 1m
  url: https://github.com/acme/gitops
  ref:
    branch: main
---
apiVersion: kustomize.toolkit.fluxcd.io/v1
kind: Kustomization
metadata:
  name: shop
  namespace: flux-system
spec:
  interval: 10m
  path: ./apps/shop/prod
  prune: true
  sourceRef:
    kind: GitRepository
    name: gitops
  targetNamespace: shop
  dependsOn:
    - name: infra
---
apiVersion: helm.toolkit.fluxcd.io/v2
kind: HelmRelease
metadata:
  name: api
  namespace: shop
spec:
  interval: 5m
  chart:
    spec:
      chart: ./charts/api
      sourceRef:
        kind: GitRepository
        name: gitops
  valuesFrom:
    - kind: ConfigMap
      name: api-values
---
apiVersion: helm.toolkit.fluxcd.io/v2
kind: HelmRelease
metadata:
  name: broker
spec:
  chart:
    spec:
      chart: rabbitmq
      sourceRef:
        kind: HelmRepository
        name: bitnami
""",
    "services/api/Dockerfile": """\
FROM python:3.12
""",
}


def test_packs_load_with_guides_and_stay_off_without_manifests(tmp_path: Path) -> None:
    packs = ecosystems()
    assert NEW <= set(packs)
    for name in NEW:
        guide = packs[name].guide
        assert guide is not None and len(guide.read_text(encoding="utf-8").splitlines()) <= 45
        assert packs[name].description
        assert "kubernetes" in [name, *packs[name].requires]
    assert packs["kubernetes"].requires == []
    result = survey_source("plain", _repo(tmp_path, PLAIN))
    assert not NEW & _on(result)
    assert not [r for r in result["runtime"] if r["kind"].startswith("k8s-")]
    assert not result["units"] or all(u["kind"] != "helm-chart" for u in result["units"])
    assert not [x for x in result["literals"] if x["path"] == "config/values.yaml"]


def test_kubernetes_workloads_services_and_routes(tmp_path: Path) -> None:
    result = survey_source("shop", _repo(tmp_path, SHOP))
    assert {"kubernetes", "kustomize", "skaffold"} <= _on(result)
    assert not {"helm", "argocd", "flux", "tilt", "compose"} & _on(result)
    assert not [u for u in result["units"] if u["path"].startswith("k8s")]

    workloads = _runtime(result, "workload")
    api = next(r["detail"] for r in result["runtime"]
               if r["kind"] == "workload" and r["path"] == "k8s/base/api.yaml")  # fmt: skip
    assert api["kind"] == "Deployment" and api["namespace"] == "shop" and api["replicas"] == "3"
    assert api["images"] == ["ghcr.io/acme/api:1.4.2"] and api["init_images"] == ["postgres:16"]
    assert api["ports"] == ["8000"] and api["service_account"] == "api-sa"
    assert api["config_maps"] == ["api-config"] and api["secrets"] == ["db-credentials"]
    assert api["claims"] == ["uploads"] and api["services"] == ["api"]
    assert api["labels"] == {"app": "api", "tier": "web"}
    # One Dockerfile is named like the image: a convention, and it says so.
    assert api["built_from"]["ghcr.io/acme/api:1.4.2"] == {
        "dockerfile": "services/api/Dockerfile",
        "proof": "name",
    }
    # The skaffold artifact pairs the image name with its build context: a fact.
    report = workloads["nightly-report"]
    assert report["kind"] == "CronJob" and report["schedule"] == "0 3 * * *"
    assert report["built_from"]["ghcr.io/acme/shop-worker:2.0"] == {
        "dockerfile": "services/worker/Dockerfile",
        "proof": "skaffold",
    }
    assert ("nightly-report", "services/worker/Dockerfile") in _deps(result, "builds")
    assert workloads["db"]["claims"] == ["pgdata"] and workloads["db"]["labels"] == {"app": "db"}
    # A patch file has the kind and name of a workload and no container.
    patch = next(
        r["detail"] for r in result["runtime"] if r["path"] == "k8s/overlays/prod/replicas.yaml"
    )
    assert patch["partial"] is True and "partial" not in api

    # A well-known store image in a running container is a store. In an init container it is not.
    stores = [r for r in result["runtime"] if r["kind"] == "datastore" and r["detail"].get("image")]
    assert [(s["name"], s["path"], s["detail"]["engine"], s["detail"]["role"]) for s in stores] == [
        ("db", "k8s/base/data.yaml", "postgres", "database")
    ]

    services = _runtime(result, "endpoint")
    assert services["api"]["selects"] == ["api"] and services["api"]["ports"] == ["80"]
    assert services["db"]["selector"] == {"app": "db"} and services["db"]["selects"] == ["db"]
    assert _deps(result, "selects") == {("api", "api"), ("db", "db")}
    assert _literals(result, "k8s-service-host") == {"api", "db"}

    routes = _runtime(result, "endpoint")
    assert routes["shop"]["routes"] == [
        {"host": "shop.example.com", "path": "/api", "service": "api", "port": "80"},
        {"host": "shop.example.com", "path": "/", "service": "web", "port": "http"},
    ]
    assert routes["shop"]["class"] == "nginx" and routes["shop"]["tls_secrets"] == ["shop-tls"]
    assert routes["admin"]["kind"] == "HTTPRoute" and routes["admin"]["gateways"] == ["public"]
    assert routes["admin"]["routes"] == [
        {"host": "admin.example.com", "path": "/admin", "service": "api"}
    ]
    assert _deps(result, "routes-to") == {("shop", "api"), ("shop", "web"), ("admin", "api")}
    assert _literals(result, "route") == {"/api", "/", "/admin"}
    assert _literals(result, "k8s-host") == {"shop.example.com", "admin.example.com"}
    api_route = next(x for x in result["literals"] if x["kind"] == "route" and x["value"] == "/api")
    assert api_route["detail"] == {"host": "shop.example.com", "service": "api"}
    assert ("http-routes", "shop", "k8s/base/api.yaml", "request") in _entries(result)
    assert ("http-routes", "admin", "k8s/base/data.yaml", "request") in _entries(result)
    assert ("schedule", "nightly-report", "k8s/base/data.yaml", "timer") in _entries(result)
    assert next(e["count"] for e in result["entry_points"] if e["name"] == "shop") == 2


def test_kubernetes_config_names_never_values_and_the_rest_by_kind(tmp_path: Path) -> None:
    result = survey_source("shop", _repo(tmp_path, SHOP))
    config = _runtime(result, "k8s-config")
    assert config["api-config"]["keys"] == ["DATABASE_URL", "feature-flags.json"]
    assert config["api-config"]["env_from"] is True and config["api-config"]["used_by"] == ["api"]
    assert config["db-credentials"]["kind"] == "Secret" and config["db-credentials"]["keys"] == [
        "password"
    ]
    assert (
        config["db-credentials"]["type"] == "Opaque" and "env_from" not in config["db-credentials"]
    )
    # Only names leave a Secret.
    kubernetes_rows = [r for r in result["runtime"] if r["kind"].startswith("k8s-")]
    assert "hunter2" not in json.dumps(
        [kubernetes_rows, result["literals"], result["dependencies"]]
    )

    base = "k8s/base"
    # Names in the pod spec, and a key of a ConfigMap loaded whole with `envFrom`.
    assert _literals(result, "env", base) == {
        "LOG_LEVEL",
        "DB_PASSWORD",
        "REPORT_BUCKET",
        "DATABASE_URL",
    }
    assert _literals(result, "config-key") == {"DATABASE_URL", "feature-flags.json"}
    assert _literals(result, "secret", base) == {"db-credentials", "shop-tls"}
    assert _literals(result, "k8s-configmap", "api.yaml") == {"api-config"}
    assert _literals(result, "image", base) == {
        "ghcr.io/acme/api:1.4.2",
        "postgres:16",
        "ghcr.io/acme/shop-worker:2.0",
    }
    assert _literals(result, "port", base) == {"8000", "5432", "80"}
    assert _literals(result, "job") == {"nightly-report"}
    assert {"shop", "shop-prod"} == _literals(result, "k8s-namespace")
    assert ("api", "db-credentials") in _deps(result, "secret")
    assert ("api", "api-config") in _deps(result, "config")
    assert _deps(result, "volume-claim") == {("api", "uploads"), ("db", "pgdata")}
    assert _deps(result, "service-account") == {("api", "api-sa")}
    assert _deps(result, "scales") == {("api", "api")}
    assert _deps(result, "binds") == {("api-reads-config", "config-reader")}

    resources = {
        (r["detail"]["kind"], r["name"]): r["detail"]
        for r in result["runtime"]
        if r["kind"] == "k8s-resource"
    }
    assert resources[("PersistentVolumeClaim", "uploads")]["storage"] == "5Gi"
    assert resources[("HorizontalPodAutoscaler", "api")] | {"namespace": "shop"} == {
        "kind": "HorizontalPodAutoscaler", "namespace": "shop", "min": "2", "max": "10", "target": "Deployment/api",
    }  # fmt: skip
    assert (
        resources[("ServiceAccount", "api-sa")]["cloud_identity"]
        == "arn:aws:iam::123:role/shop-api"
    )
    assert resources[("RoleBinding", "api-reads-config")]["subjects"] == ["ServiceAccount/api-sa"]
    policy = resources[("NetworkPolicy", "db-only-from-api")]
    assert (
        policy["pods"] == {"app": "db"}
        and policy["types"] == ["Ingress"]
        and policy["ingress_rules"] == 1
    )

    assert _runtime(result, "k8s-namespace")["shop"] == {"declared": True, "objects": 14}
    assert _runtime(result, "k8s-crd")["Widget"]["group"] == "acme.io"
    widgets = _runtime(result, "k8s-objects")["Widget"]
    assert (
        widgets["count"] == 2 and widgets["custom"] is True and widgets["names"] == ["blue", "red"]
    )
    assert widgets["defined_in"] == "k8s/base/data.yaml"
    # A kustomization and a skaffold config have `apiVersion` and `kind` and are not objects.
    assert set(_runtime(result, "k8s-objects")) == {"Widget"}


def test_kustomize_bases_overlays_and_what_they_pull_in(tmp_path: Path) -> None:
    result = survey_source("shop", _repo(tmp_path, SHOP))
    rows = _runtime(result, "kustomize-kustomization")
    assert rows["base"] == {
        "role": "base", "resources": ["api.yaml", "data.yaml"], "generates": ["ConfigMap/api-settings"],
        "used_by": ["k8s/overlays/prod"],
    }  # fmt: skip
    assert rows["tracing"]["role"] == "component" and rows["tracing"]["patches"] == 1
    prod = rows["prod"]
    assert prod["role"] == "overlay" and prod["environment"] == "prod" and "used_by" not in prod
    assert prod["bases"] == ["k8s/base"] and prod["components"] == ["k8s/components/tracing"]
    assert prod["namespace"] == "shop-prod" and prod["name_prefix"] == "prod-"
    assert prod["patches"] == 2  # one file, one inline
    assert prod["remote"] == ["github.com/acme/platform//monitoring?ref=v1.2.0"]
    assert prod["images"] == ["ghcr.io/acme/api -> ghcr.io/acme/api:1.5.0"]
    assert prod["generates"] == ["Secret/api-keys"] and prod["missing"] == ["secrets.env"]

    assert _deps(result, "kustomize-base") == {("k8s/overlays/prod", "k8s/base")}
    assert _deps(result, "kustomize-component") == {("k8s/overlays/prod", "k8s/components/tracing")}
    assert _deps(result, "kustomize-remote") == {
        ("k8s/overlays/prod", "github.com/acme/platform//monitoring?ref=v1.2.0")
    }
    assert _literals(result, "deploy-environment") == {"prod"}
    assert _literals(result, "image", "overlays/prod") == {"ghcr.io/acme/api:1.5.0"}
    assert _literals(result, "secret", "overlays/prod") == {"api-keys"}
    assert _literals(result, "k8s-configmap", "kustomization") == {"api-settings"}

    refs = _refs(result)
    base, prod_file = "k8s/base/kustomization.yaml", "k8s/overlays/prod/kustomization.yaml"
    assert {(a, b) for a, b in refs if a == base} == {
        (base, "k8s/base/api.yaml"), (base, "k8s/base/data.yaml"),
        (base, "k8s/base/conf/settings.ini"), (base, "k8s/base/conf/api.env"),
    }  # fmt: skip
    # A folder is the kustomization inside it. The inline patch's `path: /spec/replicas` is not a file.
    assert {(a, b) for a, b in refs if a == prod_file} == {
        (prod_file, base), (prod_file, "k8s/components/tracing/kustomization.yaml"),
        (prod_file, "k8s/overlays/prod/replicas.yaml"),
    }  # fmt: skip
    assert ("skaffold.yaml", "k8s/base/api.yaml") in refs and (
        "skaffold.yaml",
        "services/worker/Dockerfile",
    ) in refs


def test_a_kustomization_alone_switches_kubernetes_on(tmp_path: Path) -> None:
    files = {"deploy/kustomization.yaml": "resources:\n  - github.com/acme/base//app?ref=v1\n"}
    result = survey_source("thin", _repo(tmp_path, files))
    assert {"kustomize", "kubernetes"} <= _on(result) and "helm" not in _on(result)
    assert _runtime(result, "kustomize-kustomization")["deploy"]["role"] == "base"


def test_helm_charts_values_templates_and_helmfile(tmp_path: Path) -> None:
    root = _repo(tmp_path, HELM)
    (root / "charts/web/charts").mkdir()
    (root / "charts/web/charts/redis-19.0.0.tgz").write_bytes(b"\x1f\x8b\x00")
    result = survey_source("helm", root)
    assert {"helm", "kubernetes"} <= _on(result) and not {"kustomize", "argocd", "flux"} & _on(
        result
    )
    assert {"path": "**/charts/*.tgz", "rule": "helm pack", "files": 1} in result["ignored"]
    assert "charts/web/charts/redis-19.0.0.tgz" not in result["files"]

    charts = {u["name"]: u for u in result["units"] if u["kind"] == "helm-chart"}
    assert set(charts) == {"web", "common"}
    web = charts["web"]
    assert (
        web["path"] == "charts/web"
        and web["manifest"] == "charts/web/Chart.yaml"
        and web["tech"] == ["helm"]
    )
    assert web["detail"] == {
        "version": "0.3.1", "app_version": "1.9.0", "type": "application",
        "dependencies": ["cache", "common"],
        "values_files": ["charts/web/values.yaml", "charts/web/values-prod.yaml"],
        "environments": ["prod"],
        "values_keys": ["replicaCount", "image", "service", "env", "extraEnv", "ingress", "cache"],
        "templates": 4,
    }  # fmt: skip
    assert charts["common"]["detail"]["type"] == "library"
    assert _deps(result, "helm-dependency") == {("web", "redis"), ("web", "common")}
    # A subchart named after a store, and a helmfile release of one, install that store.
    stores = {r["name"]: r["detail"] for r in result["runtime"] if r["kind"] == "datastore"}
    assert stores["cache"] == {
        "engine": "redis",
        "role": "cache",
        "chart": "redis",
        "needed_by": "web",
        "condition": "cache.enabled",
    }
    assert stores["queue"] == {"engine": "rabbitmq", "role": "queue", "chart": "bitnami/rabbitmq"}

    values = "charts/web/values"
    assert _literals(result, "image", values) == {"ghcr.io/acme/web"}
    assert _literals(result, "port", values) == {"8080"}
    assert _literals(result, "env", values) == {"SESSION_SECRET", "API_URL"}
    assert _literals(result, "k8s-host", values) == {"shop.local", "shop.example.com"}
    assert _literals(result, "route", values) == {"/"}
    assert _literals(result, "deploy-environment") == {"prod", "staging"}
    # The image the values name is built by the one Dockerfile named like it.
    assert ("web", "web/Dockerfile") in _deps(result, "builds")

    # Templates are manifests with holes: read as written, marked, and still joined by helper.
    workloads = _runtime(result, "workload")
    name = '{{ include "web.fullname" . }}'
    assert workloads[name]["templated"] is True and workloads[name]["kind"] == "Deployment"
    assert workloads[name]["labels"] == {"include:web.selectorLabels": "*"}
    assert _runtime(result, "endpoint")[name]["selects"] == [name]
    assert _literals(result, "env", "templates") == {"MOTD"}
    assert not _literals(result, "image", "templates") and not _literals(result, "k8s-service-host")

    refs = _refs(result)
    deployment = "charts/web/templates/deployment.yaml"
    assert {b for a, b in refs if a == deployment} == {
        "charts/web/templates/_helpers.tpl", "charts/common/templates/_labels.tpl",
        "charts/web/values.yaml", "charts/web/files/motd.txt",
    }  # fmt: skip
    by_name = {(r[0], r[1]): r[3] for r in result["references"]}
    assert by_name[(deployment, "charts/web/templates/_helpers.tpl")] == "name"
    assert by_name[(deployment, "charts/web/files/motd.txt")] == "path"
    assert ("charts/web/Chart.yaml", "charts/common/Chart.yaml") in refs
    assert {b for a, b in refs if a == "deploy/helmfile.yaml"} == {
        "charts/web/Chart.yaml",
        "deploy/values/web.yaml",
    }

    releases = _runtime(result, "helm-release")
    assert releases["web"] == {
        "chart": "../charts/web", "local_chart": "charts/web/Chart.yaml", "namespace": "shop",
        "values": ["values/web.yaml", "values/{{ .Environment.Name }}.yaml"],
    }  # fmt: skip
    assert releases["queue"]["version"] == "14.0.0"
    assert _deps(result, "helm-chart") == {("web", "../charts/web"), ("queue", "bitnami/rabbitmq")}
    assert (
        "helm-hook",
        "pre-upgrade,pre-install",
        "charts/web/templates/migrate-job.yaml",
        "pipeline",
    ) in _entries(result)
    assert ("task-pipeline", "helmfile", "deploy/helmfile.yaml", "person") in _entries(result)
    languages = {row["language"]: row["files"] for row in result["languages"]}
    assert languages["helm-template"] == 2


def test_argocd_flux_skaffold_and_tilt_point_at_what_they_deploy(tmp_path: Path) -> None:
    result = survey_source("gitops", _repo(tmp_path, GITOPS))
    assert NEW <= _on(result)

    apps = _runtime(result, "argocd-application")
    assert apps["shop-prod"] == {
        "kind": "Application", "project": "default",
        "sources": [{"repo": "https://github.com/acme/gitops.git", "path": "apps/shop/prod", "revision": "main"}],
        "cluster": "https://kubernetes.default.svc", "namespace": "shop", "automated": True,
        "local": ["apps/shop/prod/kustomization.yaml"],
    }  # fmt: skip
    chart = apps["api-chart"]
    assert chart["cluster"] == "prod" and "automated" not in chart and len(chart["sources"]) == 2
    assert chart["sources"][0]["value_files"] == ["values-prod.yaml"]
    assert chart["sources"][1] == {
        "repo": "https://charts.bitnami.com/bitnami",
        "chart": "redis",
        "revision": "19.0.0",
    }
    assert chart["local"] == ["charts/api/Chart.yaml", "charts/api/values-prod.yaml"]
    assert ("shop-prod", "https://github.com/acme/gitops.git//apps/shop/prod") in _deps(
        result, "argocd-source"
    )
    assert ("gitops-sync", "shop-prod", "argocd/shop.yaml", "pipeline") in _entries(result)
    assert ("gitops-sync", "api-chart", "argocd/shop.yaml", "person") in _entries(result)

    kustomizations = _runtime(result, "flux-kustomization")
    assert kustomizations["shop"] == {
        "kind": "Kustomization", "path": "./apps/shop/prod", "source": "GitRepository/gitops",
        "namespace": "flux-system", "target_namespace": "shop", "depends_on": ["infra"], "interval": "10m",
        "local": ["apps/shop/prod/kustomization.yaml"],
    }  # fmt: skip
    releases = _runtime(result, "flux-helmrelease")
    assert releases["api"]["chart"] == "./charts/api" and releases["api"]["local"] == [
        "charts/api/Chart.yaml"
    ]
    assert releases["api"]["values_from"] == ["api-values"]
    assert (
        releases["broker"]["source"] == "HelmRepository/bitnami"
        and "local" not in releases["broker"]
    )
    assert _runtime(result, "flux-source")["gitops"] == {
        "kind": "GitRepository", "url": "https://github.com/acme/gitops", "ref": "main", "namespace": "flux-system",
    }  # fmt: skip
    assert _deps(result, "flux-source") == {
        ("shop", "gitops"),
        ("api", "gitops"),
        ("broker", "bitnami"),
    }
    assert ("shop", "infra") in _deps(result, "depends_on")
    assert ("gitops-sync", "shop", "clusters/prod/shop.yaml", "pipeline") in _entries(result)
    # Charts named after a store, installed by an Application and by a HelmRelease.
    stores = {
        r["name"]: r["detail"]["engine"] for r in result["runtime"] if r["kind"] == "datastore"
    }
    assert stores == {"api-chart": "redis", "broker": "rabbitmq"}
    assert _literals(result, "gitops-repo") == {
        "https://github.com/acme/gitops.git", "https://charts.bitnami.com/bitnami", "https://github.com/acme/gitops",
    }  # fmt: skip
    # The flux Kustomization object is not a kustomize file, and both are counted as objects once.
    assert set(_runtime(result, "kustomize-kustomization")) == {"base", "prod"}
    assert _runtime(result, "k8s-objects")["Application"]["count"] == 2

    refs = {(r[0], r[1]): r[3] for r in result["references"]}
    overlay, chart_file = "apps/shop/prod/kustomization.yaml", "charts/api/Chart.yaml"
    # By name: nothing in the file says the repository URL is this source.
    assert refs[("argocd/shop.yaml", overlay)] == "name"
    assert refs[("argocd/shop.yaml", chart_file)] == "name"
    assert refs[("argocd/shop.yaml", "charts/api/values-prod.yaml")] == "name"
    assert refs[("clusters/prod/shop.yaml", overlay)] == "name"
    assert refs[("clusters/prod/shop.yaml", chart_file)] == "name"
    assert {b for a, b in refs if a == "Tiltfile"} == {
        overlay,
        chart_file,
        "services/api/Dockerfile",
    }
    assert {b for a, b in refs if a == "skaffold.yaml"} == {
        "services/api/Dockerfile", "apps/shop/base/deploy.yaml", "apps/shop/base/kustomization.yaml",
    }  # fmt: skip
    assert ("task-pipeline", "Tiltfile", "Tiltfile", "person") in _entries(result)
    assert ("task-pipeline", "skaffold.yaml", "skaffold.yaml", "person") in _entries(result)
    assert _literals(result, "image", "Tiltfile") == {"ghcr.io/acme/api"}
    assert _literals(result, "image", "skaffold.yaml") == {"ghcr.io/acme/api"}
    workload = _runtime(result, "workload")["api"]
    assert workload["built_from"]["ghcr.io/acme/api:1"] == {
        "dockerfile": "services/api/Dockerfile",
        "proof": "skaffold",
    }
