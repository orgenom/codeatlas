# Phase 6: Groups

Goal: the sets that cut across the tree. An entity has one parent but can be in several groups. The viewer shows each kind of group as a lens that can be switched on.

{{vocab.group_kinds}}

## Where to find them

- **`process`**: what runs together in one operating system process. From start-up code: which projects or packages one `main` loads. Two programs in one repository are two process groups.
- **`container`**, **`network`**, **`host`**: from compose files, deployment manifests and the survey's runtime list. A database in a compose file is a container whose member is the datastore.
- **`stack`**: what is started together. One repository often holds many deployables that come up in sets: a base compose file and overlays (`compose.yaml`, `compose.full.yaml`), compose profiles, a Helm chart's optional parts, a "minimal" and a "full" make target. Make one `stack` group per set a person can start, named as the repository names it, with the things that set adds as members. Give each an `order` (0 for the smallest) and say in its summary how it is started. Nest with `parent` only when one set cannot run without the other. This is how a reader sees which services exist in the small set-up and which arrive with the big one.
- **`layer`**: only when the code has layers it names and keeps to (routes, services, data). Give each an `order`, starting at 0 at the top. Layers are what the exploded view pulls apart.
- **`domain`**: a feature that runs through several packages ("recording", "in-house matches"). Only when the feature is real in the code, for example the same word names files in several layers.

## Rules

- A group needs `id`, `kind`, `name` and `members` (entity ids). Prefix the id with the kind and the source, so two codebases cannot collide: `process/desktop-daemon`.
- Members are the most specific entities that are wholly inside the group. A library loaded by two processes is a member of both.
- Add a `summary`, and a note when the boundary has a rule ("only this process touches the capture device").
- **A network, host or container shared with another codebase** is not yours to create. Record it in your notes: phase 7 makes it once.
- Do not invent groups to have some. No layers in a codebase without layers.

Write `50-<source>.groups.json`.

## Done when

Every process that the codebase starts is a group, anything the deployment files run is in a container or host group, and each set of things the repository can start on its own (a compose overlay, a profile, a tier) is a `stack`.
