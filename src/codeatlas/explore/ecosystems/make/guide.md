# Field guide: Make

Assumes GNU make 4. Written from knowledge of the tool, not checked against a live doc.

## What the files mean

- **A Makefile is the repository's command list as often as it is a build.** `make test`, `make deploy`: the targets under `.PHONY` are commands, not files. The survey gives one `task-pipeline` candidate per `Makefile`/`GNUmakefile`, named by its phony targets, with the default goal in `detail`.
- **A rule is `target: prerequisites`, then tab-indented recipe lines.** A prerequisite that is itself a target is a task dependency (survey: `Makefile:test -> [task] build`). One that is a file means "rebuild when it changes" and is not listed.
- **`include x.mk` pastes another file in.** Its targets belong to the including Makefile (the candidate says `+N from included files`). `*.mk` files get no candidate of their own.
- **Each recipe line is a separate shell.** `$(VAR)` is make's, `$$VAR` is the shell's.
- **Environment names**: `NAME ?= default` (the environment wins), `ifdef`/`ifndef NAME` and `$(origin NAME)` on a name the file never sets, and `$$NAME` in a recipe. `$(NAME)` used but never set is left out: make cannot tell the environment from `make NAME=x`.

## Where execution starts

`make <target>` in the folder of the Makefile, by a person or a CI step. Bare `make` builds `.DEFAULT_GOAL`, else the first target. Prerequisites run first, left to right (in parallel with `-j`).

## Links, visible and not

- Visible: `include` (reference), `$(MAKE) -C dir` and `cd dir && $(MAKE)` (reference to that folder's makefile), a script or program file named in a recipe (reference, only if the file exists), target prerequisites (dependency rows).
- Invisible: tools a recipe calls by name (`docker compose up`, `npm run build`, `go test`): that is where the Makefile hands over to another stack, and only reading the recipe shows it. Targets and paths built from variables or `%` patterns. `$(shell ...)` output. Variables passed down to a sub-make.

## Story skeleton

Person or CI runs `make deploy` -> make reads the Makefile and its includes -> prerequisites first (`build` -> `lint`, generated files) -> each recipe line runs in a shell -> the recipe starts a compiler, a script in `scripts/`, a container tool or a sub-make -> exit code decides whether the next target runs.

## Traps

- Do not make an entity per target. One "developer commands" entity per Makefile, and relationships from it to what the important targets build, run or deploy.
- A Makefile in a C or C++ project is the build itself (the `cpp` pack calls it configuration); in most other repositories it is a thin command menu. Read the recipes before deciding.
- `Makefile.am` and `Makefile.in` are automake's inputs, not makefiles: the pack ignores them.
- The same command often exists three times (Makefile target, package script, CI step). They are one operation: link them, do not triplicate.
- A script reference is resolved from the Makefile's folder upwards. A recipe that does `cd` first may mean another file.
