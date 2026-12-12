# Field guide: Nx

True of any repository with an `nx.json`. A project in a folder that has a `package.json` is one unit with it (`detail.also: nx-application`). Assumes Nx 16-21: `project.json` per project, `targets` with `executor` or `command`, and (Nx 18+) tasks inferred by plugins.

## What the files mean

- **A project is a folder with `project.json`** (or a `package.json`, optionally with an `nx` field). It need not have a `package.json`: an "integrated" repository has one at the root for everything. The survey reports `nx-application`, `nx-library` (from `projectType`) or `nx-project` (not stated).
- **`tags` are the architecture the team wrote down.** `scope:orders`, `type:feature`, `type:data-access`, `type:ui`, `type:util` are checked by the `@nx/enforce-module-boundaries` lint rule (in the ESLint config). Use them for layers and groups before inventing your own.
- **`targets` are tasks** (`build`, `serve`, `test`, `lint`, `e2e`). The executor's plugin tells the tool: `@nx/next:build`, `@nx/vite:build`, `@nx/js:tsc`. They are in each unit's `detail.targets`; the survey gives one `task-pipeline` candidate for the workspace.
- **Projects import each other through `tsconfig.base.json` `paths`** (`@acme/orders/data-access` -> `libs/orders/data-access/src/index.ts`), not through `node_modules`. The `tsconfig` pack resolves these into `refs`.
- **`implicitDependencies`** names a project that is needed with no import (an e2e project and the app it tests, an app and its API schema). Reported as `implicit` dependencies.

## Where execution starts

Applications: the `serve` or `build` target's `main` / `browserTarget` option, else `src/main.ts`. Then the application's own stack (Next, Angular, Nest, Express) takes over. `nx run`, `nx affected` and `nx run-many` are build-time: `minor-entry`.

## Links

- Visible: aliased imports (`refs`), `implicit` and `task` dependencies, tags.
- Invisible: the project graph itself, which Nx computes from imports at run time (`nx graph`) and writes nowhere in the source; inferred targets (a `vite.config.ts` gives a project `build` and `test` with nothing in `project.json`); `targetDefaults` and `namedInputs` in `nx.json` applied to every project; generators and executors loaded by name from plugins.

## Story skeleton

A request or a person reaches an **application** -> a `feature` library (pages, use cases) -> `data-access` libraries (state, API clients, stores) -> `util` and `ui` libraries underneath. Apps are thin shells: most code is in `libs/`. E2E projects drive an app from outside.

## Traps

- Each library's `src/index.ts` is its public face. An import that goes past it (`libs/x/src/lib/secret`) breaks the convention and is worth noting.
- `-e2e` projects are `application` by `projectType` and are tests. Tag them, do not treat them as products.
- Do not make an entity per library in a repository of two hundred. Group by `scope:` tag, keep each application.
- A folder may also be a workspace member and a `ts-project`. One entity.
- `.nx/` is cache and the stored graph. The survey ignores it and says so.
