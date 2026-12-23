# Phase 2: Skeleton

Goal: the entities of one codebase, as a tree. No links yet.

## Start from the scaffold

Three runs on the same code once drew three different maps: different ids, different
regions, different links. Most of that was never a judgement. Run this first:

```
{{cli}} scaffold <work> --source <id>
```

It writes `fragments/05-<id>.scaffold.json` from the survey and prints what it made:

- **Parts**: every build unit, every folder beside one, every top-level folder (when one of them holds most of the code, its own folders and largest files take its place), and every compose service that runs a stock image (a store or an outside service). Ids come from paths and are never yours to choose.
- **Inner parts**: inside each part, every folder with 3 or more code files (wrapper folders such as `src/main/java/...` are stepped through), and every folder of generated code (`origin: generated`, `role:schema`) whatever its size. This is the granularity: keep it.
- **Start modules**: the file each flow start is in, as a `module` (phase 4 starts its flow there).
- **Data**: a `table` per `CREATE TABLE` (`<store>/<schema>.<table>`), a topic per name a client reads with a default (`<broker>/<topic>`, linked `publishes`/`consumes`), and an `external_service` per address variable that points outside the stack (`LLM_BASE_URL=https://...`), named by the API key its service is given (`OPENAI_API_KEY` makes `openai`).
- **Kinds** from the product table: Postgres, Redis, Kafka and the like are `datastore` with `attrs.engine`; Grafana, Envoy and the like are `package`. Elsewhere the shape decides, here and at every assemble: an entity that claims files is a `module`, one that claims a folder is a `package`.
- **Roles**: one `role:*` tag where a rule settles it (a load generator is `role:tests`, a docs site `role:tooling`, static files with no code `role:storage`). Keep it unless the code says otherwise.
- **Regions**: `cluster` entities. Working regions are `<id>/zone-N`, grouped by their links; the edges are `<id>/people`, `<id>/outside`, `<id>/stores` and `<id>/tools`.
- **Links**, **landmarks** and **flow starts**: phases 3 and 4 use them.

Your part in this phase:

1. **Describe every region, and leave its name alone.** Repeat each region's id in your own fragment with a one-sentence `summary` of its job. Region names are the person's: the scaffold's placeholder, made from what is inside (`cart, checkout and 3 more`), stays until they name it with `{{cli}} regions <work> --name <id>=<name>`, and `assemble` writes those names over any a fragment gives. When you finish, list the regions with `{{cli}} regions <work>` in your report and suggest a two- or three-word name for each (`Ordering`, `Storefront`), so the person can pick.
2. **Write each part's** `summary` and `tech`. Keep the scaffold's `role:*` tag: `check` lists a changed role like a dropped part, and it needs a `why` note that starts with the part's id.
3. **Add nothing finer.** No inner packages, modules or interfaces beyond the scaffold's: its rule is the granularity two runs share, and flow steps go at its parts and modules. The one addition is an outside service the code calls that no variable names.

To overrule the scaffold, write the new value in your own fragment: any plain value you write (a `kind`, a `parent`, a `name`) replaces the scaffold's instead of clashing with it. To drop a part or a link, delete it from `05-<id>.scaffold.json`. Either way, add a `why` note to the repository entity whose text starts with the part's id and says why (`"shop/src/x: ..."`). `check` lists every change from the scaffold under its `scaffold` gate, and the ones with no such note. A change with no reason is the first thing that makes two runs differ.

### Regions

- **3 to 7 working regions** per repository, most of 3 or more parts. The scaffold's regions are 3 to 7; one of them may hold only 2 when it is the shared infrastructure everything calls or the parts nothing links to. Merge or split only where the code says the grouping is wrong (a `domain` group, a README section, a deploy unit).
- A part sits in exactly one region. The edges hold only their kind: `stores` holds datastores, `outside` outside services, `people` actors, `tools` CI, tests and tooling. A datastore only one working region uses sits inside that region instead (the scaffold puts it there): keep it there.
- A part that many others call (a collector, a feature-flag service) may have a region of its own: the scaffold gives it one.

## What becomes an entity

Work from the survey's build units and folder table, then open code to confirm.

