# Field guide: CircleCI

Assumes config version 2.1 (`orbs`, `commands`, `executors`, `workflows`). Written from knowledge of the syntax, not checked against a live doc.

## What the file means

- **`.circleci/config.yml` is the whole pipeline.** There is one file. Large projects generate more at run time (see dynamic config below).
- **`jobs:`** are units of work on an executor (`docker:` images, `machine:`, `macos:`). The first image under `docker:` runs the steps. The others are service containers beside it, usually a database for tests: collected as `image` literals.
- **`workflows:`** say which jobs run, in what order (`requires:`), and when (`filters:` on branches and tags). A job not named in a workflow never runs.
- **`orbs:`** are shared packages of jobs and commands from the orb registry (`circleci-orb` literals). `aws-ecr/build-and-push-image` is code you cannot see in this repository.
- **`context:`** on a workflow job names a set of secrets kept in CircleCI (`circleci-context` literals): which credentials the job gets, and so what it can reach.

## Where execution starts

One `ci-pipeline` candidate for the file. A push or a tag starts a pipeline, and every workflow whose filters match runs. A workflow with `triggers: - schedule: cron:` runs on a timer instead (a `ci-schedule` candidate, kind `timer`, UTC). Scheduled pipelines set in the CircleCI UI, and API-triggered pipelines with `pipeline.parameters`, leave no trigger in the file: a parameter with a `when:` on a workflow is the hint.

## Links, visible and not

- Visible: orbs, contexts, images, cron lines.
- Invisible: `commands:` and `executors:` used by name inside the file; YAML anchors; orb jobs (`- node/test`) whose steps live in the orb; scripts called from `run:` lines (this pack has tables only and does not resolve them: search the file for the script paths); dynamic config, where a `setup: true` config runs `path-filtering` or `continuation` and the real pipeline is another file such as `.circleci/continue_config.yml`.

## Story skeleton

Push -> pipeline -> workflow matching the branch -> build job (checkout, restore cache, install, save cache) -> test jobs in parallel (`parallelism`, a database service container) -> `persist_to_workspace` hands the build to later jobs -> on main or a tag: an approval job (`type: approval`) -> deploy job with a context holding the cloud credentials -> an orb pushes the image and updates the service.

## Traps

- CI is how the system ships, not what it does. Keep it in its own layer and link the deploy job to what it deploys.
- Deploy jobs have no marker of their own. Look for a `context:`, a `filters: branches: only: main`, an approval job before them, or a deploy orb.
- If `setup: true` is present, the file you are reading is not the pipeline. Find the continuation config.
- Service containers under `docker:` are test fixtures, not the production stores.
