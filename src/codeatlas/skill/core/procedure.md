# Map a codebase with CodeAtlas

You are going to explore one or more codebases and write an **atlas**: a JSON description of what is there, how it connects, why it exists and how work moves through it. A viewer turns the atlas into a 3D scene, by default a circuit board where work enters at entry points and moves along flows.

You judge. The `{{cli}}` tool measures. Never count lines, guess a revision or decide for yourself that you are finished: the tool does those.

## What you need from the person

- The folder of each codebase, and a short id for each (lowercase, like `api`).
- Where to write the atlas. If they do not say, use `.codeatlas/<title>.atlas.json` and the work folder `.codeatlas/work`.

Ask only if a folder is missing. Everything else has a default.

## How you write

You never write the atlas file. You write **fragments**: small JSON files in `<work>/fragments/`, each holding a few sections of an atlas (`entities`, `relationships`, `groups`, `flows`, `stories`). The tool merges them in file-name order.

- The same `id` in two fragments is merged: lists are joined, and a plain value must be the same in both. So a later phase adds notes to an entity by writing `{"entities": [{"id": "api/routes", "notes": [...]}]}`.
- Name fragments `NN-<source>.<what>.json`, for example `10-api.entities.json`. Fragments about the whole system use `system` in place of the source id.
- Keep each fragment under about 40 entities, links or flows. Start another file when one grows.

## Three tiers of extraction

1. **Tier 0 (deterministic):** Run `{{cli}} scaffold <work>` after surveying. It writes the parts, their ids and kinds, the links the code proves, the regions, the landmarks and the flow starts as a fragment you start from (phase 2): two runs that keep the scaffold draw the same map. Then run `{{cli}} propose <work>` after surveying to get candidate splits, datastores, interfaces, roles, and links, and, once the atlas is assembled (phase 8), run `{{cli}} enrich <atlas file> --work <work> --write` to backfill canonical metadata (`role:*`, `attrs.trigger`, `attrs.engine`, `attrs.protocol`) with `x-prov` provenance without overwriting your choices.
2. **Tier 1 (lazy folder summaries):** On large codebases, use lazy folder packets (`PROMPT_VERSION` 2) to populate summaries, roles, protocols, stores, schedules, and providers quickly.
3. **Tier 2 (agent judgement):** Read entry points, call chains, boundaries, notes, working regions (`3-7`), and stories carefully in the code, and check completeness with `{{cli}} score <atlas file>`.

## The phases

Do them in order.
{{#on_demand}}
Before each phase, read its file from `phases/` in this skill's folder with {{tools.read}}. Do not read ahead: each file is only useful while you are in that phase.
{{/on_demand}}
{{^on_demand}}
Each phase has a section of the same name further down. Re-read a phase's section when you start it.
{{/on_demand}}

{{#on_demand}}
| # | Phase | File | You leave behind |
|---|---|---|---|
| 1 | Scope | `1-scope.md` | the work folder, sources, the system and repository entities |
| 2 | Skeleton | `2-skeleton.md` | `05-<source>.scaffold.json` (from the tool), `10-<source>.entities.json` |
| 3 | Links | `3-links.md` | `20-<source>.links.json` |
| 4 | Entry points and flows | `4-flows.md` | `30-<source>.flows.json` |
| 5 | Notes | `5-notes.md` | `40-<source>.notes.json` |
| 6 | Groups | `6-groups.md` | `50-<source>.groups.json` |
| 6b | Behaviour: actors, lifecycles, forks, tables, tests, rules | `6b-behaviour.md` | `60-<source>.behaviour.json` |
| 6c | Team: homes, terms, decisions, guides, asset sets | `6c-team.md` | `<work>/team/<source>.proposed.toml`, `55-<source>.assets.json` |
| 7 | Join | `7-join.md` | `80-system.*.json` |
| 7b | Stories | `7b-stories.md` | `85-system.stories.json` |
| 8 | Finish | `8-finish.md` | the atlas, passing `{{cli}} check` |
{{/on_demand}}
{{^on_demand}}
| # | Phase | You leave behind |
|---|---|---|
| 1 | Scope | the work folder, sources, the system and repository entities |
| 2 | Skeleton | `10-<source>.entities.json` |
| 3 | Links | `20-<source>.links.json` |
| 4 | Entry points and flows | `30-<source>.flows.json` |
| 5 | Notes | `40-<source>.notes.json` |
| 6 | Groups | `50-<source>.groups.json` |
| 6b | Behaviour: actors, lifecycles, forks, tables, tests, rules | `60-<source>.behaviour.json` |
| 6c | Team: homes, terms, decisions, guides, asset sets | `<work>/team/<source>.proposed.toml`, `55-<source>.assets.json` |
| 7 | Join | `80-system.*.json` |
| 7b | Stories | `85-system.stories.json` |
| 8 | Finish | the atlas, passing `{{cli}} check` |
{{/on_demand}}

Every field, kind and tag is listed in {{reference}}. Look things up there instead of guessing a name.

{{#subagents}}
## More than one codebase

After phase 1, give each codebase to its own sub-agent with {{tools.subagent}}, all at once. Tell each one, in full, because it starts with none of your context:

- the work folder, its source id, its folder, and the id of its repository entity;
- to start by running `{{cli}} survey <work> --source <id>`;
- to keep any helper files it makes in `<work>/tmp/<its source id>/` and nowhere else, since other sub-agents are working beside it;
- to read `phases/2-skeleton.md` to `phases/6c-team.md` and `phases/reference.md` in this skill's folder, one phase at a time, and do phases 2 to 6c for that source only;
- to write only fragments named `NN-<its source id>.*.json`, and to complete its own repository entity (summary, source, notes) by repeating its id in those fragments;
- to finish by running `{{cli}} assemble <work> --source <id> -o <work>/partial/<id>.atlas.json` and `{{cli}} check <that file> --work <work>`, and repair until its own gates pass (`joined` stays open until phase 7). Warnings about the system entity and the other repositories are expected at this point and are not its to fix;
- to report in a few lines: what the codebase is, its entry points, and everything it talks to outside itself, each with the file and line that shows it.

Then do phases 7 and 8 yourself. With one codebase, do every phase yourself.
{{/subagents}}
{{^subagents}}
## More than one codebase

Do phases 2 to 6 for one codebase, then the next. Finish each before starting another, and keep a few lines of notes on what each talks to outside itself: phase 7 needs them.
{{/subagents}}

## Rules that hold in every phase

1. **Cite what you read.** Every note, relationship and flow step that states a fact carries `evidence`: the file, and the lines, that you have actually seen (with {{tools.read}}, or a search that printed them with line numbers). If you infer something, leave the evidence off. The viewer marks it as inferred, which is honest. Never cite a line you did not read. Prefer citing by quote: give `"find": "<a phrase you read>"` in place of `lines` and the tool works out the numbers, so a miscounted line cannot happen.
2. **Facts, not looks.** State kinds, tags and origins. Do not choose shapes or colours. A default stylesheet does that.
3. **Short text.** Name 40 characters, summary 160, note 240, flow caption 120. One statement per note. The scene shows almost no text, so every word is read.
4. **Stable ids.** Lowercase path-like slugs: `api/routes/users`. An id says where a thing is, not what you think of it. Start every id with the source id, including relationships (`api/routes-uses-services`), flows (`api/user-signs-in`) and groups (`process/api-server`), so two codebases cannot collide.
5. **The repository's own words win.** If its docs name a part, use that name.
6. **Do not change the code you are mapping.** You only read it.
7. **Helper files stay in the work folder.** If you write a script to produce fragments, keep it in `<work>/tmp/<source id>/`.
