# Evaluating the skill

The skill's instructions decide how good an atlas is. `codeatlas eval` measures that: it scores an atlas from a skill run against an **expectations file** written by someone who knows the codebase. Change the instructions, run the skill again on the same pinned codebase, score again, compare.

The scorer is deterministic and needs no model. The skill run does need one, so it happens outside the test suite.

## The expectations file

TOML, one per codebase, in `examples/eval/`:

| File | Codebase | Exercises |
|---|---|---|
| `tiny.toml` | `examples/tiny/project` | The hand-written tiny atlas scores 1.00 against it, which checks the scorer. |
| `fastapi-template-backend.toml` | `backend/` of fastapi/full-stack-fastapi-template at `a79cf1c` | python, fastapi, alembic, docker |
| `gin-realworld.toml` | gothinkster/golang-gin-realworld-example-app at `de2be2a` | go, go_web (gin), github_actions, shell_scripts |

A file names things by **path** and **name pattern**, never by id: two runs choose different ids for the same thing.

```toml
name = "gin-realworld"

[target]                       # pinned, so runs compare
repo = "https://github.com/gothinkster/golang-gin-realworld-example-app"
commit = "de2be2ab883217c609a22b3872f200d9fad9cfb9"
source = "realworld"           # the source id to give the skill run

[entry_points]
exhaustive = true              # expect + also_ok is every entry point: precision is scored
also_ok = ["scripts/**"]       # fine to mark, not required

[[entry_points.expect]]
path = "users/routers.go"
trigger_kind = "request"       # recall is broken down by trigger kind
flow = "regist|log ?in"        # optional: a flow starting there must match this

[[links.expect]]
from = { path = "articles" }
to = { path = "users" }
kind = ["depends_on", "calls"] # optional

[[links.expect]]
from = { path = "users" }
to = { kind = ["datastore", "table"] }
kind = ["reads", "writes"]

[externals]
exhaustive = true
also_ok = ["github"]

[[externals.expect]]
name = "sqlite|gorm|database"  # searched in the entity's name and id
kind = "datastore"             # default: datastore or external_service

[[flows.expect]]
trigger = "regist|sign ?up"    # searched in the flow's trigger and name
visits = ["users/routers.go", "users/models.go"]

[behaviour]                    # phase 6b; every list optional
actors = ["client|user"]       # actor entities, by name
tables = ["articles?"]         # table entities, by name

[[behaviour.lifecycles]]
path = "orders/service.py"     # the entity whose code decides the moves
of = "order"                   # searched in the lifecycle's `of`
states = ["paid", "shipped"]   # each must name a state

[[behaviour.verifies]]         # kind is always verifies
from = { path = "users/unit_test.go" }
to = { path = "users" }

[forbidden]
entity_paths = ["vendor/**"]   # no entity may account only for files here
entity_names = ["node_modules"]

[weights]                      # optional; every category weighs 1 by default
links = 2

coverage_target = 90           # coverage at or above this is full marks
```

### How things match

- An entity is **at a path** when one of its source references names the path, a folder above it, or something inside it. `system`, `repository` and `cluster` entities are never at a path, since they hold everything. So a link drawn between two packages matches an expected link between files inside them, and a link drawn between two files matches an expected link between their folders.
- An **entry point** is an `interface` or an entity tagged `entry-point` (not `minor-entry`). It reaches an expected path when it is at the path or is an `interface` with a `calls` link straight to something that is: an API interface linked to its handler counts for the handler's file. A module that only imports the handler's package does not.
- A **link** matches when its kind is accepted and both ends are the things described. `name` is a case-insensitive regular expression.
- A **flow** matches when its trigger or name matches and some step is at each `visits` path.
- A **lifecycle** matches when an entity at its `path` has a `lifecycle` whose `of` matches and whose states (id or name) match every `states` pattern.

## The score

