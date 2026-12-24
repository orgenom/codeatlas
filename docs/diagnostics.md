# Diagnostics

Every finding has a stable code, a severity, a JSON pointer to the value and usually a hint.
`codeatlas validate --format json` returns them as data.

Checks run in passes: structure, references, vocabulary, lint, then the optional source checks.
A pass only runs when the earlier ones found no errors.
Exit code is 0 when there are no errors, 1 when there are, and 2 with `--strict` when there are warnings.

## Structure

| Code | Meaning |
|---|---|
| E001 | The file cannot be read or is not JSON. |
| E100 | The document does not fit the schema: a missing or misspelt field, a wrong type, a bad id. An entry that has an id but lacks its kind or name (usually a fragment adding notes to an id nothing defines) gets one E100 that says no entry with that id exists. |
| E101 | The `atlas_version` is not one this validator reads. This release reads 0.1.x and 0.2.x. |
| W102 | The atlas declares an older format than the features it uses, for example `0.1.0` with stories. |
| W103 | A deprecated field is set. It is accepted and ignored: `layout.explode.by` since 0.2.0. |
| W104 | The file is from a later patch of the format, and holds a field or a word this release does not know. It was left out, or drawn plainly, and everything else is shown. Update CodeAtlas to see it. |
| I101 | Information only, nothing to do: the atlas uses features newer than 0.1.0 and its `atlas_version` is new enough for them. Names the oldest format that has them all, and which features those are. |

### Format versions

