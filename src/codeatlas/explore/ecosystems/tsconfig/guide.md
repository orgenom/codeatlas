# Field guide: tsconfig (path aliases and project references)

True of any TypeScript project, and of JavaScript ones with `jsconfig.json`. Assumes TypeScript 5.x semantics.

## What the files mean

- **`compilerOptions.paths` maps import names to folders.** `"@/*": ["./src/*"]` makes `import "@/lib/db"` mean `src/lib/db.ts`. Targets are relative to `baseUrl` if set, else to the config that wrote `paths`. `baseUrl` alone makes every folder under it importable by bare name (`import "components/x"`).
- **`extends` inherits options.** A child's `paths` replaces the parent's whole table, it does not merge. Monorepos keep the table in a root `tsconfig.base.json` (Nx) or in a config package (`@acme/tsconfig/base.json`). The survey follows both.
- **`references` makes a build graph.** Each referenced config is a project `tsc -b` builds alone, in order. The survey reports them as `ts-project` units with `project` dependencies. A config with `"files": []` and only `references` is a "solution": it builds nothing itself (`detail.solution`).
- **Several configs in one folder are views of one project**: `tsconfig.app.json` (the app), `tsconfig.node.json` (tool configs), `tsconfig.spec.json` (tests), `tsconfig.build.json` (publishing). Do not make an entity per config.

## Where execution starts

Nowhere: a tsconfig only tells the compiler and the editor how to read files. Entry points come from the package and framework packs.

## Links

- Visible: aliased imports resolve to files in `refs` with `basis: path`, so cross-folder and cross-package imports count toward `depends_on` candidates. `extends` and `references` are file references too.
- Invisible: aliases declared only in a bundler config (vite `resolve.alias`, webpack `alias`, jest `moduleNameMapper`), which should mirror `paths` but may add more; `types` and `typeRoots` (ambient declarations used with no import); `/// <reference path>` lines; `include` globs that pull in files nothing imports.

## Story skeleton

None of its own. Use it to follow a story across a boundary: an import of `@app/orders` in a page is a call into the orders library, and the alias table says which folder that is.

## Traps

- `paths` does not change what runs. The bundler or runtime must agree; if it does not, the import fails at run time though the survey resolved it.
- An alias that equals a workspace package name (`@acme/ui` -> `packages/ui/src`) is resolved by this pack (basis `path`); `js_workspaces` then leaves the line alone, so it counts once. The same holds for astro, nextjs and vite: they have no alias resolver of their own, only Vite's `resolve.alias` is read by the vite pack.
- A project reference is a build-order link, not proof of an import. Check `refs` for the imports.
- The survey uses the configs in the nearest folder above the importing file that has any. A test folder with its own stripped-down tsconfig can hide the root aliases.
