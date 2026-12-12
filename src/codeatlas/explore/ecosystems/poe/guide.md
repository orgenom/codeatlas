# Field guide: Poe the Poet

Assumes poethepoet 0.24 or later. Only `[tool.poe]` in pyproject.toml; a separate `poe_tasks.toml` is not read. Written from knowledge of the tool.

## What the files mean

- **`[tool.poe.tasks]` is a command menu inside the Python manifest.** A task is a command string, a list (a sequence), or a table: `cmd` (a program), `shell` (a shell line), `script` (`package.module:function`, called in the project's environment), `sequence`, `ref`. The survey gives one `task-pipeline` candidate per pyproject.toml, named by its tasks; names starting with `_` are helpers and left out of the names.
- `deps`, `ref` and task names inside a sequence are dependency rows (`pyproject.toml:release -> [task] check`).

## Where execution starts

`poe <task>` (often `poetry run poe` or `uv run poe`) from anywhere in the project.

## Links, visible and not

- Visible: `script = "pkg.mod:func"` (reference to the module's file, looked for beside the manifest and under `src/`), script files named in a command (references).
- Invisible: tools called by name (`pytest`, `ruff`, `alembic`); `env`/`envfile` settings; `uses` (one task's output as another's variable); arguments.

## Story skeleton

`poe release` -> `deps` first -> each step of the sequence in order -> a `cmd` starts a tool, a `script` calls a Python function in the project.

## Traps

- A `script` task is application code with a second way in: note the function as an entry.
- The pyproject.toml is already the `python-project` unit. This adds no unit: one entity.
