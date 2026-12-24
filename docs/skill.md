# The exploration skill

The skill is what makes an agent write an atlas. It has three parts:

- **Instructions**, written once and model-neutral, in `src/codeatlas/skill/core/`. Eight phases and a reference.
- **Profiles**, in `src/codeatlas/skill/profiles/`. A profile packages the instructions for one agent host and says what that host calls its tools.
- **Commands** that do everything a script can know for certain, so the agent only spends effort on judgement.

The agent judges. The tool measures, merges and decides when the atlas is finished.

## Use it

Install the instructions where your agent looks for skills, then ask it to map a codebase.

```
# Claude Code: writes .claude/skills/codeatlas/ in the current folder
codeatlas skill install --profile claude

# Any other agent: one Markdown file to point it at
codeatlas skill install --profile generic --target .codeatlas/skill
```

`codeatlas skill list` shows the profiles. When `codeatlas` is not on the PATH, `--cli "uv run --project C:\path\to\CodeAtlas codeatlas"` tells the agent how to call it.

Then, in the agent: "Map this repository with CodeAtlas", or for several: "Map D:\a as `a` and D:\b as `b` into one atlas".

## What the agent does

| Phase | The agent | Leaves behind |
|---|---|---|
| 1. Scope | Runs `init` and `survey`, reads the repository's own guidance, sets `ignore` and `depth`. | `00-sources.json`, `05-system.json` |
| 2. Skeleton | Names the entities from real build units. | `10-<source>.entities.json` |
| 3. Links | Finds who calls, reads, writes, publishes, consumes and generates what, with the line that proves it. | `20-<source>.links.json` |
| 4. Entry points and flows | Confirms where work starts, tags it, and writes a flow per trigger. | `30-<source>.flows.json` |
| 5. Notes | Writes the why, how, when, rule, risk and history, each with evidence. | `40-<source>.notes.json` |
| 6. Groups | Processes, containers, layers and domains. | `50-<source>.groups.json` |
| 6b. Behaviour | Records who starts things, what changes state, where flows fork, the tables, what the tests verify and the rules the code keeps. The `behaviour` gate warns when the code suggests this was skipped. | `60-<source>.behaviour.json` |
| 6c. Team | Proposes who looks after each part, where each kind of thing goes, the team's words, decisions, guides and asset sets, for a person to accept into `team.toml`. | `<work>/team/<source>.proposed.toml`, `55-<source>.assets.json` |
| 7. Join | For several codebases: the links, groups and flows that cross them. | `80-system.*.json` |
| 7b. Stories | Composes flows into what each actor does end to end: order, repeats, choices, things at once. | `85-system.stories.json` |
| 8. Finish | Assembles, checks (including the `health` and `behaviour` gates), repairs, repeats; then runs `history` and `health`. | the atlas, `<name>.overlay.json` |

With the Claude profile and more than one codebase, phases 2 to 6 run in one sub-agent per codebase at the same time.
Only the procedure is loaded up front. Each phase's file is read when the phase starts.

## The work folder

```
<work>/
  workspace.json      title and local folders. Local only, never shared.
  survey/<id>.json    what was measured for each source
  fragments/*.json    what the agent writes
```

A **fragment** is a JSON object holding any sections of an atlas. Fragments are merged in file-name order:

- Sources, entities, groups and flows are merged by `id`. A relationship by its `id`, or by kind and ends when it has none.
- When a thing appears twice, lists are joined without duplicates, objects are merged, and a plain value must be the same in both. A different value is a clash, reported with both file names. Nothing is silently overwritten.
- A flow's steps are ordered, so they are never joined.

So the notes phase can add to an entity the skeleton phase made, codebases can be mapped in parallel, and one codebase can be redone by deleting its fragments.

