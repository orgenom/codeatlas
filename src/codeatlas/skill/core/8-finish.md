# Phase 8: Finish

Goal: an atlas that passes the checker, with nothing edited by hand in the atlas file.

## The loop

```
{{cli}} assemble <work> -o <atlas file> --profile {{profile}} [--model <your model name>] [--keep-ids]
{{cli}} check <atlas file> --work <work>
{{cli}} score <atlas file>
```

`--profile` and `--model` only record who wrote the atlas, in `meta.generator`. `--model` is free text: your model's name as you know it (`claude-opus-5-5`, `gemini-3-pro`).

`assemble` also fills what is missing and can be read off the code: `role:*` tags, `attrs.trigger`, `attrs.engine`, `attrs.protocol` (the `enrich:` line says how many). It never overwrites a value a fragment wrote, and since it happens on every assemble, nothing is lost the next time. To change one, write it in a fragment.

`assemble` stops if two fragments disagree about a value, and names both files. Fix the fragment and run it again.

`check` prints one line per gate. Work on the first one that says `OPEN`, fix the **fragments**, and run both commands again. Never edit the atlas file: it is overwritten.

| Gate | Open means | Fix |
|---|---|---|
| `valid` | An error: an unknown field or kind, a dangling id, a bad reference. Each has a code, a JSON pointer and usually a hint. | Fix exactly what the message says. The allowed names are in {{reference}}. |
| `description` | Nothing says what the system is. | Write `"meta": {"description": "..."}` in `05-system.json`, as in phase 1: one or two sentences for somebody new. |
| `sources` | A cited path does not exist, or a line range runs past the end of the file. | You cited something you did not check. Open the file and correct the citation, or remove it. Never adjust a number to make the error go away without reading the file. |
| `entry-points` | An entry point is in no flow, or none is marked. | Write the missing flow, or remove a tag that should not be there. |
| `flow-starts` | A flow starts somewhere that is not an entry point. | Start it where work enters, and tag that entity. |
| `stories` | There are flows but no story, a story plays fewer than two flows, or a choice has only empty branches. | Phase 7b is unfinished. Compose the flows into what a person does end to end. |
| `coverage` | Files that no entity accounts for. A `source` of `.` is not counted, since it accounts for everything. | Widen an entity's `source`, add an entity for what you missed, or add to `ignore` if it is truly not code a reader needs. A whole unmapped folder means an entity is missing. |
| `evidence` | Too many notes without a citation. | Find the line and cite it, or delete notes you cannot support. |
| `connected` | An entity has no relationship at it or inside it, and is in no flow. | Phase 3 is unfinished for it. Link it, or remove it. If it truly stands alone (a prototype, a demo), tag it `standalone` and say why in a `why` note. |
| `joined` | With several codebases, one has no link to anything outside itself. | Phase 7 is unfinished. Find what it talks to, or what talks to it. |
| `health` | A link breaks one of the atlas's own `constraints`. | Open the link's evidence. If the link is wrong, fix it. If the constraint is wrong or wider than the rule it came from, correct it. If the rule's own source names this link as allowed, add it to the constraint's `except` with a `why` and that evidence. If the code really breaks the rule, keep the link and add a `risk` note to it citing the line: never delete a true link to close this gate. |
| `behaviour` | Never open. It warns when the code suggests phase 6b has more to record: test files but no `verifies` link, table names but no `table`, flows starting at an interface but no `actor`, lines that look like named states but no `lifecycle`. | Open what the warning names. Add the missing part if the code has it; if it does not, leave it and say so in your report. |
| `team` | A source has no CODEOWNERS, no `.codeatlas/team.toml` and no proposal, or a proposal file does not parse. | Phase 6c is unfinished. Run it, or fix the TOML the message names. |
| `scaffold` | Never keeps `check` from `DONE`. Lists what the atlas changed from the scaffold: parts dropped, parts moved to another region, flow starts with no flow, landmarks dropped. `WARN` while any change has no note naming the part, `PASS` once each has one. | For each unexplained line, either put the scaffold's choice back or add a `why` note to the repository whose text starts with the id: `"shop/src/payment: no flow starts here; checkout calls it."` |
| `scenes` | Never open (advisory `WARN`). Lists stories with more than eight scenes, flows with more than eight hops between parts, and flows where no step says what it `asks` and `gives`. | Group or split the story (phase 7b), end the flow where the person has their answer (phase 4), and write `asks` and `gives` on the steps that matter (phase 6b). |
| `richness` | The atlas has no notes, no flows or, with three flows or more, no story: phases 4, 5 and 7b are not done. Otherwise advice (`WARN`): reports missing `role:*` tags, `attrs.trigger`, `attrs.engine`, `attrs.protocol`, step `why`, or out-of-range working regions (`3-7`). | `assemble` already filled what the code shows. Write the rest in a fragment, and see what remains with `{{cli}} score <atlas file>`. |

`health` also prints lines starting with `!`. They do not keep the gate open, but read each one:

