# Field guide: Compose

Assumes the Compose Specification (Docker Compose v2, `docker compose`). The legacy top-level `version:` key changes nothing here. Written from knowledge of the spec, not checked against a live doc.

## What the files mean

- **A compose file describes a stack, not a build.** Each key under `services:` is one container that runs. Files in one folder (`compose.yaml` plus `compose.override.yaml`, `docker-compose.prod.yml`) are layers of the same stack, merged at start: the survey lists them under runtime as one `compose-project` with every service name seen in any layer.
- **`build:` ties a service to code.** The `compose-project` detail `builds` gives the context folder, the Dockerfile and the `target` stage, and `manifests` lists the build manifests in that folder (`package.json`, `pyproject.toml`, `*.csproj`): that is the unit the service runs. A `builds` dependency points at the Dockerfile.
- **`image:` without `build:` is someone else's program.** When the image is a well-known store (postgres, redis, mysql, mongo, rabbitmq, kafka and the like) the survey lists it under runtime as `datastore` (`broker` for a queue or stream) with its engine, role and `proof: compose image`. A connection URL in `environment:` is a second proof of the same store, from the datastore pack: merge the two by host name. Model it as a store or outside service, never as code.
- **The service name is a host name.** Inside the stack `db:5432` and `redis://cache:6379` resolve by service name. The survey collects each as a `compose-service` literal: search the code and env values for it to find who talks to whom.
- **Top-level `volumes:` and `networks:`** are named storage and reachability. A named volume on a store is where the data lives. Services on no shared network cannot reach each other.

## Where execution starts

`docker compose up` starts every service without a `profiles:` entry, in `depends_on` order. Each container then runs its image's ENTRYPOINT/CMD, or the service's `command:`/`entrypoint:` if set, which replaces it. Nothing in a compose file is an entry point by itself: the entry points are inside the images.

## Links, visible and not

- Visible: `depends_on` (dependency rows, kind `depends_on`), `extends`, `build` to Dockerfile, `env_file`, `include`, bind-mounted files (references from the compose file to the file).
- `depends_on` is start order, not proof of a call. A call is proven by the service's code or by an env value naming the other service (`DATABASE_URL: postgres://db/...`).
- Invisible: anything read from `.env` (usually untracked) or the shell through `${NAME}`; values an override file changes; services reached through the host (`host.docker.internal`, a published port) and not by name; anchors and `<<:` merges, which the reader does not expand.

## Story skeleton

Person runs `compose up` -> stores start (volume mounted, healthcheck passes) -> one-shot jobs run (migrate, seed) -> the API starts and reads `DATABASE_URL` from `environment`/`env_file` -> the web or proxy service starts and publishes a port -> a browser calls the published port -> proxy -> API -> store.

## Traps

- A compose file is very often development only. Check for Kubernetes, Terraform or a deploy job before calling it the deployment.
- Published ports (`port` literals, host side) are what the outside reaches. Container ports alone are internal.
- One Dockerfile can back several services (`command:` differs: web, worker, scheduler). They are separate processes of one unit: one entity with several entry points, or sibling entities, not copies.
- `env` literals are names a service is given (`environment:` keys). `compose-variable` literals are names the compose file itself reads from the shell or `.env` (`${NAME}`): the operator must supply those.
- Override files repeat services. Do not count a service twice.
