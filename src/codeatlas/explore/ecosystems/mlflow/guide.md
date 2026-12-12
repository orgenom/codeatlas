# Field guide: MLflow

Assumes MLflow 2.x (tracking, model registry with stages or aliases, `MLproject`). Written from knowledge of that version, not checked against current docs.

## What the files mean

- **Tracking calls** (`mlflow.start_run`, `log_param`, `log_metric`, `log_artifact`, `autolog`) send a run's record to a tracking server, or to `./mlruns` when none is set. They are side effects of a stage, not stages.
- **The experiment name** (`mlflow-experiment` literal) groups runs. **The tracking URI** (`mlflow-tracking-uri`) is the outside service; it usually comes from `MLFLOW_TRACKING_URI`, which the library reads itself, so often no line of code shows it.
- **The model registry** joins training to serving: a training script registers a model (`registered_model_name=`, `register_model(...)`: `mlflow-model`, producer) and a server or batch job loads `models:/name/stage` or `models:/name@alias` (`mlflow-model`, consumer, with the version or alias as detail). Same value on both ends is the link.
- **`MLproject`** declares entry points: a command template with typed parameters and an environment. It is a `task-pipeline` entry, and the script in each command is a reference.

## Where execution starts

- `mlflow run . [-e entry] -P key=value` runs an `MLproject` command. `mlflow models serve -m models:/name/...` starts a REST server around a registered model with no code of this repository. Otherwise MLflow only observes scripts that something else starts.

## Links a regex cannot see

- Names built at run time or read from config; `mlflow.<flavor>.autolog()` logging models nobody names; `runs:/<run_id>/model` URIs (the id exists only after a run); registry transitions made in the UI or by CI.
- A multi-line `register_model(` call: only names on the line of the call are read.

## Story skeleton

train script -> `set_experiment` -> `start_run` -> log params, metrics, artifacts -> log and register the model under a name -> (promotion in the registry) -> serving process loads `models:/name/<stage or alias>` -> predictions.

## Traps

- The tracking server and the artifact store are outside systems: one entity for MLflow as a service, with `writes`/`reads` links labelled by experiment or model name. Do not model each `log_*` call.
- `mlruns/` and `mlartifacts/` are local stores: ignored and reported.
- A registered model name is a contract between teams. Keep it as the link label.
