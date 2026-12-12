# Field guide: tox

Assumes tox 4 (tox 3 spellings are read too). Only `tox.ini`; settings under `[tool.tox]` in pyproject.toml are not read. Written from knowledge of the tool.

## What the files mean

- **Each `[testenv:name]` is a command run in its own virtual environment**: tests, lint, docs, build. `[testenv]` is the base they inherit. The survey gives one `task-pipeline` candidate per `tox.ini`, named by `env_list` plus the sections.
- **`py{311,312}`** is a factor expression: one environment per Python version. It is kept as written.
- **`pass_env`** names the only outside variables commands may see; with `{env:NAME:default}` they are the `env` literals. `set_env` sets, it reads nothing.
- `.tox/` holds the built environments and is ignored.

## Where execution starts

`tox -e <env>`, by a person or a CI matrix cell. Bare `tox` runs `env_list`. tox builds the package, installs it and `deps` into the environment, then runs `commands` from the folder of `tox.ini`.

## Links, visible and not

- Visible: script files named in `commands` (references).
- Invisible: the tools the commands call (`pytest`, `ruff`, `sphinx-build`) and their own configuration; `deps = -r requirements.txt`; plugins that add environments.

## Story skeleton

`tox -e lint` -> environment created or reused -> package built and installed -> `commands` run in order -> first failure fails the environment.

## Traps

- tox tests the installed package, not the source tree: imports resolve to the environment.
- It is build tooling. One entity, in the same layer as CI, linked to the test suite it runs.
