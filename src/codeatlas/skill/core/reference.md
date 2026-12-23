# Reference

Look names up here. An unknown field or kind is an error, so do not guess.

## Fragment

A JSON object with any of: `sources`, `entities`, `relationships`, `groups`, `flows`, `stories`, `constraints`, and rarely `styles`, `meta`, `layout`. Merged by id across files: entities, groups, flows, stories and sources by `id`, and a relationship by its `id` (or by kind and both ends if it has none). An entry may be partial: only the `id` and the fields being added, for example an entity's notes, a group's extra `members`, or a relationship's notes. Lists are joined, a plain value must agree, and nothing can be deleted or renamed by a later fragment: edit the fragment that holds it. Do not write `atlas_version`, `metric_defs` or `metrics.loc`: assembling adds them.

## Source reference

Used in an entity's `source` and in every `evidence` list.

```json
{ "source": "<source id>", "path": "src/app/main.py", "lines": [10, 24], "note": "optional" }
```

`path` is relative to the source root, with forward slashes: a file, a folder, or a glob (`*`, `**`). `lines` is 1-based, inclusive, and only allowed with a single file.

In a fragment you may leave `lines` out and say what to find. Assembling replaces it with `lines`:

```json
{ "source": "<source id>", "path": "src/app/main.py", "find": "def add_todo(" }
{ "source": "<source id>", "path": "src/app/main.py", "find": "def add_todo(", "until": "return todo" }
```

| Key | |
|---|---|
| `find` | A phrase copied from the first line you mean. Differences in spaces and line breaks are ignored. It must appear exactly once, or assembling stops and lists where it appears. |
| `until` | A later phrase. The range ends on its line. Without it the range is the lines `find` spans. |
| `after` | An earlier phrase. Only matches after it count. Use it when `find` appears more than once. |
| `nth` | Take this match, counting from 1. The last resort. |

To check a phrase before writing it: `{{cli}} cite <path> "<phrase>" --source <id> --work <work>`.

## Source

An entry in `00-sources.json`: `id`, `name`, `ignore` (globs left out of counts and coverage), `include` (globs counted although git or a built-in rule left them out), `depth`, `commands` (`does`, `cmd`, optional `cwd` and `note`), `needs` (tools with versions), `links` (`kind`, `url`, `label`).

Do not write `teams`, `owner_rules` or an entity's `owners`: `assemble` reads them from CODEOWNERS and `.codeatlas/team.toml`. An entity or group may carry `links` you read in the repository (docs, design files, dashboards, runbooks): `{"kind": "docs", "url": "...", "label": "..."}`.

## Entity

| Field | |
|---|---|
| `id`, `kind`, `name` | Required. Id pattern: lowercase letters, digits, `.`, `_`, `/`, `-`. |
| `parent` | The containing entity's id. |
| `summary` | One sentence, 160 characters. |
| `notes` | `[{ "aspect", "text", "evidence": [source references] }]` |
| `origin` | `authored` (default), `generated`, `vendored`, `external`. |
| `tech` | Language first, then runtime and frameworks: `["python", "fastapi"]`. |
| `tags` | See below. |
| `source` | Source references saying what the entity accounts for. May name more than one source. For a system, cite each source root (`"path": "."`). |
| `layout` | `{ "importance": 0..1, "order": n, "rows": n, "near": ["id"], "arrangement": "row" }`. Leave `arrangement` unset unless overruling assemble's `archetype`. |
| `attrs` | Extra facts and canonical optional metadata: `trigger` (`person`, `request`, `timer`, `event`, `pipeline`, `lifecycle`), `schedule`, `engine` (OTel store/broker name), `family`, `protocol`, `provider`. |
| `x-prov` | Tier-0/1 provenance map written by `codeatlas propose`, `enrich`, and `lazy apply`. |
| `child_atlas` | `{ "href": "other.atlas.json" }` |
| `stage` | `experimental`, `production` or `deprecated`. Write it only where the code says so (a deprecation marker, a feature flag, a README); otherwise propose it in phase 6c. |

### Entity kinds

{{vocab.entity_kinds}}

### Tags with a meaning

{{vocab.tags}}

Other tags are allowed and searchable.

## Team proposals (phase 6c)

`<work>/team/<source>.proposed.toml` takes the same tables as `.codeatlas/team.toml`: `[[team]]`, `[[owner]]`, `[[link]]`, `[[command]]`, `[[home]]` (`id`, `for`, `aliases`, `where`, `name`, `formats`, `limits`, `summary`, `example`, `recipe`, `owner`), `[[term]]` (`term`, `means`, `aliases`, `maps`), `[[decision]]` (`id`, `affects`, or `title` for one no record holds), `[[guide]]` (`id`, `kind` tour or recipe, `name`, `for`, `[[guide.beats]]` of kind `stop` or `edit`; `show` takes `find` like any source reference) and `[[entity]]` (`id`, `stage`, `tags`). Everything in it stays `proposed` until a person copies it into `team.toml`.

## Relationship

`kind`, `from`, `to` are required. Also `id` (needed if a flow uses it), `label`, `summary`, `notes`, `evidence`, `tags`, `weight`.

