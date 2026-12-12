# Field guide: Task (Taskfile)

Assumes Task 3 (`version: '3'`). Written from knowledge of the tool, not checked against a live doc.

## What the files mean

- **`Taskfile.yml` is a command menu in YAML.** Each key under `tasks:` is a command. The survey gives one `task-pipeline` candidate per Taskfile, named by its public tasks; `internal: true` tasks are counted in `detail` only.
- **`deps:` run before the task, in parallel.** `cmds:` run in order, and a `- task: other` item calls another task in sequence. Both are dependency rows (`Taskfile.yml:test -> [task] build`); `docker:up` names a task in an included file.
- **`includes:`** brings in another Taskfile under a namespace, by file or by folder. Each is a reference, and the included file is read as a Taskfile whatever its name. It gets a candidate of its own only if it is itself named `Taskfile.yml`.
- **`sources:` / `generates:`** make a task skip itself when nothing changed (state in `.task/`, ignored). `status:` and `preconditions:` are shell checks.
- **Variables**: `vars:` and `{{.NAME}}` are Task's templates; `env:` sets the environment of commands; `dotenv:` loads files. Collected as `env` literals: `$NAME` in a command that no `env:`/`vars:` block declares, and names under `requires: vars:`.

## Where execution starts

`task <name>` in the Taskfile's folder or below it. Bare `task` runs the task named `default`. Commands run in the Taskfile's folder unless the task or the include sets `dir:`.

## Links, visible and not

- Visible: `deps`, `task:` calls, `includes`, a script file named in a command (reference, only if the file exists).
- Invisible: tools called by name (`go`, `docker compose`, `npm`), where the menu hands over to another stack; `{{.NAME}}` values that come from the command line or the environment; tasks built with `for:` loops or wildcard names (`build:*`); remote includes (a URL).

## Story skeleton

Person or CI runs `task deploy` -> Task merges included Taskfiles and dotenv files -> `deps` run in parallel -> `cmds` run in order, each in a shell, some calling other tasks -> a command starts a build tool, a script or a cloud CLI -> `status`/`sources` may skip the work entirely.

## Traps

- One entity per Taskfile, not per task. Link it to what the important tasks build, run or deploy.
- `deps` are parallel: two deps that write the same files are a race, not a sequence.
- A script path is resolved from the Taskfile's folder upwards; `dir:` may point elsewhere.
- Only block-style YAML is read. Tasks written in flow style (`{cmds: [...]}`) are missed.