The commands the agent runs are listed in [Commands](commands.md#make-a-map).

`codeatlas map` keeps an ordinary work folder too, in `.codeatlas/map` of the repository it maps, so an agent can carry on from it. Once that folder holds a fragment `map` did not write, `map` opens the atlas in it and changes nothing.

## What the survey finds

The survey lists files the way git does: tracked files plus untracked ones that are not ignored. Without git it falls back to a list of names. Everything it leaves out is printed under "Left out" with the rule that dropped it, and a source's `include` list brings a path back.

What a stack means is held in ecosystem packs, one folder each. A pack runs only when its marker files are present. Packs propose and the agent confirms. A candidate is a line worth opening, not a statement about the architecture.

Every pack that ships, what it finds and what makes it run, is listed in [packs.md](packs.md), which `codeatlas docs packs` writes from the packs themselves. When the survey ends with "No pack names these", the agent reads those files itself, and [extending.md](extending.md#an-ecosystem-pack) says how to write a pack for that stack.

Guidance files are ranked, each with a role (`overview`, `map`, `rules`, `decision`) and the reason it was picked: a well-known name, a link from a README or agent file, or how many real paths it names. Every entry candidate carries a trigger kind: `person`, `request`, `timer`, `event`, `lifecycle`, `pipeline` or `data`.

Many matches of one kind in one file are one candidate with a count, so a file of forty routes is one line.

### On a large codebase

The agent reads the survey, so a long list is summarised: counts by kind, a folder table, a sample that takes every kind once, and the exact command that prints the rest. Nothing is dropped. nestjs/nest (2,825 files) comes to 25 KB of text.

Look closer with `--section entry_points --under packages/core`, or `--section units --kind node-package --full`. `--format json` is never summarised.

When reading every file would cost too much, use [lazy exploration](lazy.md).

## Finished means the gates pass

| Gate | Passes when |
|---|---|
| `valid` | No errors. |
| `description` | `meta.description` says what the whole system is. |
| `sources` | Every source has a local folder, and every cited path and line exists. |
| `entry-points` | At least one entry point is marked, there are flows, and every entry point appears in one. |
| `flow-starts` | Every flow's first step is at an entry point. |
| `stories` | With three or more flows there is at least one story, every story plays at least two flows, and no choice is empty. |
| `coverage` | Every source is at least 90% accounted for (`--min-coverage`). A `source` of `.` counts for nothing, and the percentage is never rounded up to 100. |
| `evidence` | At least 80% of notes cite a source (`--min-evidence`). Every note counts: on entities, links, groups, flow steps, story beats and constraints. |
| `joined` | With several codebases, each links to something outside itself. |
| `connected` | Every entity is linked or in a flow, or tagged `standalone`. |
| `health` | No link breaks one of the atlas's own `constraints`, unless the constraint's `except` allows it or a `risk`, `why` or `rule` note on that link owns up to it. Dependency loops and links against the layers are listed as warnings (`WARN`, lines starting `!`) and never keep it open. Only a note on a link explains: a `why` or `rule` note on one of a loop's own links explains the loop, and one on a link against the layers explains that link. A note on an entity never does. Explained findings are counted, not repeated. |
| `behaviour` | Never open: phase 6b is optional. It warns when the survey or the atlas suggests it was skipped: test files but no `verifies` link, two or more table names but no `table`, flows starting at an interface (or survey entry points a person, request, timer or event sets off) but no `actor`, and main-code lines that look like named states (`enum OrderStatus`, `status = "paid"`) but no `lifecycle`. Each warning names what it saw. |
| `team` | Every source says how to run it (`W430`), and who looks after it is in `team.toml`, a `CODEOWNERS` file or phase 6c's proposals, each of which reads without error. |
| `scenes` | Advisory (`WARN`), never open: lists stories with more than eight scenes (one scene per top-level beat that is not a moment), flows with more than eight hops between parts, and flows of three or more steps where no step says what it `asks` and `gives`. Thresholds `max_scenes` and `max_flow_hops`. |
| `scaffold` | Advisory (`WARN`): lists what the atlas changed from `codeatlas scaffold`'s proposal (parts dropped, parts moved between regions, flow starts with no flow, landmarks dropped) and which of those no note explains. Never open. |
| `richness` | The atlas has notes, flows and, with three flows or more, a story. The rest is advice (`WARN`): it reports missing `role:*` tags, `attrs.trigger`, `attrs.engine`, `attrs.protocol`, step `why`, or working regions outside `3-7`. |

A gate result may carry `warnings` beside its `todo`: things worth a look that do not block. `check` prints such a gate as `WARN`.

## Phase 8 uses the whole toolset

After `check` prints `DONE`, phase 8 runs `codeatlas history <atlas> --work <work>`, which writes `<name>.overlay.json` beside the atlas for the viewer's History layer (a source that is not in a git repository is skipped with a message, and the command still succeeds), and `codeatlas health <atlas>` for the full list behind the `health` gate. Couplings with no link in the code are offered to the agent as possible missing links, to add only with a cited line. A pair counts as linked when a relationship joins them or anything they hold, and a pair where one holds the other (by parent, or because its files lie in the other's folder) is not a coupling at all.

An entry point is an `interface`, or any entity tagged `entry-point`. Two lint checks back the `flow-starts` gate: `W413` (a flow starts elsewhere) and `W414` (flows, but no entry point at all). Together they make "where does it start" a property of the atlas that any viewer can rely on.

## The default stylesheet

The agent states facts and chooses no shapes. `assemble` puts these rules first, and any `styles` the agent wrote come after and win:

| Fact | Look |
|---|---|
| A repository, package or module with a line count | Height by lines of code, on a log scale. |
| The first technology listed | Colour. |
| Tagged `entry-point` (package, module, symbol) | A `beacon`, glowing, named at all times. |
| An `interface` | Glowing, named at all times. |
| Tagged `hub` | A `hub`. |
| `origin: generated` | Hologram surface. |
| `origin: vendored`, tagged `tests` | Faint. |
| Tagged `tooling` or `ci` | Striped. |
| `calls`, `reads`, `writes` | Traffic moving along the link. |
| `publishes`, `consumes`, `generates` | A lifted arc in the second accent colour. |

`--no-default-styles` leaves them out.

## Add a host, an ecosystem pack or a gate

See [Extending](extending.md#the-exploration-skill). Each is one folder or one file.

## Limits

- Packs are pattern matches. They miss entry points in frameworks they do not know and the instructions tell the agent to look for those itself.
- References are found by pattern too. Each carries its basis: `path` when the text names a file, `name` when a declared name was matched, which can be wrong when two things share a name.
- Running again keeps ids if the agent is given the previous atlas, but it explores everything again. Updating only what changed is not built.
- The CLI never calls a model. The skill runs inside an agent host, so CodeAtlas needs no API key.
- Nothing checks that every boundary between codebases is crossed by a flow, or that one outside service is not drawn twice. The instructions ask for both.
- At `module` and `symbol` depth each codebase becomes a child atlas with its own work folder. This path is described in the instructions and has had less trial than the default depth.
