# Field guide: Dockerfiles

Assumes current Dockerfile syntax (BuildKit, multi-stage builds). `Containerfile` (Podman, Buildah) is the same format. Written from knowledge of the format, not checked against a live doc.

## What the file means

- **One Dockerfile builds one image**, listed under runtime as `container-image`, with the Dockerfile as its path. `Dockerfile.worker` and `worker.dockerfile` are separate images named after the part that differs.
- **Stages.** Every `FROM` starts a stage. Only the **last** stage becomes the image, unless a build names another with `--target` (a compose `build.target`, a CI step). Earlier stages (`AS build`, `AS deps`) are throwaway toolchains: the survey lists each as `image-stage` under runtime, marks the final one, and puts `stages` and `final_stage` in the `container-image` detail.
- **Base images** are dependency rows of kind `base-image`. A base that is an earlier stage's name is not a dependency. `FROM scratch` and `FROM ${ARG}` are not listed.
- **`EXPOSE`** documents the port the process listens on. It publishes nothing. Collected as `port` literals, for the final stage only.
- **`ENV`** names are in the running container (`env` literals). **`ARG`** names exist only during the build (`build-arg`).

## Where execution starts

The container runs `ENTRYPOINT` with `CMD` as its arguments, or `CMD` alone. The `container-image` detail (`entrypoint`, `cmd`) holds the final stage's values with their lines: that is the real start. The `docker` pack reports every CMD and ENTRYPOINT line in the file as `container-start`, including ones in earlier stages and ones a later line overrides: trust that detail over the list. If the start is a shell script (`entrypoint.sh`), open it: it usually runs migrations and then `exec`s the real program, and that program's entry point is what the flow continues in.

## Links, visible and not

- Visible: `COPY`/`ADD` of single files that exist in the source become references (the entrypoint script, a config file, a lock file).
- Invisible: `COPY . .` and folder copies, which is how most code gets in; `COPY --from=stage`, which moves build output between stages; the build context when it is not the Dockerfile's folder (set by compose `build.context` or by the CI command), in which case paths are relative to that folder instead; `.dockerignore`, which removes files from the context; anything fetched by `RUN` (packages, `curl`).

## Story skeleton

CI or a person runs `docker build` -> build stage installs dependencies and compiles -> final stage copies the output from the build stage -> image is pushed to a registry -> an orchestrator (compose, Kubernetes, a cloud service) starts a container -> ENTRYPOINT script prepares (env, migrations) -> the application's own entry point runs and listens on the EXPOSEd port.

## Traps

- A Dockerfile is packaging, not architecture. Do not make an entity for the image separate from the program it holds: attach it to that unit as how it ships.
- `CMD` in a `HEALTHCHECK` line is a probe, not a start.
- A `dev` or `test` stage placed last makes that the default image. Check which `--target` CI and compose really use.
- The image name and registry are not in the Dockerfile. They are in the CI job or compose file that builds it.
