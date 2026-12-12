# Field guide: experiment configuration (Hydra, OmegaConf, plain YAML/JSON)

Assumes Hydra 1.1 to 1.3 (`version_base`, defaults list with `override`/`optional`/`_self_`) and OmegaConf 2.x. Written from knowledge of those versions, not checked against current docs.

## What the files mean

- **A config root** (`conf/`, `configs/`) holds a primary config and **config groups**: one folder per choice (`model/`, `optim/`, `data/`), one file per option. The `defaults:` list of the primary config picks one option per group; the result is one merged tree.
- **`_target_: pkg.mod.Class`** is a constructor call written as data: `hydra.utils.instantiate(cfg.model)` imports the class and calls it with the sibling keys. It is the real link from configuration to code. In-repo targets are references (config file -> module); every target is also a `hydra-target` literal.
- **`experiment/*.yaml`** (with `# @package _global_`) are overlays: named bundles of overrides chosen with `+experiment=name`.
- Plain YAML/JSON configs have no composition: a script loads one file by path.

## Where execution starts

- `@hydra.main(config_path=..., config_name=...)` on a function makes the script a CLI (`cli` entry). Its arguments are overrides (`model=resnet optim.lr=0.01`), `--multirun` runs a sweep. Hydra changes or records the working directory under `outputs/<date>/<time>/` and writes the composed config to `.hydra/`.
- Configuration never starts anything. It selects what the entry script builds.

## Links

- **Visible:** script -> primary config (decorator arguments on one line); config -> option file for each `defaults:` item; config -> module for `_target_`; script -> any existing `.yaml`/`.json` path it names in a string. Paths in config values that end like a checkpoint or dataset are `ml-artifact` / `ml-dataset` literals with the key as detail.
- **Invisible:** the option actually used in a run (command-line overrides, `--config-name`, `+experiment=`); interpolation (`${model.hidden}`, `${oc.env:VAR}`); structured configs registered in code with `ConfigStore.store(...)`; `initialize()` + `compose()`; `_partial_` and `_recursive_` changing what instantiate returns; targets assembled from strings.

## Story skeleton

command line with overrides -> Hydra loads the primary config -> `defaults:` pulls one option per group -> overrides applied -> `main(cfg)` -> `instantiate(cfg.model)`, `instantiate(cfg.optim)` build objects from `_target_` -> the stage runs and writes under the run directory.

## Traps

- The defaults list is the default, not the truth: check the README, `dvc.yaml`, sweep files and job scripts for the overrides really used.
- A reference config -> module means "can construct", not "always constructs". Label it `instantiates`, and keep one link per group, not one per option file.
- Absolute group paths (`override /model: x`) are resolved to the nearest folder above the config that holds the option; with two config roots, confirm which one.
- Do not make an entity per YAML file. One entity for the configuration, or one per group when groups map to components.
- `outputs/`, `multirun/` and `.hydra/` are run output: ignored and reported.
