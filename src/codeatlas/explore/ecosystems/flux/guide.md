# Field guide: Flux

Assumes Flux v2 (`kustomize.toolkit.fluxcd.io/v1`, `helm.toolkit.fluxcd.io/v2`, `source.toolkit.fluxcd.io/v1`). Written from knowledge of the tool, not checked against a live doc.

## What the files mean

- **Sources say where things come from**: `GitRepository`, `OCIRepository`, `HelmRepository`, `Bucket` (`flux-source` rows with the URL and ref).
- **A Flux `Kustomization` applies a folder of a source** (`spec.path`): plain manifests or a kustomize overlay. It is not kustomize's `kustomization.yaml`, though it shares the kind name: `flux-kustomization` rows.
- **A `HelmRelease` installs a chart** from a HelmRepository (by name and version) or from a folder of a Git source (`chart: ./charts/api`): `flux-helmrelease` rows. Its values are inline under `spec.values` or taken from ConfigMaps and Secrets (`values_from`).
- **`dependsOn`** orders reconciliation (infrastructure before apps): `depends_on` dependency rows.
- The usual layout is `clusters/<name>/` holding Kustomizations that point at `infrastructure/` and `apps/<env>/`. A cluster folder is an environment.

## Where execution starts

`flux bootstrap` installs the controllers and one root Kustomization pointing at `clusters/<name>`. From then on every object reconciles on its `interval` and when its source has a new revision (`gitops-sync` entries, kind `pipeline`). Nobody runs a command.

## Links, visible and not

- Visible: Kustomization or HelmRelease -> its source (`flux-source` dependency), -> what it waits for (`depends_on`), -> target namespace. When `spec.path` or a local chart exists in this source, a reference to its kustomization, chart or manifests.
- That reference is by name: the GitRepository may be another repository. Check its URL (`gitops-repo` literal). `local` in the detail lists what was matched.
- Invisible: `postBuild.substitute` variables (`${cluster_name}` in manifests, filled from ConfigMaps and Secrets); values from `valuesFrom`; image tags written back by image automation; charts from remote repositories, whose templates are not in the source.

## Story skeleton

CI builds the image -> the tag reaches Git (a commit, or Flux image automation) -> the source controller fetches the new revision -> Kustomizations reconcile in `dependsOn` order -> HelmReleases render and install charts -> the Kubernetes story begins (Ingress -> Service -> pods -> config -> stores).

## Traps

- These objects are delivery wiring. One "delivery" entity, or attach each to what it deploys: not one entity per object.
- The same app under `clusters/staging` and `clusters/prod` is one program in two environments.
- A chart named after a store (`redis`, `postgresql`) is listed as a `datastore`: the release installs it.
