# Field guide: DVC

Assumes DVC 2.x/3.x (`dvc.yaml` with `stages:`, `dvc.lock`, `params.yaml`, `.dvc` pointer files). Written from knowledge of those versions, not checked against current docs.

## What the files mean

- **`dvc.yaml` is the pipeline.** Each stage has a `cmd`, the files it reads (`deps`), the files it writes (`outs`, `metrics`, `plots`) and the config keys it depends on (`params`). Each stage is a `runtime` row of kind `dvc-stage` with those lists as detail.
- **The graph is implicit.** No stage names another: a stage runs after whichever stage writes one of its deps. The survey rebuilds this as `dependencies` rows of kind `dvc-stage` (`unit` depends on `on`, with the shared file as detail). That is the real order of the pipeline: use it for the flow.
- **`*.dvc` pointer files** stand for data added with `dvc add` or `dvc import`: the file itself is not in git. A stage dep that matches one is a `dvc-data` dependency: the raw input of the pipeline.
- **`params.yaml`** holds hyperparameters; a stage lists the keys whose change should re-run it (`config-key` literals, `file:key` for another file).
- **`.dvc/config`** names remotes (S3, GCS, Azure, SSH, a folder): `dvc-remote` runtime rows. That is where data and models really live.
- `dvc.lock` records hashes of the last run. It is generated: ignored and reported.

## Where execution starts

- `dvc repro` (one `task-pipeline` entry per `dvc.yaml`, `count` = stages), run by a person or CI. It runs only stages whose deps, params or command changed. `dvc exp run` does the same with parameter overrides. `dvc pull`/`push` move data to and from the remote.

## Links

- **Visible:** `dvc.yaml` -> the script in each `cmd` (`python x.py`, `python -m pkg.mod`), -> every dep that is a tracked source file (a folder dep is every file in it), -> `params.yaml` and named params files. Paths honour `wdir`. `dvc-out` / `dvc-dep` literals are paths from the source root: pair them with the `ml-artifact` and `ml-dataset` literals of the scripts to see which line of code reads or writes each file.
- **Invisible:** what a `cmd` does beyond its first script (shell `&&` chains are matched per script, wrappers and `${var}` templating are not expanded); `foreach` / `matrix` stages are read once, as written, not expanded; files a script touches that the stage does not declare; `dvc.api.open(...)` reads at run time (`dvc-dep` literal only).

## Story skeleton

`dvc pull` raw data (pointer file) -> prepare stage (raw -> processed outs) -> train stage (processed + params -> model out) -> evaluate stage (model + test data -> metrics file, kept in git) -> `dvc push` outs to the remote.

## Traps

- The stage is the deployment view; the script is the code. Map one entity per script and let the stage be how it is triggered. Do not create both.
- A stage dep on a whole folder (`src`) gives many references from `dvc.yaml`: it says "re-run when this changes", not "calls".
- Metrics and plots with `cache: false` are tracked by git and appear as normal files.
- Several `dvc.yaml` files can exist (one per subfolder); stage names are then prefixed `folder:stage`, and outs chain across files.
