# Field guide: just

Assumes just 1.19 or later (`import`, `mod`, `env()`). Written from knowledge of the tool, not checked against a live doc.

## What the files mean

- **A `justfile` is a command menu, nothing else.** Unlike make there are no file targets: every recipe is a command. The survey gives one `task-pipeline` candidate per `justfile`/`.justfile`, named by its public recipes.
- **A recipe is `name params: deps`, then indented lines.** Dependencies run first; `&&` deps run after. `(build "release")` is a dependency with arguments. Survey: `justfile:test -> [task] build`.
- **Private recipes** (`_name` or `[private]`) are helpers: counted in `detail`, not named.
- **`import 'x.just'`** pastes recipes in. **`mod docs`** loads `docs.just`, `docs/mod.just` or `docs/justfile` as a namespace (`just docs serve`). Both are references.
- **Variables**: `name := value`, `{{name}}` in recipes. `env('NAME')` and `env_var('NAME')` read the environment and are collected as `env` literals. `set dotenv-load` reads `.env` first.

## Where execution starts

`just <recipe>` from the justfile's folder or any folder below it. Bare `just` runs the first recipe in the file. Each recipe line is its own shell unless the recipe starts with a shebang, in which case the whole body is one script in that language (Python, Node, bash).

## Links, visible and not

- Visible: recipe dependencies, `import`, `mod`, a script file named in a recipe (reference, only if the file exists).
- Invisible: tools called by name (`cargo`, `docker`, `npm`), which is where the menu hands over to another stack; recipes run from inside recipes (`just other`); `$NAME` in recipe lines (left out, since just exports its own variables there too); recipes chosen by `[linux]`/`[windows]` attributes.

## Story skeleton

Person or CI runs `just deploy prod` -> just loads the justfile, its imports and `.env` -> dependencies run in order -> each recipe line runs in a shell -> the line starts a build tool, a script in `scripts/` or a cloud CLI -> `&&` dependencies run afterwards.

## Traps

- One entity per justfile, not per recipe. Link it to what the important recipes build, run or deploy.
- A shebang recipe is real code in another language living inside the justfile. Open it.
- A recipe parameter with a default containing a colon is skipped by the dependency reader.
- A justfile and a Makefile in one repository usually overlap: one is the old menu. Check which one CI calls.
