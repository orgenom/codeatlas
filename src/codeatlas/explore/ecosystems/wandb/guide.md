# Field guide: Weights & Biases

Assumes `wandb` 0.16+ (`wandb.init`, `wandb.log`, Artifacts, Sweeps) and Lightning's `WandbLogger`. Written from knowledge of those versions, not checked against current docs.

## What the files mean

- **`wandb.init(project=..., entity=...)`** opens a run on the hosted service (or a self-hosted server); `wandb.log` streams metrics to it. These are side effects of a stage, not stages. Project and entity are `wandb-project` / `wandb-entity` literals: the address of the outside system.
- **Artifacts** version datasets and models across runs: one run logs `wandb.Artifact("name", type="model")` (`wandb-artifact`, producer, type as detail) and another calls `run.use_artifact("name:alias")` (consumer). Matching names chain two stages even when no file path is shared. The consumer value keeps its `:alias` and any `entity/project/` prefix: compare by the name part.
- **A sweep file** (YAML with top-level `program:`, `method:`, `parameters:`) is a hyperparameter search: an `ml-sweep` entry named after the program it runs.

## Where execution starts

- `wandb sweep sweep.yaml` registers the search; `wandb agent <id>` then runs `program` once per parameter set, passing values as `--key=value` arguments (compare with the script's `ml-cli-arg` literals). `wandb.agent(id, function=train)` does the same in process.
- Otherwise W&B only observes a script that something else starts.

## Links a regex cannot see

- Project, entity and run names from the environment (`WANDB_PROJECT`, `WANDB_ENTITY`, `WANDB_API_KEY`) or from a config; calls wrapped over several lines (only names on the line of the call are read); `wandb.config` values injected by a sweep; framework integrations that log without a visible call (`report_to="wandb"`, `wandb.watch`).
- The sweep file -> program link is an entry name, not a reference: open the sweep file to see it.

## Story skeleton

(sweep controller picks parameters ->) train script -> `wandb.init` -> `use_artifact` dataset -> training loop with `wandb.log` -> `log_artifact` model -> evaluation run `use_artifact` model -> metrics and tables on the project page.

## Traps

- W&B is one outside service: one entity, with links labelled by project or artifact name. Do not model each `wandb.log`.
- The `wandb/` folder beside the script is run output: ignored and reported.
- An API key in code or a committed `.netrc` is a finding to report, not a literal to copy.
