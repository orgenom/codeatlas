# The exploration skill

The skill is what makes an agent write an atlas. It has three parts:

- **Instructions**, written once and model-neutral, in `src/codeatlas/skill/core/`. Eight phases and a reference.
- **Profiles**, in `src/codeatlas/skill/profiles/`. A profile packages the instructions for one agent host and says what that host calls its tools.
- **Commands** that do everything a script can know for certain, so the agent only spends effort on judgement.

The agent judges. The tool measures, merges and decides when the atlas is finished.

## Use it

Install the instructions where your agent looks for skills, then ask it to map a codebase.

```powershell
# Claude Code: writes .claude/skills/codeatlas/ in the current folder
uv run codeatlas skill install --profile claude --cli "uv run --project C:\path\to\CodeAtlas codeatlas"

# Any other agent: one Markdown file to point it at
uv run codeatlas skill install --profile generic --target .codeatlas/skill
```

`--cli` is how the agent should call this tool. Leave it off when `codeatlas` is on the PATH.
`codeatlas skill list` shows the profiles.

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

This is why the notes phase can add to an entity the skeleton phase made, why codebases can be mapped in parallel, and why one codebase can be redone by deleting its fragments.

## Commands

| Command | Does |
|---|---|
| `codeatlas map [FOLDER]` | A map with no model at all: `init`, `scaffold` and `assemble`, then a sentence for each part from its README, manifest, docstring or header comment (a plain count when it has none), line counts, git history and the viewer. It keeps an ordinary work folder in `FOLDER/.codeatlas/map` (`--work` puts it elsewhere), so an agent can carry on from it. Once that folder holds a fragment `map` did not write, `map` opens the atlas in it and changes nothing. |
| `codeatlas init WORK --title T --root ID=PATH ...` | Creates the work folder, surveys each source and writes the sources fragment with revision, home and link template read from `.git`. `--previous FILE` names an earlier atlas whose ids should be kept. `--from FILE` runs an earlier atlas again: it keeps its ids, carries each source's name, ignores, includes, depth and commands into the sources fragment, surveys with those ignores. Old ids stay as they are; `--prefix-ids` also writes `renames.json` with a source-prefixed id for each old id that lacks one. `--ids canonical\|written` sets how `assemble` treats ids (default `canonical`). |
| `codeatlas survey [WORK] [--source ID] [--root ID=PATH]` | The measured facts: files, lines, languages, build units, dependencies, what runs in containers, guidance files and entry point candidates. Long lists are summarised in text; `--section NAME`, `--under FOLDER`, `--kind KIND` and `--full` print the rest. `--format json` for tools, always complete. |
| `codeatlas guide [NAME]` | The field guide of an ecosystem pack, or the list of packs that have one. |
| `codeatlas refs WORK [--source ID]` | Imports and loads between files, lifted onto the fragment's entities as `depends_on` candidates (and `notifies` for signals) with a weight and a basis. `--include-linked` also prints those the fragments already have. |
| `codeatlas edges WORK-OR-ATLAS --expect FILE` | Compares the links with a map the repository keeps itself (a test listing service edges, an architecture diagram), written out as `from -> to` lines: pairs the atlas has no link for, links the map does not have, names no entity answers to. Exit 1 when a pair is missing. |
| `codeatlas cite PATH "PHRASE" --source ID --work WORK` | The lines a phrase is on, so a citation is found and not counted by hand. |
| `codeatlas cite-migrate WORK --from FILE [--write]` | Moves every line citation in the fragments to where its text is now: the old text is the citation's `x-quote`, or the cited lines at the old atlas's revision (read with `git show`). Lists what moved, and what it could not find. |
| `codeatlas outline WORK-or-FILE` | Every id as a tree, with links and flows, in a few lines. |
| `codeatlas assemble WORK -o FILE` | Merges the fragments, adds line counts from the survey, the default stylesheet and the generator details. `--source ID` builds one codebase alone; `--keep-ids` preserves path-matched ids from an earlier atlas. `--ids canonical` (the default `init --ids` sets) renames every id to one made from its path and sorts the output, so the same fragments always give the same bytes (`SOURCE_DATE_EPOCH` fixes the build time); `--ids written` keeps the ids the fragments wrote. |
| `codeatlas scaffold WORK [--source ID] [--force]` | Writes `fragments/05-<source>.scaffold.json` and `WORK/scaffold.json` from the survey: parts with path-made ids, kinds from the product table, links compose, addresses, config hosts, imports and code generation prove, 3 to 7 working regions grouped by links plus edge regions, landmarks and flow starts. The same survey always gives the same bytes. |
| `codeatlas repeat ATLAS ATLAS [...]` | How alike atlases of the same code are. Parts are matched by the files they claim, then their folder, then likeness, never by id; then it scores ids, kinds, roles, nesting, regions (adjusted Rand index), links, link kinds, flow starts and landmarks. |
| `codeatlas propose WORK` | Runs deterministic Tier-0 proposers over surveys, fragments and source files to write `<work>/proposed.json`. |
| `codeatlas enrich TARGET [--write]` | Deterministically fills missing `role:*` tags and `attrs` (`trigger`, `engine`, `family`, `protocol`) with `x-prov` provenance. |
| `codeatlas check FILE --work WORK` | Validation, source checks, coverage and the gates in one run. Exit code 0 only when every gate passes. `--format json` for tools. |
| `codeatlas health FILE` | Loops, links against the layers and broken constraints, in full. |
| `codeatlas history FILE --work WORK` | Git hotspots and change coupling into `<name>.overlay.json`. Sources not in git are skipped. |
| `codeatlas score FILE` | Scores how much an atlas says, without an expectations file. Half is structure (roles, triggers, stores, interfaces, regions) and half is explanation (notes, flows, stories), so a map that explains nothing scores at most 50%. |
| `codeatlas eval FILE --expect TOML [--work WORK]` | Scores an atlas against an expectations file: recall and precision per category. See [skill-eval.md](skill-eval.md). |
| `codeatlas view FILE --work WORK` | Opens the viewer, taking local folders from the work folder. |
| `codeatlas skill install`, `codeatlas skill list` | Renders a profile. |

