# Field guide: JS workspaces (npm, Yarn, pnpm, Lerna)

True of every JavaScript monorepo built on package-manager workspaces. Assumes npm 7+, Yarn 1 or Berry, pnpm 8-10, Bun, Lerna 5+ (which reads the package manager's list).

## What the files mean

- **The root declares, members are found by glob.** `workspaces` in the root `package.json` (npm, Yarn, Bun) or `packages` in `pnpm-workspace.yaml` lists folder globs. Every matching folder with a `package.json` is a member. The survey folds the workspace into the root package's unit (`detail.also: js-workspace`, with `declared_in`, `patterns`, `members`); a folder with a `package.json` that no glob names is *not* linked and is a separate program.
- **Members find each other by package name, not by path.** `import "@acme/ui"` works because the package manager links `packages/ui` into `node_modules`. `workspace:*` proves the link is local. A plain version range usually links the local copy too, but may install a published one: check the lock file before you rely on it.
- **`workspace-app` and `workspace-library` are proven roles.** App: a platform or framework file beside the manifest (`next.config.*`, `Dockerfile`, `wrangler.toml`, ...) or a `start` script that runs a server. Library: `exports`, `types` or `publishConfig`, or another member depends on it. `detail.proof` says which. Members under `unclassified` have no proof either way: open them.
- **`project` and `project-dev` dependencies are member-to-member.** The node pack lists the same names as `package`; the `project` rows are the ones that stay inside the repository.

## Where execution starts

Nowhere in the workspace itself. Each app member starts as its own stack says (a server `start` script, a framework's pages, a `bin`). Root `scripts` are usually fan-out commands (`pnpm -r build`, `turbo run build`, `lerna run test`): they are tooling, tag them `minor-entry`.

## Links

- Visible: manifest dependencies between members; bare imports of a member, resolved to its source entry (`refs`, `basis: name`). The file comes from `exports` or `main`; when those point at build output (`dist/index.js`) the survey assumes the source is `src/index.*`. Open one before relying on it.
- Invisible: a member used only through a CLI (`eslint-config-*`, a shared `tsconfig` named in `extends`, codegen run from a script); `peerDependencies` satisfied by the app; hoisting, which lets code import a package its own manifest never lists (a "phantom dependency": the import resolves, the manifest link is missing); runtime links between apps (HTTP, queues) which no manifest states.

## Story skeleton

A person or a request reaches an **app** member -> the app's own code -> imports from **shared libraries** (UI kit, domain core, API client, config) -> those reach the store or an outside service -> back through the app. Build stories run the other way: libraries build first, then the apps that depend on them.

## Traps

- One folder is one unit: `workspace-app`, `workspace-library`, `ts-project`, `nx-application` and a framework's kind (`next-app`) are listed under `detail.also` of the `node-package` there. Make one entity. The pack is on only where a workspace is declared (`workspaces`, `pnpm-workspace.yaml`, `lerna.json`): two unrelated packages in one repository are not one.
- Do not make an entity per member in a repository of eighty packages. Group libraries by what they are for, keep each deployed app.
- An app can be imported by another member (shared types from a server). It stays an app; `detail.used_by` names the importers.
- `packages/*` is a convention, not a rule: apps live in `packages/` in many repositories. Trust the proof, not the folder name.
- Config-only members (`tsconfig`, `eslint-config`) are libraries with no runtime role. Leave them out of flows.
- Lerna alone adds nothing at run time: it versions and publishes. `lerna.json` with `"version": "independent"` means members are released separately.
