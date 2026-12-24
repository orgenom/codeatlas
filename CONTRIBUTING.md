# Contributing

Issues and pull requests are welcome. For a large change, open an issue first so the approach can be agreed before the work.

## Set up

You need [uv](https://docs.astral.sh/uv/), Node 22 for the viewer, and Git 2.29 or newer: this repository uses SHA-256 object names, which older Git and some Git tools cannot read.

```
uv sync
cd viewer; npm ci; npm run build; cd ..
uv run codeatlas view examples/tiny/tiny.atlas.json --root tinytodo=examples/tiny/project
```

## Where things are

| Path | What it is |
|---|---|
| `src/codeatlas/model/` | Pydantic models, the source of truth for the format. `schema/` is exported from them. |
| `src/codeatlas/packs/core/` | The built-in vocabulary: kinds, note aspects and shapes. |
| `src/codeatlas/validate/` | The validator and its checks. |
| `src/codeatlas/explore/` | What the exploring agent runs: survey, scaffold, assemble, gates. |
| `src/codeatlas/skill/` | The agent's instructions, and the profiles that package them for an agent host. |
| `src/codeatlas/live/` | Live data: the receiver, the adapters, placing and summing. |
| `src/codeatlas/showcase/` | The map `codeatlas demo` opens. |
| `viewer/` | The Three.js viewer, built with Vite. |
| `examples/` | `tiny` (small and complete), `otel-demo` (real), `plugin` (a third-party pack), `invalid` (one atlas per error code, used by the tests). |
| `launch/` | One-step starters for Windows, macOS and Linux. |
| `docs/notes/` | Measurements and experiments behind some decisions. Nobody needs them to use CodeAtlas. |

New kinds, shapes, ecosystems, layouts, panels and gates go through the extension points in [docs/extending.md](docs/extending.md).

## Before a pull request

```
uv run python scripts/check.py           # lint, types, tests, generated files, viewer build
uv run python scripts/check.py --smoke   # also the browser check
```

The browser check needs Playwright once per machine: `npm install -g playwright`, then `npx playwright install chromium`.
A pull request runs all of it on Linux, and tries the README's install line when the README changes. Windows is a tick box when the `check` workflow is started by hand.

- When a check says a generated file is stale, run the command it names. Do not edit the file by hand.
- Atlases committed as examples describe public code only.

## Writing docs

- Write for someone using CodeAtlas, not for whoever built it. Say what to do and what they will see. How a thing came to be belongs in the pull request.
- For anything a user would notice, add **one line** under **Unreleased** in [CHANGELOG.md](CHANGELOG.md): what is different for them, in 60 words at most. Measurements, causes and test names go in the pull request.
- A new command gets a line in [docs/commands.md](docs/commands.md).

`tests/test_docs.py` checks the last two, that links between the docs work, and that the README installs the current version.

## The maps CodeAtlas ships

`codeatlas demo` opens a map of this repository, and `examples/otel-demo` maps somebody else's. Each is assembled from fragments (`examples/showcase/work/`, `examples/otel-demo/work/fragments/`) that quote the code they describe. The checks fail when a quoted phrase is gone or the map says something else than its fragments. Then:

1. Correct the fragments the message names: the quote, and what is said about it if that changed too. Never edit the atlas.
2. Run `uv run python scripts/refresh_maps.py showcase` and commit what it wrote.

Code that only moved needs nothing. A new folder or a new way in deserves a part, a flow step or a note there.

## Releases

1. In one pull request, set the version in `pyproject.toml`, `src/codeatlas/__init__.py`, `viewer/package.json` and the README's install line, run `uv lock`, `npm install` in `viewer/` and the generators the checks name, and turn **Unreleased** in the changelog into `## <version>, <date>`. Take the README's picture again with `npm run build` and `node scripts/readme-picture.mjs` in `viewer/`, and drop any "arrives with the next release" from the README. Then make the shipped maps again (above), as the last commit.
2. Merge it, then push the tag `v<version>` straight away, because until then the README points at a file that is not there.

`.github/workflows/release.yml` builds the viewer, the wheel (which carries the viewer, so users need no Node), the sdist and [`CodeAtlas-windows.zip`](launch/README.md), publishes them, then installs from the README's own line on Linux, macOS and Windows.

To build the same files yourself: `npm ci` and `npm run build` in `viewer/`, then `uv build`.

## Licence

By contributing you agree that your contribution is licensed under the [MIT licence](LICENSE) of this project.