## What the survey finds

The survey lists files the way git does: tracked files plus untracked ones that are not ignored. Without git it falls back to a list of names. Everything it leaves out is printed under "Left out" with the rule that dropped it, and a source's `include` list brings a path back.

What a stack means is held in ecosystem packs, one folder each. A pack runs only when its marker files are present. Packs propose and the agent confirms. A candidate is a line worth opening, not a statement about the architecture.

Every pack that ships, what it finds and what makes it run, is listed in [packs.md](packs.md), which `codeatlas docs packs` writes from the packs themselves. When the survey ends with "No pack names these", the agent reads those files itself, and [extending.md](extending.md#an-ecosystem-pack) says how to write a pack for that stack.

Guidance files are ranked, each with a role (`overview`, `map`, `rules`, `decision`) and the reason it was picked: a well-known name, a link from a README or agent file, or how many real paths it names. Every entry candidate carries a trigger kind: `person`, `request`, `timer`, `event`, `lifecycle`, `pipeline` or `data`.

Many matches of one kind in one file are one candidate with a count, so a file of forty routes is one line.

### On a large codebase

The text survey is read by the agent, so it has a budget. A list longer than three times `--limit` (15 by default) is summarised: counts by kind, a folder table for main code (big folders opened first), the rows in tests, examples and tooling counted by the folder that makes them so, a sample of rows that takes every kind once before any kind twice and main code first, and the exact command that prints the rest. Which folders count as tests, examples or tooling is a guess from names (`test`, `e2e`, `integration`, `sample`, `examples`, `scripts`, `.github`, `*.spec.ts`, `*_test.go` ...) and only orders and labels rows: nothing is dropped.

| Repository | Files | Before | After |
|---|---|---|---|
| nestjs/nest (`bfebc75`) | 2,825 | 204 KB | 25 KB |
| fastapi/full-stack-fastapi-template (`a79cf1c`) | 250 | 22 KB | 20 KB |
| gin-gonic/gin (`eb4d4b5`) | 130 | 8.4 KB | 8.2 KB |

Drill down with `--section entry_points --under packages/core`, `--section units --kind node-package --full`, and so on. The sections are named as in the JSON. Each is registered in `src/codeatlas/explore/surveytext.py` with the `@section` decorator, and shares one summariser, so a new section summarises the same way. `--format json` is never summarised; `--section`, `--under` and `--kind` cut it down when given.

## Finished means the gates pass

| Gate | Passes when |
|---|---|
| `valid` | No errors. |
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

## What the first trial taught

The skill was first run on four private repositories (a .NET desktop app, a FastAPI service, a Discord bot and an Astro site): one sub-agent per repository for phases 2 to 6, then one for the join. Every sub-agent was asked what in the instructions was unclear, and the instructions were changed from their answers.

| Found | Changed |
|---|---|
| Four well-mapped codebases with no links between them passed every gate. | The `joined` gate. Sub-agents now link to the other codebase's repository entity, and the join repoints those links. |
| Sub-agents sharing one scratch folder overwrote each other's helper scripts. | Helper files go in `<work>/tmp/<source id>/`. |
| Nobody knew who completes the repository entity. | The sub-agent that maps it does. |
| Group, flow and link ids could collide between codebases. | Every id starts with its source id. |
| Unclear what to cite for things with no files: an interface, a runtime store, a built artifact. | Cite the lines that define them. |
| `*.md` was ignored for coverage, so the survey listed nothing to read first. | Guidance files are found regardless of `ignore`, and the instructions say ignored files can be cited. |
| `calls` was used for in-process use, against its meaning. | `depends_on` inside a process, `calls` across a boundary, and a flow may travel along any kind. |
| Merging duplicate entities by writing a second definition clashes. | The join edits the fragments, with the steps spelled out. |
| "Do not read ahead" made sub-agents redo work. | Phase 2 now says what phases 3 and 4 will need. |

Still open after the trial:

- Nothing checks that each boundary between codebases is crossed by a flow, or that no duplicate outside service is left. These are instructions only.
- `via` is checked against the step it is on, not against the step before it.
- A flow cannot fork, so an event that fans out is written as steps in turn or as several flows.

## Add a host, an ecosystem pack or a gate

See [Extending](extending.md#the-exploration-skill). Each is one folder or one file.

## Limits

- Packs are pattern matches. They miss entry points in frameworks they do not know and the instructions tell the agent to look for those itself.
- References are found by pattern too. Each carries its basis: `path` when the text names a file, `name` when a declared name was matched, which can be wrong when two things share a name.
- Running again keeps ids if the agent is given the previous atlas, but it explores everything again. Updating only what changed is not built.
- The CLI never calls a model. The skill runs inside an agent host, so CodeAtlas needs no API key.
- At `module` and `symbol` depth each codebase becomes a child atlas with its own work folder. This path is described in the instructions and has had less trial than the default depth.
