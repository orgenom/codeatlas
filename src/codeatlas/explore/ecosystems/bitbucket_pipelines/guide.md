# Field guide: Bitbucket Pipelines

Assumes Bitbucket Cloud's `bitbucket-pipelines.yml`. Written from knowledge of the syntax, not checked against a live doc.

## What the file means

- **`bitbucket-pipelines.yml` at the root is the only file Bitbucket reads.** Everything is in it, apart from YAML anchors under `definitions:` and pipelines imported from another repository (`import: repo:branch:pipeline`).
- **`pipelines:` has one section per start condition:** `default` (any push without a more specific match), `branches` (by name or glob), `tags`, `pull-requests`, `custom`. Each holds a list of `step:`s, optionally grouped with `parallel:` or `stage:`.
- **A step is one container.** `image:` at the top or on a step is what it runs in (`image` literals). `services:` are containers beside it, defined under `definitions: services:`, usually a database for tests.
- **`deployment:` on a step deploys to that environment** (`ci-environment` literals: `test`, `staging`, `production` or custom names). Environments hold their own variables and permissions in Bitbucket. `trigger: manual` means a person presses the button.
- **`- pipe: vendor/name:version`** is a packaged step run as a container (`bitbucket-pipe` literals). Deploy pipes (`atlassian/aws-s3-deploy`, `atlassian/azure-web-apps-deploy`) are usually the deploy itself.

## Where execution starts

One `ci-pipeline` candidate for the file: a push, pull request or tag starts the matching section. `custom:` pipelines never run on a push (a `ci-manual` candidate, kind `person`): a person starts them from the UI or API, or a schedule set in Bitbucket does. The cron is not in the repository, so the survey cannot say which custom pipelines are timers: names such as `nightly` are the hint.

## Links, visible and not

- Visible: images, pipes, deployment environments.
- Invisible: anchors (`*build-step`) reusing steps by name; repository, workspace and deployment variables (`$AWS_ACCESS_KEY_ID` has no declaration in the file); scripts called from `script:` lines (this pack has tables only and does not resolve them: search the file for the script paths); schedules; pipelines imported from other repositories; artifacts passed between steps by path.

## Story skeleton

Push to a branch -> `branches:` match or `default` -> step: install and test in the build image (caches restored) -> step: build, `artifacts:` keep the output -> on main: step with `deployment: staging` runs a deploy pipe with the environment's variables -> step with `deployment: production` and `trigger: manual` waits for a person -> pipe pushes to the cloud.

## Traps

- CI is how the system ships, not what it does. Keep it in its own layer and link the deploy step to what it deploys.
- The same anchored step under several branches is one step, not several.
- A push to a branch that matches `branches:` does not also run `default`.
- Service containers are test fixtures, not the production stores.