{{#on_demand}}
{{vocab.relationship_kinds}}
{{/on_demand}}
{{^on_demand}}
The kinds and their direction are in Phase 3: Links.
{{/on_demand}}

## Group

`id`, `kind`, `name`, `members` are required. Also `parent` (a group), `order`, `summary`, `notes`.

{{#on_demand}}
{{vocab.group_kinds}}
{{/on_demand}}
{{^on_demand}}
The kinds are in Phase 6: Groups.
{{/on_demand}}

## Flow

`id`, `name`, `trigger`, `steps` are required. Also `summary`, `tags`.

A step: `at` (entity id, required), `caption` (required, 120 characters), `via` (relationship id), `condition`, `notes`, `evidence`, `carries` (what moves, 40 characters), `why` (why the journey comes here next, 120 characters), `state` (`{ "to": <state id>, "of": <entity id> }`).

A flow may also have `forks` (`flow`, `after`, `when`) and `rejoins` (`flow`, `at`). An entity may have a `lifecycle` (`of`, `states`, `transitions`), and a fragment may hold `constraints`. Phase 6b explains all of these.

## Story

`id`, `name`, `actor`, `beats` are required. Also `summary`, `tags`.

{{#on_demand}}
A beat has a `kind`, and any beat may carry a `caption` (120 characters) and `notes`:

| Kind | Fields | Means |
|---|---|---|
| `flow` | `flow` (flow id) | That flow plays from start to end. |
| `moment` | `caption` (required), `at` (entity id) | Something outside the code: a person plays, waits, decides. |
| `repeat` | `label`, `beats`, `times` | The beats inside happen again and again. `label` says what one pass is. |
| `choice` | `branches`: each `when` and `beats` | Exactly one branch is taken. A branch with no beats means nothing more happens. |
| `together` | `tracks`: each `label` and `beats` | Every track runs, at the same time. |
{{/on_demand}}
{{^on_demand}}
The beat kinds and their fields are in Phase 7b: Stories. Any beat may carry a `caption` (120 characters) and `notes`.
{{/on_demand}}

## Note aspects

{{#on_demand}}
{{vocab.aspects}}
{{/on_demand}}
{{^on_demand}}
The aspects are in Phase 5: Notes.
{{/on_demand}}

## Commands

| Command | Does |
|---|---|
| `{{cli}} init <work> --title T --root <id>=<folder> [--from <old atlas>]` | Creates the work folder and surveys each source. `--from` runs an earlier atlas again (phase 1, Running again). |
| `{{cli}} survey <work> [--source <id>]` | Prints the measured facts. Long lists are summarised. `--section <name> --under <folder> --kind <kind> --full` prints the rest. |
| `{{cli}} scaffold <work> [--source <id>] [--force]` | Writes `fragments/05-<source>.scaffold.json` and `<work>/scaffold.json`: the parts, ids, kinds, links, regions, landmarks and flow starts a script can settle (phase 2). `--force` writes it again over your edits. |
| `{{cli}} regions <work> [--name <id>=<name> ...]` | Lists the scaffold's regions with their members and names. `--name` is the person's: it saves a region's name in `<work>/regions.json`, `assemble` writes it over any fragment's, and later runs (and `init --previous`) keep it for the region with most of the same members. |
| `{{cli}} propose <work> [--only <name>]` | Runs deterministic Tier-0 proposers (splits, stores, tables, interfaces, triggers, jobs, roles, links, providers) and writes `<work>/proposed.json`. |
| `{{cli}} enrich <target> [--work <work>] [--write]` | Deterministically fills missing `role:*` tags and canonical `attrs` (`trigger`, `engine`, `family`, `protocol`) with `x-prov` provenance. |
| `{{cli}} guide [<name>]` | Prints the field guide for an ecosystem the survey found, or lists them. |
| `{{cli}} refs <work> [--source <id>] [--include-linked] [--format json]` | Imports, loads and signals between files, lifted onto your entities as candidate links. `--format json` prints the candidates and the unowned files as one JSON object, for a script. |
| `{{cli}} edges <work> --expect <file>` | Compares your links with a map the repository keeps itself, written as `from -> to` lines (phase 3). |
| `{{cli}} cite <path> "<phrase>" --source <id> --work <work>` | Finds the lines of a phrase. |
| `{{cli}} cite-migrate <work> --from <old atlas> [--write]` | Moves line citations in your fragments to where their text is now. |
| `{{cli}} outline <work or atlas>` | Prints every id as a tree, with links and flows. |
| `{{cli}} assemble <work> -o <file> [--source <id>] [--keep-ids]` | Merges fragments into an atlas. Ids are made from paths (`canonical`, the default set by `init --ids`): write any id you like, it is renamed and every reference to it follows. `--source` builds one codebase alone; `--keep-ids` keeps path-matched ids from an earlier atlas. |
| `{{cli}} check <file> --work <work>` | Says which gates are open and lists findings. |
| `{{cli}} repeat <atlas> <atlas> [...]` | How alike atlases of the same code are, part by part, matched by the files they claim and not by id: parts, ids, kinds, roles, nesting, regions, links, flow starts, landmarks. |
| `{{cli}} score <file>` | Prints how much the atlas says, family by family, without an expectations file: half structure (roles, triggers, stores, interfaces, regions), half explanation (notes, flows, stories). |
| `{{cli}} team who <file> <path or id>` | Says which team owns a path or entity, how to reach them, and which line decided it. |
| `{{cli}} health <file>` | Lists dependency loops, links against the layers, and broken constraints. `check` runs the same as its `health` gate. |
| `{{cli}} history <file> --work <work>` | Mines `git log` into `<name>.overlay.json` beside the atlas: hotspots, and things that change together. Skips sources not in git. |
| `{{cli}} team scan <work>` | Lists what phase 6c starts from: home candidates, words, decision records, tours, asset sets, recipe candidates, unowned entities, hints. |
| `{{cli}} team diff <source folder> --work <work>` | Shows what your proposals add to `team.toml`. |
| `{{cli}} ask <file> "<question>"` | Answers a plain question from the atlas (what uses X, how does X work, what breaks if X goes down). Ask it two or three a newcomer would, to see what the atlas still leaves out. |
| `{{cli}} homes check <file>` | Lists files outside an agreed home. |
| `{{cli}} view <file> --work <work>` | Opens the 3D viewer. |