- **Loop**: things that depend on each other in a circle. Real systems have some. If a link in it is wrong (often a `depends_on` you guessed), fix it. If the loop is real and meant, add a `why` note to one of its links saying why, with evidence. Only a note on a link counts: a note on an entity, however it is worded, does not explain a loop. An explained loop is not reported again.
- **Against the layers**: a link that runs the opposite way from most links between your `layer` groups. Fix the link's direction or kind if it is wrong, fix the layer `order` if the layers are wrong, or add a `why` note to the link if the code does this on purpose.

Then read the warnings, which do not block but usually point at something real:

- `W401` text over budget: tighten it.
- `W402`, `W403`, `W405` an entity with no summary, notes or source: finish it.
- `W407` more than 12 children: add a `cluster` or merge.
- `W408` an entity connected to nothing: link it or drop it.
- `W430` a source with no `commands`: add them to `00-sources.json` (phase 1, step 4).
- `W482` / `W483` unknown `attrs.trigger` or `role:*` tag: pick a canonical name from {{reference}}.

## Owners and team knowledge

`assemble` reads each source's CODEOWNERS, `.codeatlas/team.toml` and your proposal in `<work>/team/<source>.proposed.toml`, writes `teams`, owners, homes, terms, guides and decisions, and prints a `team:` line per source. Things from your proposal stay marked `proposed` until a person copies them into `team.toml`. Never create or edit `.codeatlas/team.toml`: the team owns it. If a source has neither file, say so in your report; do not guess owners from commit authors.

`{{cli}} homes check <atlas file>` lists files that sit outside the home a team agreed for them. Report them; do not move them.

Stop when `check` prints `DONE`. If three rounds in a row close no gate, stop and say which gates are open and why.

## History and health

Then run these once. They write nothing into the atlas: `metrics` and `history` go into overlay files beside it, which the viewer's Code and History layers read, and `health` is what its Health layer shows.

```
{{cli}} metrics <atlas file> --work <work>
{{cli}} history <atlas file> --work <work>
{{cli}} health <atlas file>
```

`metrics` measures line counts, complexity, TODOs and public symbols into `<name>.metrics.overlay.json`.

`history` reads `git log` (the latest 2,000 commits by default, `--commits`) for each source and writes `<name>.overlay.json` next to the atlas; on a partial clone it automatically skips line counts (`--name-only`) so it does not fetch blobs over the network. A source that is not in a git repository is skipped with a message; that is fine, and the atlas is still finished. A shallow clone has little history, so few numbers.

If `history` reports couplings to look at, open the overlay and look at the `couplings` whose `linked` is `false` and that have no `expected`. (`expected` says the atlas already explains the pair: one side is tests, build or CI tooling, or a file generated or published from code, such as a committed API contract.) Those are two things that keep changing in the same commits with no relationship between them or anything they hold. A pair where one holds the other, by parent or because its files lie in the other's folder, is never listed. Such a pair is often a link you missed, or a feature that is built across layers at once. Add one only if you find the line that proves it, then assemble and check again. Otherwise leave it: the viewer shows these couplings on their own.

`health` prints every loop, link against the layers and breach in full, where `check` cuts the list short. Put the counts in your report.

## Runtime names

So that live data can find each thing on the map later, once the atlas has assembled and passes `valid`:

```
{{cli}} live hints <atlas file> --work <work> --out <work>/fragments/90-system.runtime.json
```

It reads logger names, routes and span names from the code and writes them as a fragment, under each entity's `runtime`. Run `assemble` again after it. Then add what the code cannot say, in a fragment of your own: `runtime.service` on each thing that runs as its own process, set to the name it reports as (`OTEL_SERVICE_NAME`, a compose service, a deployment name), when you found that name in the repository. Do not guess one.

## Simulated traffic

Unless the work folder was made with `init --no-sim`, `assemble` also writes `<name>.sim.json` beside the atlas: a simulated environment, so the map shows made-up live traffic along the flows before anything is connected. It is a first guess from the flows and stories. When the repository says something about real traffic (a load test, an SLO, a rate limit, a note on which calls are slow), put it in that file: `load`, a flow's `share`, a station's `ms` or `error_rate`. Leave the rest as it is.

## Before you report

Run `{{cli}} outline <atlas file>` and read it as a newcomer would. Could you draw the system from it? Does each flow read as a story from a trigger to an outcome? Fix what is wrong at its phase.

## Report

Tell the person, briefly:

- where the atlas is, and the counts `assemble` printed;
- the result of each gate, and what `health` and `history` found (or that history was skipped because a source has no git);
- what you inferred without evidence and what you left out on purpose;
- the `team:` lines `assemble` printed: who owns what, and what has no owner;
- what you proposed in phase 6c, and that `{{cli}} team diff <source folder> --work <work>` shows the team what to copy into `team.toml`;
- that it answers plain questions, with `{{cli}} ask <atlas file> "What uses X?"`, and that a coding agent can ask it by itself through `{{cli}} mcp` (docs/agents.md in the CodeAtlas repository);
- how to open it: `{{cli}} view <atlas file> --work <work>`, and that the traffic it shows is simulated until monitoring is connected (docs/live.md).

The work folder holds local paths. It is not meant to be shared or committed.
