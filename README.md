# CodeAtlas

CodeAtlas turns a codebase into an interactive 3D map in the browser.
An LLM agent explores the code and writes an **atlas**, a versioned JSON description of what is there, how it connects, why it exists and how it behaves.
A Three.js viewer renders any valid atlas.

![CodeAtlas mapping its own repository: areas of the code as buildings on a board, wired by their dependencies](docs/images/overview.jpg)

## Try it

No programming needed. You get an example map to look around in.

**On Windows**

1. Open the [Releases page](../../releases/latest) and download `CodeAtlas-windows.zip`.
2. Unzip it: right-click it, then **Extract All**.
3. Double-click `CodeAtlas.cmd` in the folder that makes.

The first time, a window asks to install [uv](https://docs.astral.sh/uv/), a small free tool CodeAtlas runs on. Press a key to say yes.
Then your browser opens with the map. Keep the window open while you look; close it to stop.

**On a Mac, on Linux, or if you have uv already**

Download the `.whl` file from the [Releases page](../../releases/latest), then in a terminal:

```
uv tool install ./codeatlas-0.4.1-py3-none-any.whl
codeatlas demo
```

Use the name of the file you downloaded. Press Ctrl+C in the terminal to stop.

(No uv yet? See [installing uv](https://docs.astral.sh/uv/getting-started/installation/). Or put `launch/codeatlas.sh` next to the `.whl` file and run `sh codeatlas.sh`.)

### Map your own code

With CodeAtlas installed as above, go to the folder with your code in a terminal and run:

```
codeatlas map .
```

It draws the parts, what uses what, and a sentence on each from the code's own words, in seconds and without AI. Nothing leaves your computer.

To add why things are there and how they behave (notes, flows and stories), an agent carries on from that map. You need [Claude Code](https://claude.com/claude-code).

1. In a terminal, go to the folder with your code and run `codeatlas skill install --profile claude`.
2. Start Claude Code there and ask it: *"Map this repository with CodeAtlas."* It writes a file ending in `.atlas.json`.
3. Open it: `codeatlas view my.atlas.json`, or on Windows drag the file onto `CodeAtlas.cmd`.

If the terminal says `codeatlas` is not found, run `uv tool update-shell` and open a new terminal.

More in [the exploration skill](docs/skill.md).

## What is here

| Path | What it is |
|---|---|
| `src/codeatlas/model/` | Pydantic models. The schema's source of truth. |
| `src/codeatlas/packs/core/` | The built-in vocabulary: kinds, note aspects and 17 parametric shapes. |
| `src/codeatlas/validate/` | The validator: diagnostics, passes and checks. |
| `schema/atlas/v0.2/atlas.schema.json` | The JSON Schema, exported from the models. Older versions stay beside it. See the [changelog](CHANGELOG.md). |
| `viewer/` | The Three.js viewer: a static web app, built with Vite. |
| `src/codeatlas/viewer.py` | `codeatlas view`: serves the viewer and one atlas on localhost. |
| `src/codeatlas/live/` | Live data: the OTLP receiver, the adapters for log files, Tempo, Prometheus, Loki, Sentry and Grafana, and the placing and summing behind `codeatlas view --live`. |
| `src/codeatlas/explore/` | What the exploring agent runs: survey, fragments, assemble, gates and check. |
| `src/codeatlas/skill/` | The exploration instructions and the profiles that package them for an agent host. |
| `src/codeatlas/showcase/` | The example atlas `codeatlas demo` opens. It ships in the wheel. |
| `launch/` | `CodeAtlas.cmd` and `codeatlas.sh`: one-step starters for people who only want to look. |
| `examples/plugin/` | A worked example of a third-party pack and the viewer plugin that draws its shape. |
| `examples/tiny/` | A small, complete example atlas with the sample project it describes. |
| `examples/otel-demo/` | A real-world example: the OpenTelemetry Demo (15 services, 11 languages) mapped by the skill, with simulated traffic and the config to watch the running demo live. |
| `examples/invalid/` | One small atlas per diagnostic code. The tests run on these. |
| `docs/` | The format reference, the user guides and how to extend it. |

## Develop

You need [uv](https://docs.astral.sh/uv/) and, for the viewer, Node 22.
The repository uses SHA-256 object names, so cloning it needs Git 2.29 or newer, and some Git tools cannot open it yet.
To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md); to report a security problem, [SECURITY.md](SECURITY.md).

```powershell
uv sync
uv run codeatlas validate examples/tiny/tiny.atlas.json --follow --check-sources --root tinytodo=examples/tiny/project
uv run codeatlas coverage examples/tiny/tiny.atlas.json --root tinytodo=examples/tiny/project
uv run codeatlas shapes list
uv run pytest
```

To see it in 3D, build the viewer once:

```powershell
cd viewer; npm install; npm run build; cd ..
uv run codeatlas view examples/tiny/tiny.atlas.json --root tinytodo=examples/tiny/project
```

The map shows simulated traffic along its flows (from `tiny.sim.json`, which `assemble` writes for every atlas; tune it from the Live bar). With a real program that speaks OpenTelemetry: `--live` (see [docs/live.md](docs/live.md)).

Every check at once, the same way CI runs them (`.github/workflows/check.yml`, on pull requests to main, Linux only; the smoke test and Windows run when started by hand from the Actions tab):

```powershell
cd viewer; npm ci; cd ..
uv run python scripts/check.py           # ruff, pyright, pytest, drift checks, viewer tests and build
uv run python scripts/check.py --smoke   # also the end-to-end browser check
```

Each step prints pass or FAIL with its time, a failing step prints its output, and the exit status is 1 if any failed.
`--fail-fast` stops at the first failure, `-v` shows every step's output.
Only the smoke check needs Playwright with Chromium, once per machine: `npm install -g playwright`, then `npx playwright install chromium`.

### Releases

Pushing a tag `v<version>` (the version in `pyproject.toml`) runs `.github/workflows/release.yml`.
It builds the viewer, then the wheel (which carries the built viewer, so users need no Node) and the sdist, and publishes them with `CodeAtlas-windows.zip`: the wheel, [`CodeAtlas.cmd`](launch/README.md), a short note and the licences.
To build the same files locally:

```powershell
cd viewer; npm ci; npm run build; cd ..
uv build                                  # dist/codeatlas-<version>-py3-none-any.whl and .tar.gz
```

The zip is the wheel plus `launch/CodeAtlas.cmd`, `launch/READ ME FIRST.txt`, `LICENSE` and `viewer/dist/THIRD_PARTY_LICENSES.txt`; see [launch/README.md](launch/README.md).
The viewer build writes `THIRD_PARTY_LICENSES.txt` (and a comment at the top of the one-file page) from the npm packages it bundles (`viewer/notices.ts`), so their licence notices travel with every copy.

## The idea in one screen

- **Facts, then looks.** Entities carry kinds, metrics and tags. Style rules map those facts to shapes, so an atlas can be restyled without re-exploring the code.
- **Little text on screen, everything in the file.** Explanations are short typed notes (`why`, `how`, `when`, `rule`, `risk`, `history`), each attached to one thing and backed by a source reference.
- **Behaviour, not only structure.** Flows are step-through scenarios: a trigger, then ordered steps across the map, one caption line each.
- **Exhaustiveness is measured.** `codeatlas coverage` lists every source file that no entity accounts for.
- **One way to extend.** Kinds, aspects and shapes come from packs, and the built-in vocabulary is just the pack named `core`.

## Commands

| Command | Does |
|---|---|
| `codeatlas map [FOLDER]` | Maps a repository in seconds, without AI, and opens it. The map is kept in `.codeatlas/map`, out of git. `--no-view` only builds it, `--out FILE` writes the atlas somewhere else too. |
| `codeatlas validate FILE...` | Checks atlases. `--format json` for tools and agents, `--strict` to fail on warnings, `-v` to show info-level findings. |
| `codeatlas coverage FILE --root ID=PATH` | Lists files in a source that no entity covers. `--fail-under 95` for CI. |
| `codeatlas schema [export] [--check]` | Writes the JSON Schema from the models, or fails if the committed copy is stale. `export` is the default. |
| `codeatlas shapes list` | Prints the shape vocabulary. |
| `codeatlas docs vocabulary --out docs/vocabulary.md` | Regenerates the vocabulary reference. `--check` fails if the committed one is stale. |
| `codeatlas health FILE` | Lists dependency loops, links that run against the layers, and broken `constraints`. `--fail` for CI. |
| `codeatlas history FILE --root ID=PATH` | Reads `git log` and writes `<name>.overlay.json` beside the atlas: how often each thing changes, and which things change together. |
| `codeatlas team apply FILE --root ID=PATH`, `codeatlas team who FILE PATH` | Folds CODEOWNERS and `.codeatlas/team.toml` into an atlas (teams, owners, links, run commands), and says who owns a path. See [team knowledge](docs/team.md). |
| `codeatlas ask FILE "Where does a new icon go?"`, `codeatlas where FILE icon` | Answers the questions each role asks (where does it go, who owns it, what uses it, how do I add or run it, what does a word mean), saying how sure it is. |
| `codeatlas team scan <work>`, `codeatlas team diff <folder>`, `codeatlas homes check FILE` | What the skill proposes for a team (homes, words, decisions, guides), what to copy into `team.toml`, and which files sit outside an agreed home. |
| `codeatlas publish FILE --one-file` | One HTML file of the map to send to the team: they open it by double-clicking. |
| `codeatlas publish FILE --out site/` | A static site for a link the team opens. `--ci cloudflare` prints a workflow that keeps it fresh behind a sign-in. |
| `codeatlas export FILE --format mermaid` | The atlas as text for a README or review: `mermaid`, `mermaid-flow`, `mermaid-lifecycle`, `structurizr`. |
| `codeatlas demo` | Opens the bundled example atlas in the viewer, with made-up live traffic (`--no-live` for none). Needs no files. |
| `codeatlas view FILE --root ID=PATH` | Opens the atlas in the 3D viewer. `--plugin` loads viewer plugins. `--live` lays live traces, logs and errors on it; `<name>.sim.json` beside it adds simulated ones (`--sim` starts on them, `--no-sim` leaves them out). |
| `codeatlas live check`, `unplaced`, `snapshot`, `hints`, `sim`, `demo` | Live data: test the sources, list names that found no box, freeze a window into `<name>.runtime.json`, read logger and route names from the code, write a simulated environment, send its traffic as OTLP. |
| `codeatlas skill install --profile claude` | Installs the exploration skill for an agent host. `skill list` shows the profiles. |
| `codeatlas init`, `survey`, `outline`, `assemble`, `check` | What the exploring agent runs: a work folder, measured facts, merging fragments, and the gates that say an atlas is finished (`health` among them). `init --from OLD` and `cite-migrate` run an earlier atlas again. |
| `codeatlas eval FILE --expect TOML` | Scores a skill run's atlas against an expectations file, to compare versions of the instructions. |
| `codeatlas vocab export`, `codeatlas resolve FILE` | What the viewer consumes: the vocabulary as one JSON file, and the resolved look of every thing. |

## Docs

- [Atlas format](docs/atlas-format.md): every field, with the rules that apply to it.
- [Vocabulary](docs/vocabulary.md): kinds, aspects, shapes and their params. Generated.
- [Diagnostics](docs/diagnostics.md): every code the validator can report.
- [The viewer](docs/viewer.md): running it, what the controls do, how it is put together.
- [Viewer reference](docs/viewer-reference.md): every layout, camera, theme, skin, layer, facet, panel section, setting, clock, look feed, shape and describer the viewer registers. Generated.
- [Live data](docs/live.md): traces, logs, errors and metrics on the map, from OpenTelemetry, log files or a monitoring stack.
- [The exploration skill](docs/skill.md): installing it, the phases, the work folder, the gates.
- [Evaluating the skill](docs/skill-eval.md): scoring a run against expectations with `codeatlas eval`.
- [Team knowledge](docs/team.md): owners, homes (where things go), words, decisions, guides, role lenses, run-it commands and publishing for a team.
- [Extending](docs/extending.md): writing a pack, a check, a viewer plugin, an agent profile, an ecosystem pack or a gate.
- [Changelog](CHANGELOG.md): what each format and tool version added.

## Licence

MIT. See [LICENSE](LICENSE).
