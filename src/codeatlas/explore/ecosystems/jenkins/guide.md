# Field guide: Jenkins pipelines

Assumes Pipeline-as-code in a `Jenkinsfile`, declarative (`pipeline { ... }`) or scripted (`node { ... }`). Written from knowledge of the syntax, not checked against a live doc.

## What the file means

- **A Jenkinsfile is Groovy that Jenkins runs.** Declarative files have a fixed shape: `agent`, `environment`, `options`, `parameters`, `triggers`, `stages { stage('x') { steps { ... } } }`, `post`. Scripted files are free code, and a line search finds less in them.
- **Which Jenkinsfile runs is decided in Jenkins**, by the job's configuration. The repository shows the files, not the jobs. `Jenkinsfile` at the root is the default for multibranch jobs. `Jenkinsfile.release` or `ci/deploy.jenkinsfile` belong to separately configured jobs.
- **`@Library('name')`** loads a shared library from another repository (`jenkins-library` literals). Steps that look built in (`deployToK8s(...)`, `standardPipeline { }`) are often defined there, in `vars/*.groovy`: the real pipeline may be almost entirely elsewhere.
- **`credentials('id')` and `credentialsId:`** name secrets kept in Jenkins (`jenkins-credential` literals): what the pipeline can reach.
- **`build job: 'name'`** starts another Jenkins job (`jenkins-job` literals): the link between pipelines.

## Where execution starts

One `ci-pipeline` candidate per Jenkinsfile. A webhook or branch indexing starts it on a push or pull request, a person presses Build (with `parameters`), another job calls it, or a timer fires: `triggers { cron('H 2 * * *') }` runs it, `pollSCM(...)` polls for commits first. Both are `ci-schedule` candidates (kind `timer`). `H` is a hash that spreads load: the time is stable for a job but not written down.

## Links, visible and not

- Visible: scripts and Groovy files named in `sh`, `bat`, `load` lines (references, from the repository root), credentials, libraries, downstream jobs, agent images, stages named for deploying (`deploy-job` under runtime, evidence `stage name only`).
- Invisible: shared-library steps; plugins that add steps (`withAWS`, `kubernetesDeploy`); the job configuration (triggers, parameters and credentials can all be set in the UI instead); `agent { label 'x' }`, which names machines set up outside the repository; anything built as a Groovy string at run time.

## Story skeleton

Push -> webhook -> multibranch job picks the branch's Jenkinsfile -> agent allocated (label or docker image) -> checkout -> build -> test (`junit` publishes results) -> package and push with credentials -> on main: `input` waits for a person -> deploy stage runs a script or starts a downstream job -> `post { failure { ... } }` notifies.

## Traps

- CI is how the system ships, not what it does. Keep it in its own layer and link the deploy stage to what it deploys.
- Timers, credentials and literals are read from `Jenkinsfile` and `*.jenkinsfile`. In `Jenkinsfile.<name>` variants only the file itself and its deploy stages are reported: open those by hand.
- `sh` paths are relative to the workspace root unless inside `dir('sub') { }`. A script under `dir` is then missing from the references.
- A stage name is a label. Confirm a deploy stage by what its steps run.
