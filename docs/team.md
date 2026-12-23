# Team knowledge: owners, homes, words, decisions, guides

An atlas says what the code is and how it runs. A team also needs to know **who to ask**, **how to start**, **where a new thing goes**, **what the team's words mean**, **why it was built this way** and **how to do the common jobs**. CodeAtlas reads both from the repository rather than asking anyone to type them into the atlas, following the rules agreed in the team-roles design:

- The repository stays the source of truth. CODEOWNERS is read as it is.
- What people write survives every re-run. Their file is never written by a tool.
- Every answer says where it came from (`codeowners`, `team-file` or `proposed`), and team knowledge carries a status: `agreed` (a person wrote it in `team.toml`), `read` (read from the team's own files: decision records, a glossary, CodeTour) or `proposed` (the skill suggested it and nobody has agreed yet).
- Teams and contacts, never per-person metrics.

## Where the facts come from

| Fact | Read from | Precedence |
|---|---|---|
| Owners of files | `.github/CODEOWNERS`, `CODEOWNERS` or `docs/CODEOWNERS`, first found, as GitHub reads it. | Decides every file it has a matching line for, even a line with no owners (nobody). |
| Owners of the rest | `[[owner]]` in `.codeatlas/team.toml` in the source's root. | Fills files no CODEOWNERS line matches, and entities with no files (an external service, a client). |
| Team names and contacts | `[[team]]` in the team file. A CODEOWNERS handle no team claims becomes a team named after the handle. | |
| Reviewers per component | `.github/component_owners.yml` (the component-owners action). `codeatlas team scan` prints it as a proposal: one `[[team]]` per component with the listed people as `handles`, and an `[[owner]]` row for its path. | Nothing until a person copies it into the team file. The map shows a team per part, never one owner per person. |
| Links | `[[link]]` in the team file, and links the skill read in the repository. | |
| Run commands | `commands` the skill writes from the survey, then `[[command]]` in the team file, which replaces the skill's command for the same verb. | The team file wins. |
| Homes (where things go) | `[[home]]` in the team file. Health is measured from the files on every run. | Agreed homes beat proposed ones with the same id. |
| Words | `[[term]]` in the team file; `GLOSSARY.md`, `docs/glossary.md` and similar are read (`read`). | Agreed, then read, then proposed. |
| Decisions | Decision records in `docs/adr`, `doc/adr`, `docs/decisions` or the folder `.adr-dir` names, in adr-tools or MADR format; `[[decision]]` in the team file links them with `affects`. | The team file's `affects` wins. |
| Guides | CodeTour files in `.tours`, `.vscode/tours`, `.github/tours` (`read`); `[[guide]]` in the team file (tours and recipes). | |
| Stage, sensitivity | `[[entity]]` in the team file: `stage` (experimental, production, deprecated) and `tags` such as `pii` or `payment`. | |
| Proposals | `<work>/team/<source>.proposed.toml`, written by the skill's Team phase, or `.codeatlas/team.proposed.toml` in the repository (a pull request flow). | Always below the team file. |

## The team file

`.codeatlas/team.toml` lives in the root of the repository it describes and is reviewed in pull requests like code. The `.codeatlas` folder is never counted as code to map.

```toml
needs = ["python>=3.11"]           # plain keys first: in TOML a key after a [[table]] belongs to it

[[team]]
id = "notify"
name = "Notifications"
contact = "#todo-notify"            # shown wherever this team is named
handles = ["@tinytodo/notify"]      # CODEOWNERS owners this team stands for
links = [{ kind = "runbook", url = "https://example.invalid/runbooks/mail", label = "Mail runbook" }]

[[owner]]                           # path (CODEOWNERS pattern), or entity, group or tag
entity = "todo/client"
team = "api"                        # or teams = ["a", "b"]

[[link]]                            # on = an entity or group id, or path = the deepest entity covering it
path = "app/mailer.py"
kind = "dashboard"                  # docs, design, runbook, dashboard, board, chat, repo, or your own
url = "https://example.invalid/dash/mail"
label = "Mail delivery"

[[command]]
does = "test"                       # setup, build, test, run, lint, deploy, or your own verb
cmd = "pytest tests"
cwd = "."
note = "Needs Docker for the store tests."
```

### Homes: where a new thing goes

A home says where one kind of thing lives and how it is named. Words in braces stand for one folder or one part of a name; the same word twice must match the same text. `{nn}` is digits, `*` and `**` are globs.

```toml
[[home]]
id = "sfx"
for = "sound effect"
aliases = ["sfx", "sound"]
where = "assets/audio/sfx/{area}/"
name = "sfx_{area}_{thing}_{nn}.ogg"
limits = { max_kb = 512 }
summary = "One-shot sounds. Mono, 44.1 kHz."
example = "assets/audio/sfx/ui/sfx_ui_click_01.ogg"
recipe = "add-sfx"                   # a guide below
owner = "audio"
```

On every run CodeAtlas measures how the files already there follow it (`health`: how many follow, and up to 50 that do not, each with why: folder, name, format or size). `codeatlas homes check` prints that and, with `--strict`, fails CI when an agreed home is broken. It never moves a file.

### Words, decisions, guides, stage

```toml
[[term]]
term = "Reminder"
means = "An e-mail sent when a to-do with a due date is saved."
maps = ["todo/server/mailer"]        # entities or groups it names in the code

[[lens]]                             # a viewpoint of your own, built on one of the 7 in the core pack
id = "mail-on-call"
name = "Mail on call"
from = "ops"
start = "todo/server/mailer"

[[decision]]                         # link a decision record the reader found to what it shaped
id = "tinytodo/adr-0001"
affects = ["todo/db", "todo/server/store"]

[[guide]]                            # a recipe: the steps of a common job
id = "add-icon"
kind = "recipe"
name = "Add an icon"
for = ["designer", "artist"]

[[guide.beats]]
kind = "edit"
caption = "Draw the icon and save it here as icon_<name>.svg."
home = "icon"

[[guide.beats]]
kind = "edit"
caption = "Add its file name to ICONS so the routes serve it."
show = { source = "tinytodo", path = "app/api.py", find = "ICONS = [" }   # cited by quote, so lines stay right

[[entity]]
id = "todo/db/todo"
tags = ["user-text"]                 # sensitivity: secret, payment, pii, public-api, user-text, telemetry
stage = "production"
```

`examples/tiny/project` has a full example beside a CODEOWNERS file, a decision record, a glossary and a CodeTour.

## Viewpoints

The core pack ships 7 viewpoints in `packs/core/lenses/`: newcomer (Start here), programmer (Build), designer (Design), qa (Test), ops (Run), security (Secure) and data (Data). Each asks one question of the map and is a starting view, never a wall. It may set what colours the scene, `links` (link kinds to make `bright` or `dim`), `names` (filter queries whose matches are named first), `bounds` (runtime boundary kinds to draw: `process`, `container`, `network`), which layers are on, a filter, how deep to open, plain or code labels, `empty` (what to say when the map cannot answer) and the questions it asks first. It never sets size, place or shape: `height` is ignored since 0.5.0. The 0.4.0 ids `product`, `support` and `writer` now open newcomer, `contributor` and `lead` open programmer and `artist` opens designer, in links, team files and `from`. Packs can add viewpoints; a team adds its own with `[[lens]]` and `from`.

## Commands

| Command | Does |
|---|---|
| `codeatlas assemble <work>` | Folds both files in while assembling, and prints one `team:` line per source: files owned, from which file. |
| `codeatlas team apply FILE --root ID=PATH` | Refreshes teams, owners, links and commands on a finished atlas. Cheap and model-free, so CI can run it on every merge. |
| `codeatlas team who FILE PATH-OR-ID` | Which team owns a file or an entity, how to reach them, and the file and line that decided it. `--format json` for agents. Exits 1 when nobody does. |
| `codeatlas team scan <work>` | What the Team phase of the skill starts from: home candidates, glossary and repeated words, decision records, tours, asset sets, recipe candidates from git, unowned entities, deprecation and sensitivity hints. |
| `codeatlas team diff <source folder> [--work <work>]` | What the proposals add or change against `team.toml`, as TOML a person can paste. |
| `codeatlas ask FILE "Where does a new icon go?"` | Answers the questions each role asks: where does … go, who owns …, where is …, what uses …, what does … use, how does … work, what breaks if … goes down, what breaks if I change …, how do I add …, how do I run it, what does … mean, where do I start, what is untested, where is sensitive data. Every answer says how sure it is. `--all` shows whole lists, `--format json` is for programs, and [coding agents](agents.md) can ask by themselves. |
| `codeatlas where FILE THING` | Short for `ask "Where does a new THING go?"`. |
| `codeatlas homes list|check FILE` | Homes with their health; `check --strict` exits 1 when an agreed home is broken. |
| `codeatlas publish FILE --one-file` | One HTML file holding the viewer and the atlas. Send it, or put it on a shared drive: a teammate opens it by double-clicking, with nothing to install and no server. It is as private as where you put it, and it does not update itself: publish again to refresh it. `--out` names the file or the folder for it (default: the site's title, here). |
| `codeatlas publish FILE --out site/` | A static site: the viewer, the atlas, its overlays and `site.json`, for a link the whole team opens. `--ci cloudflare` prints a workflow that rebuilds it on every merge and deploys it to Cloudflare Pages behind Cloudflare Access (a private link, free for up to 50 people, sign-in by emailed code). `--ci github` does the same for GitHub Pages, which is public to anyone with the link unless the repository is on GitHub Enterprise Cloud. |

## Sharing the map

The people who use the map should not have to run anything. Two ways, both one command:

- **A file**: `codeatlas publish team.atlas.json --one-file` writes `Team map.html` (named after the atlas). Attach it to a message or drop it on a shared drive; opening it shows the map. Good for a few people, or for a snapshot.
- **A link**: `codeatlas publish --ci cloudflare` prints a GitHub Actions workflow, with the one-time setup in its comments. Every merge refreshes ownership, homes and history and redeploys, so the link is always current. Teammates sign in with their email once. The same workflow also keeps the one-file copy as a build artifact, for people outside the link.

Either way the map says when the code has moved on since the atlas was made, and source links go to the git host, which asks for its own sign-in.

## In the atlas

- `teams`: `id`, `name`, `summary`, `contact`, `handles`, `links`.
- `owner_rules`: every rule that was read, in order, with `origin`, the `file` and `line`.
- `entities[].owners`: `team`, `share` (the fraction of the entity's files that team owns) and `origin`. A repository owned half by one team and half by another says exactly that.
- `entities[].links`, `groups[].links`, `sources[].links`.
- `sources[].commands` and `sources[].needs`: the run-it card.
- `homes`, `terms`, `lenses`, `guides`, `decisions`, each with a `status`; `entities[].stage`; sensitivity as tags.
- `asset_set` entities (a folder of one kind of asset, with `files`, `bytes` and `unused` metrics) and `loads` relationships from the code that names them.

Checks: `E220` (an owner names an unknown team), `E221` (an owner rule names an unknown source, entity or group), `E222` (team knowledge names something that is not there), `W430` (a source with no commands), `W431` (an agreed home has files outside it), `I404` (entities with code and no owner), `I405` (proposals waiting), `I406` (decision records linked to nothing). The skill's `team` gate wants each source to have ownership written down or proposed.

## In the viewer

Selecting anything shows who looks after it, with the contact and where that came from, its links, and for a repository the run-it card with a copy button. **Colour → Team** colours the scene by the team that owns the most of each thing, and the filter understands `owner:<team>` and `owner:nobody`.
