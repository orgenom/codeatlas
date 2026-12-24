# Commands

`codeatlas COMMAND --help` lists every option. `--root ID=PATH` says where a source lives on your machine; `--work WORK` takes that from a work folder instead.

## Look and share

| Command | Does |
|---|---|
| `codeatlas demo` | Opens an example map, with made-up traffic. Needs no files. |
| `codeatlas map FOLDER` | Maps a repository in seconds, without AI, and opens it. The map is kept in `.codeatlas/map`, out of git. `--no-view` only builds it, `--out FILE` also writes the atlas somewhere else. |
| `codeatlas view FILE` | Opens a map. `--root ID=PATH` lets it open source files in your editor, `--live` shows [live data](live.md). [All options](viewer.md#run-it). |
| `codeatlas publish FILE --one-file` | Writes one HTML file anyone can open. `--out site/` writes a static site, and `--ci cloudflare` or `--ci github` prints a workflow that keeps it fresh. `--changes branch` opens it on what a branch changed. [Which to choose](team.md#sharing-the-map). |
| `codeatlas export FILE --format mermaid` | Writes the map as text: `mermaid`, `mermaid-flow`, `mermaid-lifecycle` or `structurizr`. |

## Ask

| Command | Does |
|---|---|
| `codeatlas ask FILE "What uses checkout?"` | Answers a plain question, and says how sure it is. `--format json` for agents. |
| `codeatlas changes FILE` | Which parts this branch touches, and what that reaches: callers, tests, flows and rules. Name another branch, a tag or `a..b`, or `--pr 43`. `--view` shows it on the map, `--format markdown` suits a pull request. [How](changes.md). |
| `codeatlas mcp FILE` | Lets a coding agent ask the map while it works: what a part does, what a change reaches, how something happens. [Set it up](agents.md). |
| `codeatlas where FILE icon` | Where a new icon goes. |
| `codeatlas team who FILE PATH` | Who looks after a file, and which line says so. |
| `codeatlas health FILE` | Loops, links against the layers and broken rules. `--fail` for CI. |

## Keep a map honest

| Command | Does |
|---|---|
| `codeatlas validate FILE` | Checks an atlas. `--strict` fails on warnings, `--check-sources` checks every cited file and line. [Error codes](diagnostics.md). |
| `codeatlas coverage FILE --root ID=PATH` | Lists the source files nothing on the map accounts for. `--fail-under 95` for CI. |
| `codeatlas homes list FILE`, `homes check FILE` | Where each kind of file goes, and which files do not follow. `--strict` for CI. |
| `codeatlas team apply FILE --root ID=PATH` | Refreshes owners, links and run commands from CODEOWNERS and `team.toml`. Needs no model. |
| `codeatlas history FILE --root ID=PATH` | Reads `git log`: how often each thing changes, and what changes together. |
| `codeatlas metrics FILE --root ID=PATH` | Measures lines, complexity, TODOs, symbols and tests. |

`history` and `metrics` write overlay files beside the atlas, and the viewer picks them up.

## Live data

| Command | Does |
|---|---|
| `codeatlas live check FILE` | Tries your sources for a few seconds and says what was placed. |
| `codeatlas live unplaced FILE` | Lists names that found no box, as rules to fill in. |
| `codeatlas live hints FILE --write` | Reads logger, route and span names from the code into the atlas. |
| `codeatlas live snapshot FILE --since 15m` | Freezes a window into a file to share. |
| `codeatlas live sim FILE --write` | Writes made-up traffic for a map that has none. |
| `codeatlas live demo FILE --send URL` | Sends that traffic to a collector as OpenTelemetry. |
| `codeatlas live adapters` | Lists the sources a live file can name. |

## Make a map

The exploring agent runs these, in about this order. [How a run works](skill.md).

| Command | Does |
|---|---|
| `codeatlas skill install --profile claude` | Installs the instructions for an agent. `skill list` shows the profiles. |
| `codeatlas init WORK --title T --root ID=PATH` | Starts a work folder and surveys each source. `--from OLD` runs an earlier atlas again and keeps its ids. |
| `codeatlas survey WORK` | Prints what was measured: files, build units, dependencies, places work may start. `--section`, `--under`, `--kind` and `--full` print more of a long list. |
| `codeatlas guide NAME` | What a stack's files mean. With no name, lists the stacks that have a guide. |
| `codeatlas scaffold WORK` | Writes the parts, links and regions a script can settle. |
| `codeatlas regions WORK` | Lists the regions. `--name ID=NAME` names one yourself. |
| `codeatlas refs WORK` | Imports between files, as candidate links. |
| `codeatlas propose WORK` | Stores, tables, interfaces and starts found by rule. |
| `codeatlas edges WORK --expect FILE` | Compares the links with a list the repository keeps itself, written as `from -> to` lines. |
| `codeatlas cite PATH "PHRASE" --source ID --work WORK` | The lines a phrase is on. |
| `codeatlas cite-migrate WORK --from FILE` | Moves line citations to where their text is now. `--write` saves it. |
| `codeatlas outline WORK` | Every id, as a tree. |
| `codeatlas team scan WORK`, `codeatlas team diff FOLDER` | What to propose for a team, and what that would change in `team.toml`. |
| `codeatlas assemble WORK -o FILE` | Merges the fragments into one atlas. |
| `codeatlas enrich FILE` | Fills in missing roles, triggers and engines by rule. `--write` saves it. |
| `codeatlas check FILE --work WORK` | Says whether the atlas is finished. [The gates](skill.md#finished-means-the-gates-pass). |
| `codeatlas lazy plan`, `next`, `record`, `run`, `apply`, `report` | Maps a huge codebase on a token budget. [How](lazy.md). |

## Judge a run

| Command | Does |
|---|---|
| `codeatlas score FILE` | How much an atlas says: half for structure, half for what it explains (notes, flows, stories). A map that explains nothing scores at most 50%. |
| `codeatlas eval FILE --expect TOML` | Scores it against what a person who knows the code expects. [How](skill-eval.md). |
| `codeatlas repeat FILE FILE` | How alike atlases of the same code are. |

## Extend

| Command | Does |
|---|---|
| `codeatlas ecosystem new NAME`, `check`, `try`, `list` | Starts, checks and tries a pack for a stack. [How](extending.md#an-ecosystem-pack). |
| `codeatlas plugins` | Everything that can be extended, and what is registered. |
| `codeatlas shapes list` | The shape vocabulary. |
| `codeatlas vocab export`, `codeatlas resolve FILE` | The vocabulary, and every thing's resolved look, as the viewer reads them. |
| `codeatlas schema`, `codeatlas docs vocabulary`, `codeatlas docs packs` | Write the generated references. `--check` fails when one is stale. |
