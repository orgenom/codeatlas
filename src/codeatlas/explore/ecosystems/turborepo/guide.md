# Field guide: Turborepo

True of any repository with a `turbo.json`. Assumes Turborepo 1.x (`pipeline`) and 2.x (`tasks`). Turborepo sits on an npm, Yarn or pnpm workspace: read `codeatlas guide js_workspaces` first.

## What the files mean

- **A task is a script name, not a program.** `turbo run build` runs the `build` script of every workspace member that has one. `turbo.json` only says in what order, what to cache, and which inputs matter. What a task does is in each member's `package.json`.
- **`dependsOn` orders tasks.** `^build`: first build the members this one depends on (follows manifest dependencies). `build` (no caret): first run that task in the same member. `api#codegen`: first run that task in that named member. Only the last form names another package; the survey reports it as a `task` dependency, because no manifest shows it.
- **`web#build` as a task key** configures one member's task. `//#name` is a task of the root package.
- **`env`, `globalEnv`, `passThroughEnv`** list the environment variables that change a task's result. The survey collects them as `env` literals: this is the repository's own list of the configuration its builds read.
- **`persistent: true`** marks a task that never ends (`dev`, a server). **`outputs`** names what a build produces.
- A member may have its own `turbo.json` with `"extends": ["//"]` that overrides the root for that member.

## Where execution starts

A person or CI runs `turbo run <task>` (often through a root script such as `npm run build`). The survey reports one `task-pipeline` candidate per `turbo.json`. It is a build-time entry: tag it `minor-entry` unless the build pipeline is the story.

## Links

- Visible: cross-package task waits (`task` dependencies); env names.
- Invisible: the order `^` implies, which is the workspace dependency graph (see the `project` dependencies of `js_workspaces`); remote caching (a hosted cache named by environment or `.turbo/config.json`, not by `turbo.json`); whatever a script itself starts.

## Story skeleton

CI or a person runs `turbo run build` -> Turborepo reads the workspace graph -> for each member, dependencies first, it hashes inputs and env -> cache hit: restore `outputs`; miss: run the member's script -> apps are built last, from the libraries' output.

## Traps

- Do not draw Turborepo as a runtime component. Nothing of it exists in production.
- `dev` with `dependsOn: ["^build"]` means libraries are consumed as built output, so app code may import `dist/`, not `src/`.
- `.turbo/` is cache and logs. The survey ignores it and says so.
- An env name listed here is read somewhere in a member: search for it to find the code that depends on configuration.
