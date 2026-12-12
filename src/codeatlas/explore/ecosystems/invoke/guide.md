# Field guide: Invoke and Fabric

Assumes Invoke 2 and Fabric 2 or later. Written from knowledge of the tools.

## What the files mean

- **`tasks.py` (Invoke) or `fabfile.py` (Fabric) is a command menu in Python.** Each function under `@task` is a command; its first argument (`c`, `ctx`) runs shell lines with `c.run("...")`. The survey gives one `task-pipeline` candidate per file with the task count.
- The pack switches on only when the file imports `invoke` or `fabric`: `tasks.py` is also the usual name of a Celery tasks module.
- Fabric tasks run their commands on remote hosts over SSH: a `fabfile.py` is a deployment script.

## Where execution starts

`invoke <task>` (or `inv`, `fab`) from the folder of the file. `@task(pre=[build])` runs other tasks first; `default=True` marks the task a bare `invoke` runs.

## Links, visible and not

- Visible: Python imports (from the `python` pack).
- Invisible: everything inside `c.run("...")`: the tools, scripts and hosts are strings. `pre=`/`post=` chains and `Collection` namespaces are not read. A `tasks/` package is not read.

## Story skeleton

`invoke deploy` -> `pre` tasks -> the function body -> `c.run` starts shell commands locally (Invoke) or on each host (Fabric).

## Traps

- The python pack reports the same `@task` lines as `queue-task`. In an Invoke or Fabric file that candidate is wrong: drop it.
- One entity per file, beside the other build and deploy tooling.
