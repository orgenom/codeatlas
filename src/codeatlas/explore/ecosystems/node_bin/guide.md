# Field guide: Node commands (`bin` and shebang scripts)

On where a `package.json` has `bin`, or a script file opens with a node shebang. Assumes npm, Yarn or pnpm semantics for `bin`, which are the same.

## What the files mean

- **`bin` in `package.json` is a command.** Installing the package puts each name on the PATH (`node_modules/.bin`, or globally). `"bin": "./cli.js"` names the command after the package (scope dropped); the object form names each one. The survey reports one `cli` candidate per command, cited at the manifest line, with the file to open in its name.
- **`bin` often points at build output** (`./dist/cli.js`). The survey then looks for the source beside it (`src/cli.ts`). If the name shows a `dist/` path, no source was found: look for a bundler entry.
- **A node shebang (`#!/usr/bin/env node`, also `tsx`, `bun`, `deno`, `zx`) marks a file meant to be run directly.** Reported as `script` unless it is already a `bin` target. These are usually repository tooling (release, codegen, migrations).
- **`scripts` are not commands of the product.** The node pack lists them; they are how developers and CI start things.

## Where execution starts

At the `bin` file: argument parsing first (`commander`, `yargs`, `cac`, `citty`, `oclif`, or `process.argv` by hand), then a dispatch to a command handler. With `oclif` and similar, commands are files in a folder found by convention, not imported.

## Links

- Visible: the `bin` file's relative imports.
- Invisible: command files loaded by folder convention or by a string (`import(\`./commands/${name}.js\`)`); plugins found by package-name prefix; child processes (`spawn`, `execa`) that start other programs.

## Story skeleton

A person types the command -> the `bin` file parses arguments -> a command handler -> the library code of the package -> the file system, network or a child process -> output and an exit code.

## Traps

- A package with `bin` and `exports` is both a tool and a library. The CLI is usually a thin layer: put the weight on what it calls.
- Several commands in one manifest often share one file that switches on `process.argv[1]`.
- A shebang file under `scripts/` or `tools/` is a `minor-entry`, not a product entry.
