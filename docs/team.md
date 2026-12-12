# Team knowledge: owners, links and run commands

An atlas says what the code is and how it runs. A team also needs to know **who to ask** and **how to start**. CodeAtlas reads both from the repository rather than asking anyone to type them into the atlas, following the rules agreed in the team-roles design:

- The repository stays the source of truth. CODEOWNERS is read as it is.
- What people write survives every re-run. Their file is never written by a tool.
- Every answer says where it came from (`codeowners`, `team-file` or `proposed`).
- Teams and contacts, never per-person metrics.

## Where the facts come from

| Fact | Read from | Precedence |
|---|---|---|
| Owners of files | `.github/CODEOWNERS`, `CODEOWNERS` or `docs/CODEOWNERS`, first found, as GitHub reads it. | Decides every file it has a matching line for, even a line with no owners (nobody). |
| Owners of the rest | `[[owner]]` in `.codeatlas/team.toml` in the source's root. | Fills files no CODEOWNERS line matches, and entities with no files (an external service, a client). |
| Team names and contacts | `[[team]]` in the team file. A CODEOWNERS handle no team claims becomes a team named after the handle. | |
| Links | `[[link]]` in the team file, and links the skill read in the repository. | |
| Run commands | `commands` the skill writes from the survey, then `[[command]]` in the team file, which replaces the skill's command for the same verb. | The team file wins. |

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

`examples/tiny/project` has a full example beside a CODEOWNERS file.

## Commands

| Command | Does |
|---|---|
| `codeatlas assemble <work>` | Folds both files in while assembling, and prints one `team:` line per source: files owned, from which file. |
| `codeatlas team apply FILE --root ID=PATH` | Refreshes teams, owners, links and commands on a finished atlas. Cheap and model-free, so CI can run it on every merge. |
| `codeatlas team who FILE PATH-OR-ID` | Which team owns a file or an entity, how to reach them, and the file and line that decided it. `--format json` for agents. Exits 1 when nobody does. |

## In the atlas

- `teams`: `id`, `name`, `summary`, `contact`, `handles`, `links`.
- `owner_rules`: every rule that was read, in order, with `origin`, the `file` and `line`.
- `entities[].owners`: `team`, `share` (the fraction of the entity's files that team owns) and `origin`. A repository owned half by one team and half by another says exactly that.
- `entities[].links`, `groups[].links`, `sources[].links`.
- `sources[].commands` and `sources[].needs`: the run-it card.

Checks: `E220` (an owner names an unknown team), `E221` (an owner rule names an unknown source, entity or group), `W430` (a source with no commands), `I404` (entities with code and no owner).

## In the viewer

Selecting anything shows who looks after it, with the contact and where that came from, its links, and for a repository the run-it card with a copy button. **Colour → Team** colours the scene by the team that owns the most of each thing, and the filter understands `owner:<team>` and `owner:nobody`.
