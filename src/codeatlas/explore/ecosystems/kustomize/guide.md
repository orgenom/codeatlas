# Field guide: Kustomize

Assumes Kustomize v4/v5 (`kubectl apply -k`, `kustomize build`). Written from knowledge of the tool, not checked against a live doc.

## What the files mean

- **A `kustomization.yaml` is a build recipe for manifests**: it lists plain manifests (`resources`), other kustomizations to start from, patches to lay over them, and files to generate ConfigMaps and Secrets from. The output is one stream of objects. The survey lists each under runtime as `kustomization`.
- **Base, overlay, component** (`role`). A base lists its own manifests. An overlay names another kustomization in `resources` (older files: `bases`) and changes it: in practice an overlay is an **environment** (`overlays/prod`), and the survey says so (`environment` in the detail, an `environment` literal). A component (`kind: Component`) is an optional slice several overlays switch on.
- **`used_by`** lists the kustomizations that build on this one. One with no `used_by` is a root: something a person or a controller applies.
- **`images:`** replaces image names and tags at build time (`images` detail, `image` literals). The tag CI wrote there is what really runs, not the tag in the base manifest.
- **`namespace`, `namePrefix`, `nameSuffix`** rewrite every object. **Generators** make ConfigMaps and Secrets whose real name gets a content hash appended (`api-config-7g2h8k`): `generates` lists them by their written name.

## Where execution starts

Nowhere in the file. A root kustomization is applied by `kubectl apply -k <folder>`, by a CI job, or by Argo CD or Flux pointed at the folder. Find that caller: it decides which overlay is live.

## Links, visible and not

- Visible: kustomization -> each manifest, patch file, generator file and nested kustomization (references, exact). Overlay -> base and -> component are also dependency rows (`kustomize-base`, `kustomize-component`). Remote bases (`github.com/org/repo//path?ref=v1`) are `kustomize-remote` dependencies: another repository's manifests.
- Invisible: what a patch changes (a patch is matched to its target by kind and name, or by a `target:` selector, never by file); inline patches (`patch: |-`), which are skipped; `replacements` and `vars`; `helmCharts` inflated at build time; and the hash suffix on generated names, which kustomize also rewrites in every object that names them.
- `missing` lists paths the file names that are not in the source: usually an untracked `secrets.env`.

## Story skeleton

CI builds an image and writes its tag into the overlay (`kustomize edit set image`) -> `kustomize build overlays/prod` reads the base manifests -> components and patches are laid over -> generators add ConfigMaps and Secrets -> namespace and prefixes are applied -> the stream is applied to the cluster -> from there, the Kubernetes story (Ingress -> Service -> pods -> config -> stores).

## Traps

- Base and overlays describe the **same** objects. One entity per program, with environments as an attribute or a note, not one entity per overlay.
- A patch file looks like a small manifest of the same kind and name. The kubernetes pack marks such rows `partial`: it is not a second workload.
- A value in the base (replicas, env, image tag) is often replaced by the overlay. Say which file you read it from.
- Flow-style lists (`resources: [a.yaml]`) are not read.
