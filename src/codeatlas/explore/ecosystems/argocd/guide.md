# Field guide: Argo CD

Assumes Argo CD 2.x (`argoproj.io/v1alpha1` Application and ApplicationSet, multi-source since 2.6). Written from knowledge of the tool, not checked against a live doc.

## What the files mean

- **An Application says: keep this cluster namespace equal to that folder of that repository.** `source` (or `sources`) names a Git repository with a `path` (plain manifests, a kustomization or a chart) or a Helm repository with a `chart`. `destination` names the cluster and namespace. The survey lists each as `argocd-application` with both.
- **An ApplicationSet stamps out Applications** from a generator (a list, the folders of a repository, clusters). Its template holds `{{path}}`-style placeholders, kept as written.
- **An AppProject** limits which repositories and clusters Applications may use. It is counted by kind by the kubernetes pack.
- **App of apps**: an Application whose path holds more Application manifests. The root one is what an operator applied by hand.

## Where execution starts

Argo CD runs in the cluster and polls or is notified. With `syncPolicy.automated` it applies every new commit of the tracked revision (`gitops-sync` entry, kind `pipeline`). Without it a person presses Sync (kind `person`). Sync hooks and waves (`argocd.argoproj.io/hook`, `sync-wave` annotations on the manifests) order the apply.

## Links, visible and not

- Visible: Application -> repository and path (`argocd-source` dependency, `gitops-repo` literal), -> namespace. When the path exists in this source the survey adds a reference to its kustomization, chart or manifests, and to Helm `valueFiles`.
- That reference is by name (`basis: name`): nothing says `repoURL` is this repository. Compare the URL with the source's own remote before trusting it. `local` in the detail lists what was matched.
- Invisible: sources in other repositories (most of them, in a GitOps repository that only holds Applications); parameters set in the Argo CD UI; what an ApplicationSet generator produces.

## Story skeleton

CI builds the image and commits the new tag to the GitOps repository -> Argo CD sees the revision change -> renders the source (kustomize or helm) -> applies it to the destination namespace in wave order -> the Kubernetes story begins (Ingress -> Service -> pods -> config -> stores).

## Traps

- An Application is deployment wiring, not a component. Attach it to what it deploys, or model one "delivery" entity for the lot.
- Many Applications pointing at overlays of one base are the same program in several environments.
- A chart named after a store (`redis`, `postgresql`) is listed as a `datastore`: the Application installs it.
