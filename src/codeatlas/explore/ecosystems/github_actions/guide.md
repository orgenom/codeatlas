# Field guide: GitHub Actions

Assumes current workflow syntax (`on:`, `jobs:`, `uses:`, `workflow_call`, environments). Written from knowledge of the syntax, not checked against a live doc.

## What the files mean

- **`.github/workflows/*.yml` at the repository root are the workflows.** Copies elsewhere (templates, fixtures) never run. Each workflow is one `ci-workflow` candidate from the `ci` pack, with its events.
- **`on.schedule` is a timer.** The survey adds a `ci-schedule` candidate (kind `timer`) with the cron lines, in UTC. Scheduled runs use the default branch only.
- **`on.workflow_call` makes a workflow reusable.** It is a `reusable-workflow` candidate: other workflows start it with a job-level `uses:`. One in this repository is a reference between the two files. One in another repository is a dependency row of kind `reusable-workflow`.
- **`action.yml` makes a folder an action**, reported as a `github-action` unit with `using`: `composite` (steps in YAML), `node20` (a JS file, usually a built `dist/`), or `docker`. If the repository's root has one, the repository is the action and that is its product.
- **Deploy and publish jobs** are listed under runtime as `deploy-job` with their evidence: an `environment:`, a publishing action, or a command such as `npm publish` or `kubectl apply`. `job name only` is a hint, not proof.
- **`secrets.X` and `vars.X`** are collected as `secret` and `ci-variable` literals: names the repository or organisation settings must hold. They are the visible end of every outside system the pipeline touches.

## Where execution starts

An event starts a workflow. Jobs run in parallel unless `needs:` orders them. Each job is a fresh machine: nothing carries over except artifacts, caches and job `outputs`. Steps run top to bottom in the repository root unless `working-directory` says otherwise.

## Links, visible and not

- Visible: `uses: ./path` (local action or reusable workflow), scripts named in `run:` lines, both as references.
- Invisible: `uses: owner/repo@ref` step actions (code from elsewhere, not listed unless they ship something); `workflow_run` and `repository_dispatch`, where one workflow starts another by name or by API; artifacts passed between jobs by name; expressions (`${{ matrix.x }}`, `if:`) that decide at run time what runs; branch protection and environment approval rules, which live in settings.

## Story skeleton

Push or pull request -> workflow starts -> checkout -> set up toolchain -> install (cache) -> lint and test (matrix) -> build artifact or image -> on the main branch or a tag: deploy job waits for the environment's approval -> pushes the image or package -> calls the cloud or cluster.

## Traps

- CI is how the system is built and shipped, not part of what it does at run time. Keep it in its own layer or group, and link a deploy job to what it deploys with one relationship.
- A script path is resolved from the repository root. With `working-directory` it may be elsewhere, and the reference is then missing, not wrong.
- A workflow with only `workflow_dispatch` is a button for a person. Read it as an operations tool.
- `pull_request_target` and `workflow_run` run with secrets on code from forks: worth a note when mapping trust boundaries.
- Matrix jobs are one job in the file and many at run time. Do not model each cell.
