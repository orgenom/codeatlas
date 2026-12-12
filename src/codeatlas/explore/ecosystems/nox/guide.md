# Field guide: nox

Assumes nox 2023 or later. Written from knowledge of the tool.

## What the files mean

- **`noxfile.py` is plain Python.** Each function under `@nox.session` is a command run in its own virtual environment. The survey gives one `task-pipeline` candidate per noxfile with the session count; open the file for the names.
- `session.install(...)` fills the environment, `session.run(...)` starts a tool. `.nox/` holds the environments and is ignored.

## Where execution starts

`nox -s <session>`, by a person or CI. Bare `nox` runs `nox.options.sessions` if set, else every session.

## Links, visible and not

- Visible: Python imports in the noxfile (from the `python` pack).
- Invisible: the commands inside `session.run("pytest", ...)`: they are string arguments, so neither the tool nor a script it names is a reference. `@nox.parametrize` multiplies sessions at run time. `session.notify` chains sessions.

## Story skeleton

`nox -s tests` -> environment created -> `session.install` -> `session.run` starts the test or lint tool -> exit code.

## Traps

- It is build tooling: one entity, beside CI, linked to what it tests.
- `session.env[...]` sets variables for the tools; environment reads are ordinary `os.environ` lines.
