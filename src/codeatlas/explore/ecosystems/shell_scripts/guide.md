# Field guide: shell scripts

Covers POSIX sh, bash, zsh, PowerShell (`.ps1`, `.psm1`) and Windows batch (`.bat`, `.cmd`). Written from knowledge of the shells, not checked against a live doc.

## What the files mean

- **Some scripts are commands, some are libraries.** A `script` candidate needs proof, and the trigger sentence lists it: the file is in a `scripts/`, `script/` or `bin/` folder; it has a shebang (and the executable bit, when the checkout keeps it); a runner or CI file names it. A file that other scripts only `source` is a library and gets no candidate.
- **`trigger_kind`** is `pipeline` when only CI files name the script, `person` otherwise.
- **`source x` and `. x` run another file inside the same shell**: its functions and variables become the caller's. `./x.sh` and `bash x.sh` start a new process. Both are references. PowerShell's `. .\lib.ps1` is the first kind, `& .\build.ps1` the second.
- **Environment names**: `${NAME:-default}`, `${NAME:?message}` always count. A bare `$NAME` (upper case) counts only if neither the file nor a file it sources assigns it. PowerShell: `$env:NAME`. Batch: `if defined NAME` only, since `%NAME%` is also every local variable.

## Where execution starts

At line 1, top to bottom. Functions run only when called, so the last lines of a script (often `main "$@"`) are where to start reading. `set -e` stops at the first failing command.

## Links, visible and not

- Visible: a script file named on a line, with or without a variable in front (`"$ROOT/ci/publish.sh"`): the variable is dropped and the rest is looked up from the script's folder upwards, so only an existing file becomes a reference.
- Invisible: programs called by name (`docker`, `kubectl`, `psql`, `curl`), which are the real outside connections of most scripts; paths built at run time; scripts started over `ssh` or inside a container; `eval`; functions defined in a sourced library (the reference says which file, not which function).

## Story skeleton

Person, runner or CI step starts the script -> options (`set -euo pipefail`) -> configuration from environment names with defaults -> libraries sourced -> checks (tools present, variables set) -> the work: build tool, container tool, cloud CLI, other scripts -> exit code tells the caller.

## Traps

- A deploy script is where the repository reaches the outside. Read which hosts, registries and clusters it names; the survey only lists the environment names.
- Without git, the survey's stand-in ignore list drops `bin/`: scripts there are missing, and the "left out" section says so.
- A bare `$NAME` set by an `.env` file the script never sources by a resolvable path is reported as an environment name. That is usually right in effect.
- `.cmd` and `.sh` twins (`build.cmd`, `build.sh`) are one operation for two platforms: one entity.
- Thirty scripts in one folder become one survey line. Group them by what they operate on.