| Category | Recall | Precision | Score |
|---|---|---|---|
| `entry_points` | expected entry points reached | atlas entry points that were expected or `also_ok`, when `exhaustive` | F1, or recall |
| `links` | expected links found | not scored: a good atlas has many links nobody listed | recall |
| `externals` | expected stores and services found | atlas stores and services expected or `also_ok`, when `exhaustive` | F1, or recall |
| `flows` | expected flows found | not scored | recall |
| `behaviour` | expected actors, tables, lifecycles and `verifies` links found | not scored | recall |
| `forbidden` | | | 1, or 0 if anything forbidden is an entity |
| `gates` | gates of `codeatlas check` that pass | | passed / all |
| `coverage` | | | lowest source coverage / `coverage_target`, at most 1 |

The overall score is the weighted mean. `gates` and `coverage` need the source folder (`--root` or `--work`); without one they are left out and the text says so.

Categories are registered with `@category("name")` in `src/codeatlas/evaluate/score.py`; a plugin adds one through the `codeatlas.eval` entry point group.

## Run it

1. **Pin the codebase.**

   ```
   git clone https://github.com/gothinkster/golang-gin-realworld-example-app rw
   git -C rw checkout de2be2ab883217c609a22b3872f200d9fad9cfb9
   ```

2. **Install the version of the skill under test**, in an empty folder the agent works from:

   ```
   codeatlas skill install --profile claude --target .claude/skills/codeatlas
   # or, for any other agent:
   codeatlas skill install --profile generic --target .codeatlas/skill
   ```

3. **Ask the agent**, in a fresh session, with the source id the expectations name:

   > Map `<path>/rw` with CodeAtlas as the source `realworld`. Write the atlas to `out/realworld.atlas.json` and use `out/work` as the work folder.

   For the generic profile, point the agent at `.codeatlas/skill/CODEATLAS.md` first. Do not help it: the point is to measure the instructions.

4. **Score.**

   ```
   codeatlas eval out/realworld.atlas.json --expect examples/eval/gin-realworld.toml --work out/work
   codeatlas eval out/realworld.atlas.json --expect examples/eval/gin-realworld.toml --work out/work --format json > run-a.json
   ```

   `-v` also lists what matched and which entity matched it. `--min-score 0.8` exits 1 below that, for scripts.

## Compare two versions of the instructions

1. Check out version A of the instructions (a commit or branch of CodeAtlas), install the skill, do a run, score it into `a.json`.
2. Check out version B, install, run in a **fresh** session and a fresh work folder, score into `b.json`.
3. Compare per category, not only the overall score:

   ```
   jq -r '.categories[] | [.name, .score, .recall, .precision] | @tsv' a.json
   jq -r '.categories[] | [.name, .score, .recall, .precision] | @tsv' b.json
   ```

Runs vary. One run each says little: do three for each version on the same codebase and model, and compare the means and the spread. Read the `missed` and `unexpected` lines as well, since they say *what* changed: a new instruction that adds flows but loses entry points shows up there before it shows up in the score.

Record with each result: the CodeAtlas commit of the instructions, the profile, the model, the codebase commit, and the date. `meta.generator` in the atlas holds the profile and model when the agent passed them to `assemble`.

### A first run

One run on `gin-realworld.toml`, generic profile, at the commit that added `codeatlas eval`: score 1.00, every gate passing, 10 entities, 17 links, 5 flows, 2 stories. Phase 6b (actors, tables, lifecycles, tests) was skipped, and nothing scored it then. With the `behaviour` category and gate added since, the same atlas scores 0.88 (behaviour 0/3) and `check` warns under `behaviour` about the test files and the missing actor. Treat this as a smoke test, not a baseline: the same agent wrote the expectations and did the run, so the expectations measure what that agent thought mattered. A baseline needs expectations written by someone who has not seen a run, and three runs in fresh sessions.

## Write expectations for a new codebase

Read the code first, without the skill. List what a newcomer must learn: where work starts, the five to ten links that carry the main flows, every store and outside service, the three to six things people do with it. Leave out what a good atlas may reasonably draw differently. Prefer folders to files in `links`, so a package-level atlas is not punished for being package-level. Pin the commit, and say in `why` what each expectation is for, so the next person can tell a wrong expectation from a weak run.
