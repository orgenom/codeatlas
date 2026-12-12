# Field guide: Kubernetes

Assumes Kubernetes 1.25+ API versions (`apps/v1`, `batch/v1`, `networking.k8s.io/v1`) and Gateway API v1. Written from knowledge of the API, not checked against a live doc.

## What the files mean

- **A manifest is desired state, not code.** Any YAML document with `apiVersion` and `kind` is one object, and a file may hold many (`---`). The survey finds them by content and lists them under runtime. Nothing here is a build unit: the code that runs is inside the images.
- **Workloads run pods** (`k8s-workload`: Deployment, StatefulSet, DaemonSet, Job, CronJob, Pod). The detail has images, ports, the ConfigMaps, Secrets and claims the pod names, its labels and its service account. `built_from` appears only when a file proves which Dockerfile builds the image: a skaffold artifact, a compose service with `image:` and `build:`, or exactly one Dockerfile named like the image (`proof: name` is a convention: open it).
- **A Service is a stable DNS name in front of pods** (`k8s-service`, and a `service-host` literal). It finds pods by label, not by name: `selects` lists the workloads whose pod labels contain every selector pair. Other pods call `http://<service>.<namespace>:<port>`.
- **Ingress and HTTPRoute are the way in** (`k8s-ingress`): each host and path is a `route` literal and a `routes-to` dependency on a Service.
- **ConfigMap and Secret** (`k8s-config`) list key names only. Secret values are never reported. Keys of an object some workload loads with `envFrom` are also `env` literals: that is where the process's variables come from.
- **A well-known store image** (postgres, redis, kafka and the rest of the compose pack's table) in a workload is a `datastore` row. Model it as a store, never as code. Init containers do not count.
- PVC, HPA, NetworkPolicy, ServiceAccount and RBAC are `k8s-resource` rows. A CRD is `k8s-crd`. Every other kind, custom resources above all, is one `k8s-objects` row per kind with a count.

## Where execution starts

Nothing starts in a manifest. Outside traffic enters at an Ingress or HTTPRoute (`http-routes` entries, kind `request`), a CronJob fires on its schedule (`schedule`, kind `timer`), and each pod runs its image's ENTRYPOINT/CMD unless `command:`/`args:` replace it. Continue in the image's Dockerfile and the program's own entry point. A plain Job runs once when applied: often a migration.

## Links, visible and not

- Visible: Ingress -> Service (`routes-to`), Service -> workload (`selects`), workload -> ConfigMap, Secret, claim, service account, HPA -> workload (`scales`), binding -> role (`binds`), workload -> Dockerfile (`builds`).
- Invisible: who calls whom. A call between workloads is proven by an env value or a config key that names a Service (`ORDERS_URL: http://orders:8080`), or by the code. Also invisible: what an operator creates from a custom resource (a `Postgresql` object becomes a database), objects created by hand or by another repository (a Secret named here and defined nowhere is usual), sidecars injected by a mesh, and DNS names outside the cluster.
- The reader is line-based: flow style (`ports: [{containerPort: 80}]`), anchors, `kind: List` wrappers and JSON manifests are missed. In a Helm template whatever `range`, `toYaml` or `include` renders is missing, and such rows carry `templated: true` with names as written (`{{ include "app.fullname" . }}`).

## Story skeleton

CI builds the image and pushes it -> manifests are rendered (plain, kustomize or helm) -> applied to a namespace by `kubectl`, a deploy job or a GitOps controller -> a request reaches the Ingress host and path -> the Service selects ready pods by label -> the pod's container starts, reading env from ConfigMaps and Secrets -> the program serves the request and talks to its stores by Service name.

## Traps

- The same object repeated per environment (`envs/dev`, `envs/prod`, overlays) is one thing deployed several times. One entity, not one per folder.
- A Deployment, its Service, its HPA and its ConfigMap are how one program is deployed. Attach them to that program's entity: do not make four.
- `replicas`, images tags and env values are often patched by an overlay or set by CI. What a base file says is a default.
- A row marked `partial` has no container: it is a patch (kustomize, a strategic merge) for an object written elsewhere, not another workload.
- A name match between a Service and a workload proves nothing. Only labels do, and `selects` is the evidence.
- A Secret or ConfigMap referenced but not defined is not an error: look for a secrets operator, a generator, or Terraform.
