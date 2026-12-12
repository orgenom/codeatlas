# Field guide: Terragrunt

Assumes Terragrunt 0.50 or later with `terragrunt.hcl` units and `include`/`dependency` blocks. Written from knowledge of the tool, not checked against a live doc. Builds on the `terraform` pack: read that guide for modules, state and resources.

## What the files mean

- **A folder with a `terragrunt.hcl` is a unit** (`terragrunt-unit`): one Terraform module applied once, with its own state. The folder tree is the deployment map: `live/<account>/<region>/<env>/<unit>` is the usual shape, and `environment` in the unit detail is read from that path.
- **`terraform { source = ... }` names the module the unit applies.** A local folder is in detail `module` (a `terraform-module` unit of the terraform pack). `git::` and `tfr://` sources are outside packages. A unit with no `source` applies the `.tf` files beside it: the unit and that root module are one entity.
- **A parent config is not a unit.** The root `terragrunt.hcl` (or `root.hcl`) and files such as `env.hcl`/`region.hcl` are only included or read by units. They hold `remote_state` (where every unit's state goes, usually one bucket with a key per unit path), provider `generate` blocks and shared `inputs`. The unit detail `state` says which file declares the backend.
- **`inputs = { ... }`** are the module's variables for this unit. The keys are in detail `inputs`.
- `.terragrunt-cache` is a working copy and is ignored.

## Where execution starts

A person or a pipeline runs `terragrunt apply` in a unit, or `terragrunt run-all apply` (newer: `terragrunt run --all apply`) in a folder above, which applies every unit below in dependency order. One `infra-apply` entry candidate per unit, trigger kind `pipeline`.

## Links, visible and not

- Visible: `dependency "x" { config_path = "../x" }` and `dependencies { paths = [...] }` (dependency kind `terragrunt-dependency`, reference to that unit's file): x is applied first and its outputs are read. `dependency.x.outputs.name` resolves to the file declaring that output when x's module is local. `include` and `find_in_parent_folders("env.hcl")` resolve to the parent file. `source` to a local module resolves to its files (dependency kind `module`).
- Invisible: a `source` or path built from `local.*` or a function other than `get_repo_root`, `get_terragrunt_dir`, `get_parent_terragrunt_dir` and `find_in_parent_folders`; `dependency` blocks and inputs inherited from an include; values merged from `read_terragrunt_config`; `terragrunt.stack.hcl` (not read); hooks (`before_hook`, `after_hook`) that run scripts; provider and backend files written by `generate`, which exist only at run time.
- `get_repo_root()` is taken to be the surveyed source's root. If the source is a subfolder of the repository, those references are missing.

## Story skeleton

Change merged -> pipeline runs `terragrunt run-all apply` in an environment folder -> Terragrunt orders units by `dependency` -> for each unit it merges the parent config, generates backend and provider files, copies the module into `.terragrunt-cache` and runs Terraform -> resources are created, state goes to the shared bucket under the unit's path -> the unit's outputs become `inputs` of the units that depend on it.

## Traps

- Units are instances, modules are designs. Ten units may apply one module: the stores and workloads are proven by the module's resources (terraform runtime rows, listed once at the module), and exist once per unit that applies it.
- `mock_outputs` in a dependency block are placeholders for `plan`, not real values.
- A unit's `waits_for` is apply order and output wiring, not proof that one service calls another at run time.
- Do not model the parent config as a deployable. It is shared settings.