Every format release only added to the one before, so a 0.2 validator reads 0.1.x files unchanged.
A file from a later patch (0.2.9 read by a release that knows 0.2.1) opens too, without what is new in it (W104). A later minor does not open (E101). [The rule](atlas-format.md#versioning) says which change gets which number.
The validator works out the oldest format that has everything an atlas uses (stories, constraints, lifecycles, flow forks and rejoins, step `carries` and `state`, the kinds `actor`, `table`, `verifies` and `notifies`, the tags `minor-entry` and `standalone`, `teams` and `owner_rules`, entity `owners`, `links` on sources, entities and groups, source `commands` and `needs`, entity `runtime` hints, a constraint's `except`, `evidence` and `notes`, and `better`, `kind`, `source` and `formula` on a metric definition all came in 0.2.0, and step `asks` and `gives` in 0.2.1).
When the atlas declares that version or a later one it says so as I101.
When it declares an older one it is W102 instead, which names each newer feature and where it is first used.

W102 is a warning rather than an error on purpose.
This validator and the viewer read such a file correctly, and the 0.2 features shipped for a short while before the version was bumped, so atlases written then say `0.1.0`.
The risk is only to an older reader, which rejects the unknown fields, so `--strict` (and CI) fails on it while a plain `validate` still passes.
Fix it by setting `atlas_version` to the version the message names; `codeatlas assemble` always writes the current one.

## References

| Code | Meaning |
|---|---|
| E201 | Duplicate id. |
| E202 | An entity's parent does not exist. |
| E203 | An entity is its own ancestor. |
| E204 | A relationship end is not an entity. |
| E205 | A group member is not an entity. |
| E206 | A group's parent does not exist, or the groups form a loop. |
| E207 | A reference names a source that is not declared. |
| E208 | A flow step is `at` an entity that does not exist. |
| E209 | A flow step is `via` a relationship id that does not exist. |
| E210 | A step's relationship does not touch the entity the step is at. |
| E211 | A line range on a glob or directory, or an invalid range. |
| E212 | `layout.near` names an unknown entity. |
| E213 | A style rule matches on an unknown group or source. |
| E214 | A story beat plays a flow id that does not exist. |
| E215 | A story moment is `at` an entity that does not exist. |
| E216 | A flow's `forks` or `rejoins` names an unknown flow, itself, or a step that flow does not have. |
| E217 | A lifecycle has a duplicate state id, or a transition names a state it does not have. |
| E218 | A flow step's `state` names an entity without a lifecycle, or a state it does not have. |
| E219 | A constraint selector names an unknown entity or group, or an `except` entry names an unknown relationship id. |
| E220 | An entity's `owners` or an owner rule names a team that is not in `teams`. |
| E221 | An owner rule names an unknown source, entity or group. |
| E222 | Team knowledge names something that is not there: a home's source, entity or recipe, a term's `maps`, a lens's `from` or `start`, a guide's `for` lens or a beat's `at`/`home`, a decision's `affects` or `superseded_by`. |

## Vocabulary

| Code | Meaning |
|---|---|
| E301 | Unknown kind, aspect or explode target. |
| E302 | Unknown shape. |
| E303 | A param that no shape of that category has. Usually a typo. |
| E304 | A param value of the wrong type. |
| E305 | A param value outside its range. |
| E306 | An invalid binding. |
| E307 | A colour that is neither hex nor a theme token. |
| E308 | A shape of the wrong category for where it is used. |
| W301 | A name from a pack that is not loaded, so it could not be checked. |
| W302 | A pack is used but not listed in `extensions`. |
| W304 | A visual sets a shape together with a param that shape does not have. |
| W305 | A binding reads a field that nothing it applies to has. |

## Lint

| Code | Meaning |
|---|---|
| W401 | Text over its budget. |
| W402 | An entity without a summary. |
| W403 | An entity without notes, or an atlas where none has any. |
| W405 | An entity without a source reference. Not reported for an `external_service`, a `cluster`, an `actor` or anything with `origin: external`, which have no code of their own. |
| W407 | More children than a readable scene holds (12 by default). |
| W408 | A top-level entity with no children that is connected to nothing. Entities inside a codebase are W420. |
| W409 | An entry point that appears in no flow. |
| W420 | An entity inside a codebase with no relationship at it or inside it, and in no flow. Reported once, at the topmost such entity. The tag `standalone` excuses it. |
| W421 | A `minor-entry` with no `when` note, or tagged `entry-point` as well. |
| W410 | A metric with no entry in `metric_defs`. |
| W411 | An empty group. |
| W412 | A relationship from an entity to itself. |
| W413 | A flow whose first step is not at an entry point (an `interface`, or an entity tagged `entry-point`). |
| W414 | The atlas has flows but marks no entry point at all. Reported once, in place of a W413 per flow. |
| W415 | A story that plays fewer than two different flows. |
| W416 | A choice whose branches are all empty. |
| W430 | A source with no `commands`: nothing says how to set it up, build, test or run it. Reported only when the atlas has `teams` or gives commands for another source. |
| W431 | An agreed home has files outside it: things of that kind that do not sit where the team said they go. `codeatlas homes check` lists them. |
| W482 | An entity sets `attrs.trigger` to a value outside the canonical trigger vocabulary (`person`, `request`, `timer`, `event`, `pipeline`, `lifecycle`). |
| W483 | An entity carries a `role:*` tag that is not in the core role vocabulary. |
| I401 | A note without evidence. Viewers mark it as inferred. |
| I402 | A relationship without evidence. |
| I403 | Three or more flows and no story. |
| I404 | The atlas has teams, but some entities with source files have no owner. Reported once. |
| I405 | Proposals are waiting for a person: owners, homes, terms, guides or decisions marked `proposed`. `codeatlas team diff` shows what to copy into `team.toml`. |
| I406 | Decision records that affect nothing on the map. Link them with `affects`. |

## Sources (with `--check-sources`) and child atlases (with `--follow`)

| Code | Meaning |
|---|---|
| E501 | A referenced path does not exist in the source. |
| E502 | A line range runs past the end of the file. |
| W501 | No local folder was given for a source, so its paths were not checked. |
| E601 | A linked child atlas was not found. |

## Gates (`codeatlas check`)

`codeatlas check` runs everything above and then evaluates the gates: `valid`, `description`, `sources`, `entry-points`, `flow-starts`, `stories`, `coverage`, `evidence`, `joined`, `connected`, `health`, `behaviour` and `team`.
Its exit code is 0 only when every gate passes. See [the skill](skill.md#finished-means-the-gates-pass).

## Overlay files

`codeatlas validate` reads any file named `*.overlay.json` or `*.runtime.json` (or any file, with `--overlay`) as an overlay. It uses E001, E100 and E101 as an atlas does, and these:

| Code | Meaning |
|---|---|
| W701 | The overlay names an entity id the atlas does not have. The viewer skips it. Regenerate the overlay after the atlas changes. |
| W702 | A metric in `entities` has no entry in `metric_defs`. |
| I701 | No atlas was found beside the overlay (or it was not valid), so its entity ids were not checked. Name one with `--atlas`. |

## The viewer (`codeatlas view`)

The viewer runs the same check as `codeatlas validate` and shows its findings. It checks once per version of the file, on a thread of its own, so a very large atlas does not hold the page up.

| Code | Meaning |
|---|---|
| I900 | The check had not finished when the page started, so the map opened without its findings. Run `codeatlas validate` on the atlas for them. |
