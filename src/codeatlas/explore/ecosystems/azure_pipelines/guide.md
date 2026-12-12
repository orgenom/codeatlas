# Field guide: Azure Pipelines

Assumes YAML pipelines (not classic release pipelines, which exist only in Azure DevOps and leave nothing in the repository). Written from knowledge of the syntax, not checked against a live doc.

## What the files mean

- **A pipeline is a YAML file the Azure DevOps project points at.** The default is `azure-pipelines.yml` at the root, but any name works and one repository often has several. The survey finds the usual names and `.azure-pipelines/`, then follows `template:` lines to the templates they reach.
- **Shape:** `stages:` hold `jobs:` hold `steps:`. Short files skip the upper levels. Steps are `script:`/`bash:`/`pwsh:` lines or `task: Name@version` with `inputs:`.
- **Templates carry most of the logic.** `- template: steps/build.yml` inserts steps, jobs or stages, relative to the including file (or the root with a leading `/`): these are references. `file.yml@repo` comes from a repository declared under `resources: repositories:` and is not in this source.
- **`- deployment:` jobs deploy** to an `environment:`. They are listed under runtime as `deploy-job`, with the environment when it follows. Environments hold approvals and checks, set in Azure DevOps.
- **Variable groups (`- group: name`) and service connections** (`azureSubscription:` and similar task inputs) are collected as `azure-variable-group` and `azure-service-connection` literals. A service connection is the pipeline's credential for a cloud subscription, registry or cluster: the visible end of what the pipeline can touch.

## Where execution starts

One `ci-pipeline` candidate per pipeline file. `trigger:` (branches, paths) starts it on a push, `pr:` on a pull request, `schedules: - cron:` on a timer (a `ci-schedule` candidate, kind `timer`, UTC), `resources: pipelines:` when another pipeline finishes. With no `trigger:` key every push starts it. `trigger: none` means a person or another pipeline does.

## Links, visible and not

- Visible: `template:` references, cron lines, deployment jobs, environments, variable groups, service connections.
- Invisible: template expressions (`${{ parameters.x }}`, `${{ if }}`) that pick templates and steps at compile time (a `template:` value with `$` in it is not resolved); variables from groups and from the UI (`$(Name)` has no declaration in the files); scripts called from `script:` lines; which pipeline definition uses which file; classic release pipelines.

## Story skeleton

Push to main -> pipeline starts -> build stage: restore, build, test, publish a pipeline artifact or push an image through a registry service connection -> deploy stage per environment (dev, then prod after approval) -> `deployment` job downloads the artifact -> a task deploys with a service connection (App Service, AKS, a Bicep or Terraform apply).

## Traps

- CI is how the system ships, not what it does. Keep it in its own layer and link each deploy job to what it deploys.
- A template is not a pipeline. Do not count each as an entry point: only files the project points at start anything, and the repository does not say which those are. A file with `trigger:`, `pr:` or `schedules:` at the top level is a pipeline.
- Several pipeline files often share templates with different parameters (one per service). Read the parameters to see what differs.
- `$(var)` is replaced at run time, `${{ var }}` at compile time, `$[ ]` is a runtime expression. All three hide values from a line search.
