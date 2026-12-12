# Phase 5: Notes

Goal: the explanations. The scene shows shapes. The notes are where the atlas says why, and they are what makes it worth opening.

## Aspects

{{vocab.aspects}}

## What to write

| On | Write |
|---|---|
| Every repository and package | A `why`: the reason it exists as a separate thing. Then `how` if the mechanism is not obvious from the summary. |
| Entry points | A `when`: what sets it off and how often. |
| Anything with a constraint | A `rule`, in the words of the repository's own guidance where there is one. House rules from AGENTS.md, CLAUDE.md and contribution guides belong on the entity they govern. |
| Anything fragile or surprising | A `risk`: the trap a newcomer would fall into. Comments saying "careful", "hack", "workaround", "do not", and retry or timeout code are where these live. |
| Anything whose shape is explained by its past | A `history`, only when it explains the present. |
| Important relationships | A note on the link itself, when the channel has a rule or a risk. |

## Rules

- **One statement per note, at most 240 characters.** Two facts are two notes.
- **Evidence on every note you can.** The file and lines you read it in: the comment, the doc paragraph, the code. A summary of a whole file may cite the file without lines.
- **Every `rules` file from the survey's "Read first" list should end up cited by at least one `rule` note.** `{{cli}} check` lists the ones that are not. A rules file that governs only files you ignored (a style guide for the docs site, the rules of a folder of fixtures) has nothing on the map to attach to: leave it uncited and name it in your report. Do not attach its rules to the repository just to close the list.
- **Ignored files can still be cited.** `ignore` only keeps a file out of coverage. AGENTS.md and the docs are often the best evidence there is.
- **Inferred notes are allowed** (rule 1): leave `evidence` off rather than attach a loosely related citation. At least four in five notes should be sourced.
- **Say something a reader could not guess from the name.** "Handles user requests" on `UserController` is noise. "Rejects any request without the bot's shared secret" is a note.
- **Do not restate the summary.**
- **Do not write advice or opinions about the code.** Describe what is, and what its authors say about it.

Write `40-<source>.notes.json`. Each entry repeats only the `id` and adds notes:

```json
{ "entities": [
  { "id": "api/services", "notes": [
    { "aspect": "rule", "text": "Services never import from routes. Routes call services, not the reverse.",
      "evidence": [ { "source": "api", "path": "AGENTS.md", "lines": [22, 24] } ] } ] }
] }
```

If you wrote summaries and notes while doing phase 2, that is fine: this phase is then a pass over every entity asking "is there a why here?".

## Done when

Every entity has a summary and at least one note, and every repository and package has a `why`.
