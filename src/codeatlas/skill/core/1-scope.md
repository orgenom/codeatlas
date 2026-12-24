# Phase 1: Scope

Goal: a work folder, a survey of each codebase, and agreement with yourself on what is in and out.

## Steps

1. Create the work folder. One `--root` per codebase:

   ```
   {{cli}} init <work> --title "<Title>" --root <id>=<folder> [--root <id>=<folder> ...]
   ```

   If `codeatlas map` was run here before, `.codeatlas/map` is a work folder with the survey and the scaffold done: use it as `<work>`, skip `init`, and skip `scaffold` in phase 2. The sentences on that map were not written by a person or a model, so write your own.

   If an earlier atlas exists, this is a re-run. Use `--from <file>` in place of `--previous`, and follow "Running again" below.

2. Read the survey. It is measured, not guessed:

   ```
   {{cli}} survey <work> --source <id>
   ```

   It lists the files to read first with the reason for each, the field guides for the ecosystems it found, the languages, the build units, the dependencies between them, references between folders, what runs in containers, **entry point candidates** with file and line, and everything it left out with the rule that left it out.

   On a large codebase a long list is **summarised**: counted by kind, counted by folder for main code, with rows in tests, examples and tooling counted apart, then a sample of rows (every kind once before any kind twice, main code first). Each summarised list ends with `The rest:` and the exact command that prints more. Use the summary to decide scope and depth: which folders are the product, which are tests, examples or tooling you will leave to a single entity or to `ignore`. Then drill down only where you will map:

   ```
   {{cli}} survey <work> --source <id> --section entry_points --under <folder>
   {{cli}} survey <work> --source <id> --section units --kind <kind> --full
   ```

   `--section` takes the name the summary prints (`units`, `dependencies`, `runtime`, `entry_points`, `literals`, `tables`, `tree`, `guidance`, `ignored`). `--under` and `--kind` narrow any list, and `--full` prints every row of what is left. Never conclude that something is absent from a summarised list: print that part of it first. Phases 2 and 4 come back here for the folders they map.

   If the Languages list ends with "No pack names these", the survey knows nothing about that code: no units, entry points or references come from it. Read those files yourself in phases 2 to 4, and do not take an empty list for an absent thing there.

   The file list is what git tracks, plus new files git does not ignore. Read the "Left out" section once: if it names something that is source (a committed folder of binaries the code loads, a generated folder that is checked in), add a glob for it to the source's `include`.

3. Read the "Read first" files with {{tools.read}}, all of them, in the order listed. Each has a role: an `overview` says what the thing is, a `map` names the parts (use its names), `rules` are house rules that become `rule` notes in phase 5, a `decision` explains why something is the way it is. Then the manifests and deployment files the survey names. These tell you what the authors think the parts are.

   Then print the field guides the survey lists. A guide says what is true of that ecosystem and what the survey cannot decide for you. Print in full the guides of the ecosystems that hold most of the code (`{{cli}} guide <name> <name> ...`), and the rest with `--brief` (their links and traps only): `{{cli}} guide <name> <name> ... --brief`.

4. Edit `<work>/fragments/00-sources.json`. For each source:
   - `name`: a display name.
   - `ignore`: `init` wrote the standard list (docs text, lock files, images, fonts, licences, lint settings). Keep it as it is, so every run of this codebase counts the same files. Add a glob only for more of the same: a docs site, exported dashboards, a folder of fixtures. Never ignore code, generated code that is committed, or a manifest: a manifest is kept whatever the glob says, and the survey warns when the ignore removes code. Build output and dependency folders are already ignored.
   - `include`: globs for files the survey left out that are source after all. Rarely needed.
   - `depth`: the deepest kind you will go to. Use `package` unless the person asked for more.
   - `commands`: how a newcomer sets it up, builds, tests and runs it, each `{"does": "setup|build|test|run|lint|deploy", "cmd": "...", "cwd": "..."}`. Take them from the survey's entry candidates that a person runs (package scripts, just or make recipes, task runners) and from the README. Pick the main one per verb, not every script. Leave out a verb the repository does not have.
   - `needs`: the tools it needs, with versions where the repository pins them (`python>=3.11`, `node 22`, `godot 4.7`).

   Run the survey again after changing `ignore`, so the numbers match. Ignored files are left out of the survey's counts and of coverage, and can still be read and cited.

5. Write `05-system.json` with the entities above the code:
   - With several codebases: one `system` entity, then one `repository` entity per source with `parent` set to the system.
   - With one codebase: one `repository` entity and no system.

   Give each an `id`, `kind`, `name` and `tech` now. Summaries and notes come later.

   In the same file, say what the whole thing is: `"meta": {"description": "..."}`. One or two short sentences for somebody who has never heard of it: what it does and for whom, in the README's words but without its adverts. The first sentence stands beside the title on the map and is what a coding agent reads first, so it has to make sense alone.

## Running again

When an atlas of these codebases already exists, keep what it settled:

1. `{{cli}} init <work> --from <old atlas> --root ...` carries each source's `name`, `ignore`, `include`, `depth`, `commands` and `needs` into `00-sources.json` (check they still hold), and surveys with those ignores.
2. Run `{{cli}} outline <old atlas>`. Reuse its ids for the things that still exist, so links and saved positions keep working.
3. Old ids are kept as they are, even ones that lack the source prefix (rule 4 is for new ids): saved positions, links and other tools depend on them. Only when the person asks for prefixed ids, run `init` with `--prefix-ids` as well. It writes `<work>/renames.json`, mapping each old id to a prefixed one, and `assemble` applies the map to every fragment, so you may write either id.
4. Copy notes and citations you still trust from the old atlas into fragments. Where the old citation had an `x-quote`, write it as `find` instead. Then run `{{cli}} cite-migrate <work> --from <old atlas>`: it finds the text each line citation pointed at and says where it is now. Read what it lists, run it again with `--write`, and open each citation it calls `lost` or `unknown` yourself.

## Depth

| `depth` | You map | Use when |
|---|---|---|
| `package` | Every build unit and layer folder, plus single files only where they carry meaning: an entry point, a hub, a contract. | The default. |
| `module` | Also every source file that is not trivial. | The person asks for detail on a codebase. |
| `symbol` | Also the important classes and functions. | The person asks about one area. |

At `module` or `symbol` depth a codebase gets large. Give that codebase its own work folder and its own atlas, and link it from the repository entity with `"child_atlas": {"href": "<file>.atlas.json"}`. The viewer loads it when the entity is opened.

## Done when

`00-sources.json` has `ignore` and `depth` for every source, `05-system.json` exists, and you can say in two sentences what each codebase is for.
