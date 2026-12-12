# Field guide: Helm

Assumes Helm 3 (`apiVersion: v2` charts; Helm 2's `requirements.yaml` is read too) and helmfile 0.15x+. Written from knowledge of the tools, not checked against a live doc.

## What the files mean

- **A chart is a package of templated manifests**: `Chart.yaml` (name, version, dependencies), `values.yaml` (the defaults), `templates/` (Kubernetes manifests with Go template actions). The survey lists each chart as a unit of kind `helm-chart`. `type: library` charts only hold helpers.
- **`templates/*.yaml` are manifests once rendered.** The kubernetes pack reads them as they stand and marks its rows `templated`: names look like `{{ include "web.fullname" . }}` and anything `range`, `toYaml` or `include` would render is missing. To know what really runs, read the template beside the values.
- **Values decide.** `values.yaml` holds defaults. `values-prod.yaml`, `values/<env>.yaml` and `--set` on the command line override them per environment (`values_files`, `environments`, `environment` literals). The survey reads the usual shapes only: `image.repository`, `service.port`, `env`, `ingress.hosts`.
- **`_helpers.tpl`** defines named templates (`define "web.labels"`) that the other templates `include`. Files starting with `_` render nothing by themselves.
- **Dependencies** are subcharts: listed in `Chart.yaml`, vendored under `charts/`. A dependency named after a store (`postgresql`, `redis`, `rabbitmq`) installs that store with the release: the survey lists it as a `datastore`, often behind a `condition` such as `postgresql.enabled`.
- **`helmfile.yaml`** lists releases (name, chart, namespace, values) for several charts and environments: `helm-release` rows.

## Where execution starts

`helm install|upgrade <release> <chart> -f values-<env>.yaml`, run by a person, a CI job, helmfile, Argo CD or Flux. Objects with a `helm.sh/hook` annotation (`helm-hook` entries) run at a point of the release: a `pre-upgrade` Job is usually the database migration. After that the pods' own entry points take over.

## Links, visible and not

- Visible: template -> `_helpers.tpl` through `include`/`template` (by name), template -> `values.yaml` (every `.Values.x`), template -> a file through `.Files.Get`, chart -> local chart (`repository: file://../common`), helmfile -> chart folder and values files, chart -> Dockerfile (`builds`) when the image repository in the values is built in this source.
- Invisible: which values file a deployment really uses (it is on a command line or in a GitOps object); `--set` overrides; values passed down to subcharts under the subchart's name or alias; `tpl` strings, `lookup`, and `.Files.Glob`; remote charts, whose templates are not in the source.

## Story skeleton

CI builds the image -> `helm upgrade --install` with the environment's values -> templates render with values and helpers into manifests -> pre-install/pre-upgrade hooks run (migrations) -> manifests are applied -> subchart stores start -> Ingress routes to the Service -> the Service selects the pods -> pods read config and secrets -> talk to the stores.

## Traps

- A chart and the program it deploys are one thing. Attach the chart to the program's entity as how it ships: no entity per template.
- The same chart installed several times (one release per environment or tenant) is one chart.
- Defaults in `values.yaml` are often placeholders (`tag: ""`, `host: chart-example.local`). The environment's file is the truth.
- Vendored subcharts under `charts/` are third-party code. Add them to the source's `ignore` unless they are the project's own.
