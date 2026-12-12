# Field guide: ML training repositories

Assumes PyTorch 2.x, Lightning 2.x, Hugging Face `transformers`/`datasets`, scikit-learn, Keras 3 and XGBoost idioms. Written from knowledge of those libraries, not checked against current docs.

## What the files mean

- **Few manifests, many scripts.** The architecture is a pipeline of stages run by hand or by a pipeline file, and what joins two stages is a file on disk, not a call. Imports show which library code a stage uses; they do not show the order of stages.
- **Stage scripts** are the entries: `ml-prepare`, `ml-train`, `ml-evaluate`, `ml-inference`, `ml-export` (trigger kind `pipeline`), `ml-serve` (`request`) and `ml-demo` (`person`). A candidate is a file that can be run and holds evidence of the stage; `count` is the number of evidence lines. The python pack lists the same file as `script` or `cli`: it is one entry, described twice.
- **Model definitions** (`nn.Module`, `LightningModule`, Keras `Model`, `PreTrainedModel`, sklearn `BaseEstimator` subclasses) are `ml-model-class` literals: components, not starts.
- **Artifacts** are the edges. `ml-dataset` (hub names and data files), `ml-artifact` (checkpoints and serialised models) and `ml-model` (hub ids and `save_pretrained` folders) carry `role` producer or consumer where the call says which. Pair a producer with a consumer of the same value to chain two stages, and write it as a data flow with the path as label.
- `ml-cli-arg` lists each script's long options: what a pipeline file or README passes in.

## Where execution starts

- `python train.py ...`, by a person, a `dvc.yaml`/Makefile/CI stage, a sweep agent or a cluster job script. Check those files for the real invocation and arguments before trusting defaults.
- Servers start under `uvicorn`/`gunicorn`, `bentoml serve`, `torchserve`; demos under `gradio`/`streamlit run`.

## Links a regex cannot see

- Paths built at run time (`args.output_dir`, `os.path.join(cfg.out, "best.pt")`, f-strings with run ids): the literal is absent or partial. Read the argparse defaults and the config.
- Registries and factories (`MODELS[name]`, `getattr(models, cfg.arch)`, `timm.create_model(cfg.name)`), Lightning callbacks (`ModelCheckpoint` writes checkpoints nobody names), Hugging Face `Trainer(output_dir=...)`.
- Data arriving through `DataLoader` workers, and anything a framework downloads to a cache.

## Story skeleton

raw data -> prepare (clean, split, tokenise; writes a dataset) -> train (config + dataset -> checkpoint, metrics to a tracker) -> evaluate (checkpoint + held-out data -> metrics file) -> export (checkpoint -> ONNX / TorchScript / hub push) -> serve or demo (loads the exported model, answers requests).

## Traps

- One script often does several stages (`--do_train --do_eval`, validation inside the training loop). It is reported once, as `ml-train`: say in the flow that it also evaluates.
- The training loop may live in a helper module (`engine.py`, a `Trainer` class). The helper is a component; the entry is the script that calls it.
- `.fit(` on a scaler or encoder is data preparation, and is not counted as training.
- Weights, datasets and run logs (`*.pt`, `*.parquet`, `wandb/`, `outputs/`, ...) are ignored and reported. A root `data/` folder is only partly ignored, because research code keeps dataset classes there: add it to the source's `ignore` if it is all data.
- Do not make an entity per experiment script. Group near-copies (`train_v2.py`, `train_ablation.py`) and name the one the README or pipeline uses.