| You find | Entity kind | Notes |
|---|---|---|
| A project, assembly, installable package, or a layer folder (`routes/`, `services/`) | `package` | Prefer real build units over folders. A folder is a package only if the code treats it as a unit. One package may account for several sibling folders that do one job together. |
| One file that carries meaning on its own: where a program starts, a coordinator, a schema | `module` | At `package` depth, only these. Do not list every file. |
| A database, cache, queue, bucket, or a folder of files the program owns | `datastore` | Parent is the repository, or the system if several codebases share it. A local store (a settings file, an embedded SQLite file, a folder of saves in the user's profile) is a `datastore` too, under the repository of the program that owns it: cite the lines that build its path or open it. |
| Something outside the codebase that it talks to: a web API, a chat service, an identity provider | `external_service` | Give it `"origin": "external"`. One entity per service, not per call. With more than a few, put them under a `cluster`. If another codebase might use the same service, say so in your notes: phase 7 merges them. |
| A surface others call: a REST API, an IPC pipe, a CLI, a message topic | `interface` | An interface is always an entry point. |
| A file-like product: an API contract, an installer, a container image, generated docs | `artifact` | |
| CI workflows, build scripts | `package` tagged `ci` or `tooling` | One entity for the lot is usually right. |
| Tests | `package` tagged `tests` | One per test project. |

## Rules

- **Ids**: write the scaffold's ids for its parts. For your own entities write any readable id: `assemble` renames it to one made from its path (`<id>/<folder>`, a store by its engine, an interface by its protocol) and every reference follows, so two runs give the same id to the same thing. In later fragments keep using the ids you wrote: the renamed ids exist only in the assembled atlas (`assemble` prints each rename).
- **Every entity has** `id`, `kind`, `name`, `parent`, a one-sentence `summary`, `tech`, and `source`.
- **`source` is what the entity accounts for**: a folder, a file or a glob, relative to the source root. Coverage is measured from it, so between them the entities should account for every file that is not ignored. A folder reference covers everything beneath it.
- **Things with no files of their own** (an interface, a built artifact, a datastore): cite the lines that define them, such as the port in a compose file, the route table, the build step. A `source` with `lines` is a citation: it does not make the file theirs, so the code around those lines still needs its own entity. An `external_service` and an `actor` need no `source`.
- **The repository entity already exists** from phase 1. Complete it here by repeating its `id` with a `summary` and `source` (its root files: manifests, solution file, top-level configuration).
- **`source` may overlap.** A module's file can sit inside its parent package's folder. Coverage counts a file once.
- **At most 12 children under one parent.** If a level is busier, either group siblings under a `cluster` entity (a grouping with no code of its own) or ask whether some are really one thing.
- **`origin`**: `generated` for code a tool writes, `vendored` for copied-in third-party code, `external` for things outside. Leave it off for hand-written code.
- **Tags** with a meaning: `entry-point`, `minor-entry`, `hub`, `tests`, `tooling`, `ci`, `standalone`, and one `role:*` tag on each `package` and `module` from the role list in {{reference}} (use `role:none` when nothing fits or two fit equally). Tag a `hub` only when many things really do route through it. Leave `entry-point` and `minor-entry` for phase 4.
- **Canonical `attrs`:** on `datastore` and `broker` entities set `attrs.engine` (OTel spelling: `postgresql`, `mongodb`, `sqlserver`, `redis`, `kafka`, ...) and `attrs.family`; on `interface` entities set `attrs.protocol` (`http`, `grpc`, `graphql`, `cli`, `mcp`, ...). Run `{{cli}} propose <work>` to see Tier-0 candidates for stores, tables, roles, and splits before writing fragments by hand.
- **Do not set** `visual`, `metrics.loc` or coordinates. Line counts are added from the survey when the atlas is assembled.
- **`layout.importance`** (0 to 1): the scaffold sets it to 1 on its landmarks, the front door and the two parts most others call. Keep them. Leave the rest alone.

## What later phases will want

Phase 3 links entities and gives the links ids. Phase 4 wants each entry point to be an entity of its own, so where a program starts in one file inside a package, make that file a `module` now.

## How to look

Open each build unit's manifest and its top-level files. For each folder in the survey's table, read enough to say what it is for in one sentence. If you cannot, read more: a vague summary ("handles various things") is a sign you have not understood it.

Write `10-<source>.entities.json`:

```json
{ "entities": [
  { "id": "api/routes", "kind": "package", "name": "routes", "parent": "api",
    "summary": "One router per resource. Decodes requests and calls a service.",
    "tech": ["python", "fastapi"],
    "source": [ { "source": "api", "path": "src/app/routes" } ] }
] }
```

## Done when

Every folder in the survey's table is accounted for by an entity or by `ignore`, every region has a summary, and no parent has more than 12 children.
