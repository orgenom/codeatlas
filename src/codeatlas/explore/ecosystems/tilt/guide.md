# Field guide: Tilt

Assumes a current Tiltfile (Starlark). Only calls with literal string arguments are read.

- **A `Tiltfile` is a program that declares a dev environment**: `docker_build(image, context)` builds an image, `k8s_yaml(...)` applies manifests (plain files, `kustomize(dir)`, `helm(chart)`), `k8s_resource` adds port forwards and dependencies, `local_resource` runs a command on the developer's machine.
- **Where it starts**: a person runs `tilt up` (`task-pipeline` entry). Tilt then rebuilds and reapplies on every file change.
- **Links**: Tiltfile -> the Dockerfile of each build context, -> manifests, kustomizations and charts, -> other Tiltfiles through `load` and `include`. `docker_build` image names are `image` literals: the same name appears in the manifests.
- **Invisible**: anything computed (`listdir`, loops, variables, `os.getenv`), extensions loaded with `load('ext://...')`, `live_update` sync rules, and `local_resource` commands.
- **Story skeleton**: `tilt up` -> images are built from their contexts -> manifests are rendered and applied to a local cluster -> ports are forwarded -> a save triggers a rebuild or a live update of the running container.
- **Traps**: development only. It says which image name belongs to which folder, which is useful, and nothing about production.
