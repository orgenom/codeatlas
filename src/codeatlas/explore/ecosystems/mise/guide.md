# Field guide: mise and asdf

Assumes mise 2024 or later and the asdf `.tool-versions` format. Written from knowledge of the tools.

## What the files mean

- **`.tool-versions` and the `[tools]` table of `mise.toml` pin toolchain versions** (`node 20`, `python 3.12`). They are configuration: they start nothing. The survey lists each as a `mise-tool` literal with the version in its detail. Compare them with the versions CI and the Dockerfiles use.
- **`[env]` in `mise.toml` sets variables** for every command run in the folder. It is a place configuration comes from, not a read.
- **`[tasks.name]` makes mise a task runner too**: `run` is a shell line, `depends` lists tasks that run first. The survey gives one `task-pipeline` candidate per file and `mise.toml:build -> [task] lint` rows.

## Where execution starts

Nowhere for the tool pins: the shell hook puts the pinned versions on `PATH` when someone enters the folder. Tasks start with `mise run <task>`.

## Links, visible and not

- Visible: a script file named in a task's `run` (reference).
- Invisible: file tasks (executable files under `mise-tasks/` or `.mise/tasks/`), tasks in `.config/mise/`, tools named in `run` lines, `[env]` values other files rely on.

## Traps

- Not an entity of the architecture. Use it as evidence for the technology of other entities.
- A version here and a different one in CI or a Dockerfile is a finding worth a note.
