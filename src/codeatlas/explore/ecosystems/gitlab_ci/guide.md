# Field guide: GitLab CI

Assumes current GitLab CI/CD YAML (`rules:`, `workflow:`, `include:`, `needs:`, `trigger:`). Written from knowledge of the syntax, not checked against a live doc.

## What the files mean

- **`.gitlab-ci.yml` at the root is the pipeline.** Top-level keys are jobs, except the reserved ones: `stages`, `variables`, `default`, `include`, `workflow`, `image`, `services`, `cache`, `before_script`, `after_script`. Keys starting with `.` are hidden templates that jobs pull in with `extends:` or `!reference`.
- **`stages:` orders the jobs.** Jobs in one stage run in parallel, stages run in sequence. `needs:` turns that into a graph and lets a job start early.
- **`include:`** pulls in more YAML. `local:` files are references to files in this repository (always from the root). `project:`, `remote:`, `template:` and `component:` come from elsewhere: `project:` values are collected as `gitlab-project` literals.
- **A job with `environment:` deploys** (collected as `ci-environment` literals). `when: manual` means a person presses the button.
- **`trigger:`** starts a child pipeline (`include:` of a local file) or a pipeline in another project (`project:`): the link between repositories.

## Where execution starts

One `ci-pipeline` candidate per pipeline file. GitLab creates a pipeline for a push, a merge request, a tag, a schedule, an API or trigger-token call, or a manual run. `workflow: rules:` decides whether a pipeline exists at all, and each job's `rules:` (or legacy `only:`/`except:`) whether the job is in it. Schedules are set in the project settings: the cron is never in the repository. A `ci-schedule` candidate (kind `timer`) means some rule tests `$CI_PIPELINE_SOURCE == "schedule"` or uses `only: schedules`: it proves scheduled jobs exist, not when they run.

## Links, visible and not

- Visible: `include: local:` and scripts named in `script:` lines (references), one-line `image:` values, `environment:` names, `project:` paths.
- Invisible: `extends:` and YAML anchors between jobs (by name, inside the YAML); CI/CD variables set in project or group settings (`$DEPLOY_TOKEN` has no declaration in the files); included templates from GitLab itself (`template: Jobs/SAST.gitlab-ci.yml`) that add jobs nobody wrote; runners chosen by `tags:`; `services:` containers (a database for tests) written as list items.

## Story skeleton

Push -> `workflow: rules` allow a pipeline -> build stage (image from `image:`, cache restored) -> test stage in parallel -> package stage pushes an image to the registry (`$CI_REGISTRY_IMAGE`) -> deploy stage on the default branch, manual for production, with `environment:` -> optional `trigger:` of a downstream project.

## Traps

- CI is how the system ships, not what it does. Keep it in its own layer and link the deploy job to what it deploys.
- Do not model hidden jobs (`.base`) as jobs. They are shared fragments.
- The same job name in an included file and the main file merges: the main file wins key by key.
- `only: schedules` jobs may be real product behaviour (a nightly export run by CI). Then they belong in the story as a timer entry.
- Predefined variables (`CI_COMMIT_SHA`, `CI_REGISTRY`) come from GitLab. They are not configuration to trace.
