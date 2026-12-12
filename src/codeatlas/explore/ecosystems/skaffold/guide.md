# Field guide: Skaffold

Assumes Skaffold v2 (`skaffold/v4beta*`: `build`, `manifests`, `deploy`). Older `deploy.kubectl.manifests` and `deploy.helm.releases[].chartPath` are read the same way.

- **`skaffold.yaml` is the developer's inner loop**: build the images in `build.artifacts`, render the manifests, apply them, watch files and repeat. It is often also the CI deploy command (`skaffold run`).
- **An artifact pairs an image name with a build context.** That is the best evidence there is of which code a workload runs: the kubernetes pack uses it for `built_from` (`proof: skaffold`).
- **Where it starts**: a person runs `skaffold dev` (`task-pipeline` entry). Nothing runs by itself.
- **Links**: skaffold file -> each context's Dockerfile, -> manifests (globs are expanded), -> chart and kustomization folders. Invisible: `profiles` that swap contexts or manifests, custom builders (`buildpacks`, `ko`, `jib`), and image tags, which skaffold generates and rewrites into the manifests at render time.
- **Story skeleton**: `skaffold dev` -> each artifact is built from its context -> image names in the manifests are replaced with the fresh tags -> manifests are applied -> ports are forwarded -> a file change starts the loop again.
- **Traps**: a tool, not a component. A manifest's image tag is irrelevant under skaffold. Paths under `profiles:` are read like any other, so a profile's manifests look as live as the default ones.
