# Phase 6c: Team

Goal: everything a team needs from a shared map that the code alone does not say, written as **proposals** a person can accept: who looks after each part, where each kind of thing goes, the team's words, which decisions shaped which parts, tours and recipes, and which data is sensitive.

You never write into the code you are mapping, and you never write `.codeatlas/team.toml`: people own it. You write one file per source in the work folder, `<work>/team/<source id>.proposed.toml`, and `assemble` reads it as proposals. A person reviews them with `{{cli}} team diff <source folder> --work <work>` and copies what they agree with into `team.toml`.

Skip a section below when the scan has nothing for it. Do not invent what the scan and the code do not show.

## 1. Scan

```
{{cli}} team scan <work>
```

It assembles the fragments in memory and lists, per source: home candidates (folders where files share a format and a naming shape, with how many follow it), glossary terms read from files and words entity names repeat, decision records read and whether they are linked, CodeTour files, asset sets with counts and what names them, recipe candidates from git (what else changes when a file is added), the highest entities with no owner, deprecation markers and sensitivity hints. Read it all before writing.

## 2. Owners, only where nothing says

CODEOWNERS and `team.toml` already decide most owners; `assemble` applies them. For an entity the scan lists under "no owner", propose an owner only when the repository shows who looks after it: a `MAINTAINERS` or `OWNERS` file, a README section, a package's `author` or `maintainers` field. Cite where you read it in a comment. Never guess from commit authors: rule 10 says the map shows responsibility, not people.

A file that lists **reviewers per component** (`.github/component_owners.yml`, or a `MAINTAINERS`/`OWNERS` list in a folder) is one small team per part, not one owner per person. The scan prints `component_owners.yml` as ready `[[team]]` and `[[owner]]` tables: one team named after the part, the listed people as its `handles`. Copy the ones whose path an entity accounts for into the proposed file. For a `MAINTAINERS` or `OWNERS` list, write the same shape by hand. The map then answers "who looks after this" with a team, and the handles say how to reach it.

```toml
# README.md lines 40-44: "The billing module is maintained by the payments team."
[[owner]]
entity = "shop/api/billing"
team = "payments"
```

If the team is not in `team.toml` yet, propose it too (`[[team]]` with `id`, `name`, and `contact` only if you read one).

## 3. Homes: where things go

For each home candidate that a newcomer would ask about (assets, screens, routes, migrations, tests, levels, sounds), write a home. Keep the scan's `where`, `name` and `formats` unless the code shows they are wrong. You add the meaning:

- `id`: a short slug, `for`: what lives there in plain words ("sound effect", "API route"), `aliases`: the other words people use ("sfx", "sound", "endpoint").
- Rename the pattern words to say what they hold: `{folder}` becomes `{area}`, `{name}` becomes `{thing}`. The same word twice must match the same text.
- `**` stands for any number of folders, none included: `where = "src/views/**"` takes files at any depth under `src/views`. Use it when the scan says "no shared naming" for a folder whose subfolders all hold the same kind of thing.
- A home may sit in a folder the source ignores (docs, assets): `homes check` still counts its files.
- `example`: the scan's example if it follows the home well. `summary`: one line on why it lives there, from a README or a comment you read.
- `limits.max_kb` only if a file says so (an import setting, a lint rule, a README).

```toml
[[home]]
id = "sfx"
for = "sound effect"
aliases = ["sfx", "sound", "noise"]
where = "assets/audio/sfx/{area}/"
name = "sfx_{area}_{thing}_{nn}.ogg"
example = "assets/audio/sfx/ui/sfx_ui_click_01.ogg"
```

Skip candidates that are build output, vendored code or generated files.

## 4. Terms

Copy terms the scan read from glossary files as they are, adding `maps`: the entity or group ids each term names. For repeated words, propose a term only if the code or docs say what it means, and only when it is the team's own word ("Run", "Lobby", "Tenant"), not a programming word.

```toml
[[term]]
term = "Run"
means = "One attempt at the game, from start to death or victory."
aliases = ["session", "playthrough"]
maps = ["ga/run-manager"]
```

## 5. Decisions

For each decision record the scan marks NOT LINKED, read it and link it to the parts it shaped. Use the record's id from the scan.

The scan also reads **decision logs**: a `decisions.md` (or `decision-log.md`) with a table that has a Decision column. Each row is a record with an id like `<source>/<folder>-decisions-012`, numbered from the oldest row so ids hold as rows are added. A long log is summarised: link the rows that decided how a part is built (a contract, a format, a rule the code enforces), not every row about wording or looks.

```toml
[[decision]]
id = "api/adr-0003"
affects = ["api/store", "api/db"]
```

## 6. Guides: recipes and tours

A **recipe** says how to add one kind of thing. Write one for each recipe candidate that matches a home or a question people ask ("how do I add an endpoint"): read two of the example commits' files, then list the places to change as `edit` beats. Point the first beat at the home, the rest at entities.

```toml
[[guide]]
id = "add-sound-effect"
kind = "recipe"
name = "Add a sound effect"
for = ["artist"]

[[guide.beats]]
kind = "edit"
home = "sfx"
caption = "Save the sound here, named for its area and what it is."

[[guide.beats]]
kind = "edit"
at = "ga/audio/bank"
caption = "Register it in the sound bank so the game can play it."
show = { source = "ga", path = "audio/bank.gd", find = "func register" }
```

Set the home's `recipe` to the guide's id. A **tour** explains the layout stop by stop (`stop` beats with `at` and `caption`). Write one start-here tour per source only if the scan found no CodeTour file: five to eight stops, from where work enters to where it is stored. CodeTour files are read as tours already.

`for` names lenses: `newcomer`, `programmer`, `lead`, `designer`, `artist`, `product`, `qa`, `ops`, `security`, `writer`, `data`, `support`, `contributor`, or one in `team.toml`.

## 7. Stage and sensitivity

For files with deprecation markers, propose `stage = "deprecated"` on the entity when the marker covers the whole of it. For sensitivity hints, read the file; propose a tag only when the code really stores or moves that data. Tags: `secret`, `payment`, `pii`, `public-api`, `user-text`, `telemetry`. A person confirms anything security relevant, so these are always proposals.

```toml
[[entity]]
id = "shop/api/customers"
tags = ["pii"]
```

## 8. Asset sets

Asset sets are entities, not proposals: add them to a fragment, `55-<source>.assets.json`. One `asset_set` entity per set the scan lists that a person would look for (skip tiny and generated ones), named in plain words, with `source` the set's folder, inside the entity that holds that folder. Add a `loads` relationship from each entity whose files name the set's files (the scan's "named by"), with evidence. `assemble` counts files, bytes and unused files itself.

```json
{ "entities": [ { "id": "ga/client/sfx", "kind": "asset_set", "name": "Sound effects", "parent": "ga/client",
    "summary": "Short sounds for UI and combat.", "source": [ { "source": "ga", "path": "assets/audio/sfx" } ] } ],
  "relationships": [ { "kind": "loads", "from": "ga/client/audio", "to": "ga/client/sfx",
    "evidence": [ { "source": "ga", "path": "audio/bank.gd", "find": "res://assets/audio/sfx" } ] } ] }
```

## Done when

`{{cli}} team diff <source folder> --work <work>` prints your proposals as TOML for each source, and `{{cli}} check` passes the `team` gate. Plain keys such as `needs` go before the first `[[table]]` in a TOML file: after it, they belong to that table.
