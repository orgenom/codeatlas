# Atlas format 0.2

An atlas is one JSON document. This page lists every field.
The machine-readable version is [`schema/atlas/v0.2/atlas.schema.json`](../schema/atlas/v0.2/atlas.schema.json), and a complete worked example is [`examples/tiny/tiny.atlas.json`](../examples/tiny/tiny.atlas.json).

Rules that hold everywhere:

- Objects are closed. An unknown field is an error, so a typo is caught. The exception is a file from a later patch of the format: see [Versioning](#versioning).
- Any key starting with `x-` is allowed anywhere and ignored by readers.
- Ids are lowercase path-like slugs: `^[a-z0-9][a-z0-9._/-]*$`. Keep them stable between runs.
- Names from the vocabulary (kinds, aspects, shapes) are plain for core and `pack:name` for a pack.

## Top level

| Field | Required | Meaning |
|---|---|---|
| `atlas_version` | yes | Semver of the format, currently `0.2.1`. Files saying `0.1.x` still read. See [Versioning](#versioning). |
| `meta` | yes | `title` (required), `description`, `generated_at`, `generator` (`name`, `version`, `model`, `profile`). |
| `entities` | yes, at least one | The things in the scene. |
| `$schema` | no | URL of the JSON Schema. |
| `extensions` | no | Packs the atlas uses: `[{ "pack": "core", "version": "0.1" }]`. |
| `sources` | no | The roots of code the atlas describes. |
| `relationships` | no | Directed links between entities. |
| `groups` | no | Sets of entities that cut across the tree. |
| `flows` | no | Behaviour as step-through scenarios. |
| `stories` | no | End-to-end scenarios composed from flows, with repeats and choices. |
| `constraints` | no | Rules about what may depend on what, checked by `codeatlas health`. |
| `teams` | no | Who looks after the code, and how to reach them. Read from CODEOWNERS and `.codeatlas/team.toml`; see [team knowledge](team.md). |
| `owner_rules` | no | The ownership rules that were read, in order, with the file and line of each. Written by tools. |
| `homes` | no | Where each kind of thing goes and how it is named, with measured `health`. See [team knowledge](team.md#homes-where-a-new-thing-goes). |
| `terms` | no | The team's words: `term`, `means`, `aliases`, `maps` (entities or groups it names), `status`. |
| `lenses` | no | Role views of the team's own, each `from` a pack lens. See Lens. |
| `guides` | no | Tours and recipes: `id`, `kind` (`tour` or `recipe`), `name`, `for` (lens ids), `beats` (`stop` and `edit`, see Story), `status`. |
| `decisions` | no | Decision records: `id`, `title`, `status`, `date`, `file`, `affects`, `superseded_by`. |
| `metric_defs` | no | Label and unit for each metric name. |
| `styles` | no | Rules that map facts to looks. |
| `layout` | no | Scene-level layout hints. |
| `theme` | no | `name`, and `tokens` overriding theme colours with hex values. |

The smallest valid atlas:

```json
{ "atlas_version": "0.2.1", "meta": { "title": "Mine" },
  "entities": [ { "id": "app", "kind": "repository", "name": "app" } ] }
```

## Source

| Field | Meaning |
|---|---|
| `id` | Referenced by every source reference. |
| `kind` | `git` (default) or `dir`. |
| `name`, `url` | Display name and public home. |
| `revision` | The commit that line ranges are pinned to. |
| `url_template` | Link template using `{url}`, `{revision}`, `{path}`, `{start}`, `{end}`. |
| `ignore` | Globs left out of coverage. Common build and cache folders are always ignored. |
| `depth` | The deepest entity kind the explorer went to in this source. |
| `commands` | The run-it card: `does` (setup, build, test, run, lint, deploy...), `cmd`, `cwd`, `note`. |
| `needs` | Tools it needs, with versions. |
| `links` | `kind`, `url`, `label`: docs, design files, runbooks, dashboards, boards, chat. Entities and groups have `links` too. |

Local paths never go in an atlas. Tools take `--root <id>=<path>` instead.

## Source reference

Used as `source` on entities and `evidence` on notes, relationships and flow steps.

| Field | Meaning |
|---|---|
| `source` | A source id. |
| `path` | POSIX path relative to the source root: a file, a directory or a glob (`*`, `?`, `**`). |
| `lines` | `[start, end]`, 1-based and inclusive. Only with a single file. |
| `note` | What the reference shows. |

## Note

| Field | Meaning |
|---|---|
| `aspect` | `why`, `how`, `when`, `rule`, `risk` or `history`. Packs can add more. |
| `text` | One statement, up to 240 characters. |
| `evidence` | Source references. A note without any is treated as inferred. |

## Entity

| Field | Meaning |
|---|---|
| `id`, `kind`, `name` | Required. Name budget: 40 characters. |
| `summary` | What it is, in one sentence. Budget: 160 characters. |
| `notes` | The explanations. |
| `parent` | Containment. Gives exactly one tree, which is what level of detail walks. |
| `origin` | `authored` (default), `generated`, `vendored` or `external`. |
| `tech` | Language, runtime and framework tags. |
| `tags` | Free tags. `entry-point` marks where work enters: lint expects a flow through the entity, and every flow to start at one. |
| `metrics` | Named numbers. Bindings read sizes from here. |
| `attrs` | Free-form bag. Never validated. |
| `source` | Where it lives. Also what coverage is measured from. |
| `visual` | Per-entity look. See Visual. |
| `layout` | `arrangement` (`grid`, `ring`, `row`, `layers`, `free`) for its children, `archetype` (`flow`, `block`, `bands`, `strip`, `grid`, written by `assemble`), `order`, `rows`, `importance` (0 to 1), `near`. |
| `child_atlas` | `{ "href": "other.atlas.json" }`, a complete atlas loaded when the entity is opened. |
| `lifecycle` | The states something this entity keeps moves through. See Lifecycle. |
| `runtime` | Names it goes by when running, so live data can find it: `service`, `routes`, `loggers`, `functions`, `spans` (globs), `attributes`, and for an outside service `hosts` (globs over `server.address`). See [live.md](live-reference.md#runtime-hints-in-the-atlas). |
| `owners` | `team`, `share`, `origin`: who looks after it. Written by `codeatlas assemble` and `codeatlas team apply`, never by hand. |
| `links` | `kind`, `url`, `label`: docs, design files, runbooks, dashboards. |
| `stage` | `experimental`, `production` or `deprecated`. Sensitivity is tags: `secret`, `payment`, `pii`, `public-api`, `user-text`, `telemetry`. |

## Relationship

| Field | Meaning |
|---|---|
| `kind`, `from`, `to` | Required. Both ends are entity ids. |
| `id` | Only needed when a flow step refers to the relationship. |
| `label`, `summary`, `notes` | Text, with the same budgets as entities. |
| `directed` | Defaults to true. |
| `weight`, `metrics`, `tags`, `attrs` | Facts for styling and for the detail panel. |
| `evidence` | Source references. |
| `visual` | A connector shape and params. |

Write each relationship once, at the most precise level known. A viewer draws it between the nearest visible ancestors of its ends and bundles duplicates, so coarser views need no extra edges.

## Group

| Field | Meaning |
|---|---|
| `id`, `kind`, `name` | Required. Kinds: `process`, `container`, `network`, `host`, `layer`, `domain`. |
| `members` | Entity ids. Groups may overlap. |
| `parent` | Another group. |
| `order` | Position among siblings. Ordered `layer` groups are what an exploded view pulls apart. |
| `summary`, `notes`, `tags`, `metrics`, `attrs` | As on entities. |
| `visual` | An enclosure shape and params. |

## Flow

| Field | Meaning |
|---|---|
| `id`, `name` | Required. |
| `trigger` | Required. What sets it off. |
| `summary` | Why this scenario matters. |
| `steps` | Required, in order. |

A step has `at` (the entity it happens in), optionally `via` (the id of the relationship it arrives by, which must touch `at` or something containing it), a `caption` of up to 120 characters, and optionally `condition`, `notes` and `evidence`.
A step after the first may say `why` the journey comes here next, in up to 120 characters; playback shows it while it travels to the step, before the caption.
A step may say what it is for: `asks`, the thing wanted from this place ("the product list"), and `gives`, what comes back or is left done ("every product"), each a noun phrase of up to 40 characters. A story told as scenes shows them as a question and an answer at the part; a step with neither only passes the work along and is played thin and fast.
A step may also say what moves, `carries` (a noun phrase of up to 40 characters), and the state it leaves something in, `state: { "to": <state id>, "of": <entity id> }`. `of` defaults to the step's own entity or the nearest ancestor with a lifecycle.

Steps are a straight line. Write a branch as a second flow that says where it leaves the first:

| Field | Meaning |
|---|---|
| `forks` | `{ "flow": <id>, "after": <step number>, "when": <condition> }`. The two flows are the same journey up to and including that step. The branch's own steps follow it and do not repeat the shared ones. |
| `rejoins` | `{ "flow": <id>, "at": <step number> }`. Where the branch runs back into a flow and carries on. |

## Lifecycle

A state machine on the entity whose code decides the moves.

```json
"lifecycle": {
  "of": "a to-do",
  "states": [ { "id": "received", "name": "Received", "initial": true },
              { "id": "saved", "name": "Saved", "final": true } ],
  "transitions": [ { "from": "received", "to": "saved", "trigger": "The store commits the insert.",
                     "guard": "The title has text.", "evidence": [ ... ] } ]
}
```

At least two states, with unique ids. A transition's `from` and `to` must be states of the same lifecycle. `trigger` is what causes the move and `guard` a condition that must also hold.

## Constraint

A rule the code is meant to keep, in a form a program can check.

| Field | Meaning |
|---|---|
| `id`, `text` | Required. The rule in one sentence. |
| `forbid_from`, `forbid_to` | Required selectors. No relationship may run from something matching the first to something matching the second. |
| `kinds` | Relationship kinds the rule covers. Empty means all. |
| `except` | Links the rule allows on purpose. Each has `why` (required) and at least one of `relationship` (a relationship id), `from` and `to` (selectors), which combine with AND, and may have `evidence`. |
| `evidence` | Where the rule is written down: an architecture doc, a lint config. |
| `notes` | Notes on the rule itself. |

A selector has at least one of `entity`, `group`, `kind`, `tag`, and matches an entity or anything inside one that matches. `codeatlas health` lists the relationships that break a rule and that no `except` entry allows, and the viewer colours them.

```json
{ "id": "ui-no-data", "text": "The UI never reaches the data layer.",
  "forbid_from": { "group": "layer/ui" }, "forbid_to": { "group": "layer/data" },
  "except": [ { "relationship": "ui/menu-calls-save", "why": "The save button is the sanctioned way in.",
                "evidence": [ { "source": "app", "path": "docs/ARCHITECTURE.md", "lines": [40, 42] } ] } ],
  "evidence": [ { "source": "app", "path": "docs/ARCHITECTURE.md", "lines": [31, 38] } ] }
```

## Overlay file

Facts that change faster than the code's structure live beside the atlas, not in it. `codeatlas history` writes `<name>.overlay.json`:

```json
{ "overlay_version": "0.1.0", "kind": "history", "atlas": "tinytodo", "generated_at": "2026-12-12T09:30:00+00:00",
  "revisions": { "tinytodo": "4f2a9c1" }, "commits": { "tinytodo": 412 },
  "metric_defs": { "churn": { "label": "Commits", "unit": "commits" } },
  "entities": { "app/api": { "metrics": { "churn": 31, "authors": 4, "age_days": 12, "hotspot": 0.8 } } },
  "couplings": [ { "a": "app/api", "b": "app/store", "shared": 9, "degree": 0.6, "linked": true } ] }
```

| Field | Meaning |
|---|---|
| `overlay_version` | Required. The overlay format, versioned apart from the atlas. Readers refuse a minor version they do not know. |
| `kind` | Required. What wrote it: `history`, or `runtime` for a live snapshot. |
| `atlas`, `generated_at` | The atlas title it was measured for, and when. |
| `metric_defs` | Label, unit and description for each metric in `entities`, as in the atlas. |
| `entities` | Facts per entity id. Today only `metrics`: numbers by name. |
| `revisions`, `commits` | History: the commit each source was read at, and how many commits were read, by source id. |
| `couplings` | History: pairs that keep changing in the same commits. `shared` is how many commits touched both, `degree` the share of the rarer one's commits that also touched the other (0 to 1), and `linked` whether the atlas has a relationship between the two. |
| `window` | Runtime: the `start` and `end` of the window the numbers sum, in seconds since 1970. |
| `sources`, `errors` | Runtime: each live source that was read, with its adapter and status, and the ones that could not be read. |
| `live` | Runtime: the live map's own state for the window (per-entity sums under `entities`, traffic between entities under `edges`, `issues`, `revisions`), drawn by the viewer's live layer. Entity ids in it are checked like the rest; its other keys follow the live layer. |

The source of truth is the pydantic model in `src/codeatlas/model/overlay.py`. `codeatlas schema export` writes its JSON Schema to `schema/overlay/v0.1/overlay.schema.json` beside the atlas's, and `npm run gen` copies it into the viewer with generated types.
`codeatlas validate` checks any file named `*.overlay.json` or `*.runtime.json` (or any file with `--overlay`) against it. An entity id the atlas does not have is a warning (W701), checked against the atlas beside the overlay or the one named with `--atlas`.

The viewer loads the overlay when it is there and checks it against the same schema. One that does not fit, or is of a format the viewer does not read, is left out and listed with the atlas's own problems: the map is drawn as if there were none. Its metrics behave like any other metric (colour, height, filter), and each coupling is drawn as an arc. Regenerate it whenever you like: the atlas does not change.

### Adding a kind of overlay

Runtime traces, test coverage and ownership are the obvious next ones. Every section of an overlay is optional, so each producer writes only what it measured.

- **A number per entity** (line coverage, error rate, open issues) needs no new section. Put it in `entities.<id>.metrics`, describe it in `metric_defs`, and set `kind` to what wrote it. The viewer offers it for colour, height, base and the filter at once.
- **Anything else** (calls observed at run time, the owners of each part) is a new optional field: a section on `Overlay`, or a fact on `EntityFacts`, with its own model and an empty default. Declare a field that holds an entity id with `entity_ref(...)`, or a map keyed by entity ids with `entity_keys(...)`. That mark is written into the schema as `x-entity-ref`, so the validator and the viewer both check those ids against the atlas with no other change.
- Raise the patch of `overlay_version`, run `codeatlas schema export` and `npm run gen`, and teach the viewer to draw the new section (a layer, see [Extending](extending.md#a-layer-and-what-its-parts-say)).

`codeatlas live snapshot` writes `<name>.runtime.json` through the same model, with `kind: "runtime"`: live rate, errors, p95, logs and fill level per entity, the window it covers, and under `live` the whole live state for the panel. See [live.md](live.md#snapshots).

### History and code overlays

Every overlay file is named `<name>.<kind>.overlay.json` (plain `<name>.overlay.json` for history) and the viewer loads all of them. A later file wins for the same metric. The fields history and code add:

| Field | Meaning |
|---|---|
| `metric_defs` | Like the atlas's own. `better` is `low` or `high`, so colour runs calm to warm the right way. `kind` is `count`, `ratio`, `duration` or `date`. `source` says where the number came from (`git`, `code`, `derived`). A def with a `formula` and no values is worked out in the viewer from other metrics, for example `churn * log2(complexity + 2)`. Formulas take `+ - * /`, brackets, numbers and `log2 log10 ln sqrt abs min max`. A missing input gives no value, and a formula that does not parse is ignored. |
| `fact_defs`, `entities.*.facts` | Values that are words, such as `owner` (who made most of the commits). They colour like `kind` does, except facts whose values are people: one whose name or label says author, committer, email, person, user, login, maintainer, reviewer or assignee is never offered to colour, size or filter the map (responsibility, not surveillance; colour by Team instead). `--counts-only` leaves names out. |
| `timeline` | `dates` (ISO, oldest first, the last is now) and `commits` per bucket. Weeks for a history under four months, then months, then quarters, at most 80 stops. |
| `entities.*.series` | One list per metric, a value per timeline date, so the scrubber can show the number as it stood then. `null` where it was not there yet. `loc` is worked out backwards from today's lines and git's line counts. |
| `entities.*.born` | The first commit that touched it. Before that date it is glass. Missing when it is as old as the log. |
| `couplings.*.since` | The first commit the pair shared. |
| `files`, `entities.*.files` | Code: how many files were measured per source, and the files an entity owns directly with their symbols. |

`codeatlas metrics` writes `<name>.metrics.overlay.json` with `kind: "code"`, read from the files under each `--root`. Per entity, counting everything inside it: `files`, `loc` (non-blank lines), `complexity` (branches: `if`, loops, `case`, `catch`, `&&`, `||`, `?`), `todos` (TODO, FIXME, HACK, XXX), `symbols` and `public`, `test_files` and `test_share` (by path), and `density` (branches per 100 lines). An entity that owns files directly lists up to 80 of them under `files`, each with its symbols (name, kind, first and last line, public), which the X-ray stacks. Symbols are found with a line pattern per language (Python, TypeScript and JavaScript and their component files, C#, Go, Rust, GDScript, Java and Kotlin), not a parser, so an odd declaration can be missed. Run it before `codeatlas history` so history can size the past.

```
codeatlas metrics app.atlas.json --root app=../app
codeatlas history app.atlas.json --root app=../app
```

## Story

A story is what someone lives through end to end, composed from flows. A flow is one straight path, a story puts flows in order, repeats them and forks.

| Field | Meaning |
|---|---|
| `id`, `name` | Required. |
| `actor` | Required. Who lives through it. |
| `summary` | Why this scenario matters. |
| `beats` | Required, in order. A tree: some beats hold beats. |

Every beat has a `kind` and may carry a `caption` (up to 120 characters) and `notes`.

| Kind | Fields | Meaning |
|---|---|---|
| `flow` | `flow` | The flow with that id plays from its first step to its last. |
| `moment` | `caption` (required), `at` | Something outside the code. `at` is the entity it happens at, if any. |
| `repeat` | `label`, `beats`, `times` | The beats inside happen again and again. `label` names one pass, `times` is a typical count for playback. |
| `choice` | `branches` (two or more, each `when` and `beats`) | Exactly one branch is taken. A branch may be empty. |
| `together` | `tracks` (two or more, each `label` and `beats`) | Every track runs at the same time. |
| `stop` | `at` (required), `caption`, `show` | Guides only: stand at an entity and read, optionally a source reference. |
| `edit` | `caption` (required), `at`, `home`, `path`, `show` | Guides only: a change to make, where (an entity, a home or a path) and the line to look at. |

```json
{ "id": "todo/planning", "name": "A user plans their week", "actor": "a user",
  "beats": [
    { "kind": "repeat", "label": "once per to-do", "beats": [
      { "kind": "moment", "caption": "The user types a to-do." },
      { "kind": "flow", "flow": "add-todo" }
    ] },
    { "kind": "flow", "flow": "contract-change" }
  ] }
```

## Lens

A starting view for a role. Packs ship lenses in `lenses/*.lens.json`; an atlas adds its own.

| Field | Meaning |
|---|---|
| `id`, `name` | Required. |
| `from` | A pack lens this one starts from. Fields given here replace its. |
| `summary` | Who it is for, one sentence. |
| `labels` | `code` or `plain` (plain uses the team's terms where they map). |
| `colour`, `height` | A facet: `owner`, `tests`, `sensitivity`, `notes`, `stage`... |
| `show`, `hide` | Layers to turn on or off: `homes`, `health`, `history`, `decisions`, ... |
| `filter`, `depth`, `start` | A filter (as in the filter bar), how many levels to open, and an entity to start at. |
| `questions` | The questions this role asks first, in `ask` forms. |
| `panels` | Panel sections to put first. |

## Visual and styles

A look is resolved in three layers, later wins: the kind's default shape, the `styles` rules in order, then the thing's own `visual`.
Rules merge by param.

```json
{ "applies_to": "entities",
  "match": { "kind": "module", "origin": "generated" },
  "visual": { "shape": "block",
              "params": { "height": { "bind": "metrics.loc", "scale": "log", "range": [0.5, 6] },
                          "surface": "hologram" } } }
```

- `applies_to` is `entities` (default), `relationships` or `groups`.
- `match` fields combine with AND, and a list inside a field means any of them. Entities match on `kind`, `origin`, `tags`, `tech`, `group` and `source`. Relationships and groups match on `kind` and `tags`.
- A param value is a literal or a binding. A binding has `bind` (`metrics.<name>`, `tech.<n>`, `tags.<n>`, `attrs.<key>`, `kind` or `origin`), `scale` (`linear`, `log`, `sqrt`, `categorical`), and optional `range` and `domain`.
- Numeric params take a numeric scale over a metric. Colour params take `categorical`, or a numeric scale with a two-colour range.
- Colours are `#rgb`, `#rrggbb` or a theme token.
- On an entity, `visual.expanded` is the enclosure drawn when it is opened. It defaults to `plate`.

`codeatlas.style.StyleResolver` is the reference implementation of this cascade.

## Layout

`layout.strategy` names an entry in the viewer's layout registry, `layout.seed` makes it reproducible, and `layout.aspect` stores the chosen board target aspect across re-runs.
`layout.explode.by` is deprecated since 0.2.0: it is still accepted, but the viewer's explode now opens one more level per notch and ignores it, and the validator reports it as W103.
There are no coordinates in an atlas. Positions a viewer computes or a person drags belong in a sidecar `<name>.layout.json`.

## Versioning

`atlas_version` says what an older CodeAtlas may do with a newer file.

| Change | Number | An older CodeAtlas |
|---|---|---|
| A new optional field, or a new word in the vocabulary (a kind, tag, aspect, shape or param) | patch | Opens the file, leaves out what it does not know and says so (W104). |
| Anything it cannot leave out: a field removed, renamed or now required, a new value in a closed list, a new meaning | minor (major from 1.0) | Refuses the file, and says to update (E101). |

A newer CodeAtlas opens every older file: 0.2 reads 0.1.x unchanged, and the old schema stays at `schema/atlas/v0.1/` for files that point at it. Overlays follow the same rule with `overlay_version`.
CodeAtlas 0.5.0 and older do not know this rule: they refuse a file with any field they lack.

`fields.json` beside each schema records which version added what. `codeatlas schema export` keeps it, and stops with the number to raise when a change to the models would break a format that has shipped.
The validator says which version an atlas needs from the features it uses (I101), and warns when it declares an older one (W102); see [diagnostics](diagnostics.md#format-versions).
What changed in each release is in the [changelog](../CHANGELOG.md).
