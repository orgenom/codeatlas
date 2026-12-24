# CodeAtlas

An interactive 3D map of a codebase, in your browser.
See what is there, how it connects, why it exists, and play what happens when someone uses it.

![A map of the OpenTelemetry Demo, a shop of 15 services, drawn as a circuit board: regions as areas of the board, services as chips, calls as copper traces](docs/images/overview.jpg)

## Install

You need [uv](https://docs.astral.sh/uv/getting-started/installation/), a small free tool. Then, in a terminal:

```
uv tool install https://github.com/orgenom/codeatlas/releases/download/v0.5.0/codeatlas-0.5.0-py3-none-any.whl
```

See an example map with `codeatlas demo`. Ctrl+C stops it.

- **`codeatlas` not found?** Run `uv tool update-shell` and open a new terminal.
- **Without uv:** `pipx install` with the same address works too, on Python 3.11 or newer.
- **Do not `pip install codeatlas`.** That name on PyPI is someone else's project.

**On Windows, without a terminal:** download [CodeAtlas-windows.zip](https://github.com/orgenom/codeatlas/releases/latest/download/CodeAtlas-windows.zip), right-click it, choose **Extract All**, then double-click `CodeAtlas.cmd`.

## Map your own code

In your project's folder, run:

```
codeatlas map .
```

It draws the parts, what uses what, and a sentence on each from the code's own words, in seconds and without AI. Nothing leaves your computer. This command is newer than 0.5.0, so it arrives with the next release.

To add why things are there and how they behave, a coding agent reads the code and carries on. With [Claude Code](https://claude.com/claude-code):

1. In your project's folder, run `codeatlas skill install --profile claude`.
2. Start Claude Code there and ask: *"Map this repository with CodeAtlas."* It writes a file ending in `.atlas.json`.
3. Open it: `codeatlas view my.atlas.json`.

Another agent works too: see [the exploration skill](docs/skill.md#use-it).

To send the map to someone, `codeatlas publish my.atlas.json --one-file` writes one HTML file they open by double-clicking.

## Docs

| To | Read |
|---|---|
| Find your way around the map | [The viewer](docs/viewer.md), and [what each shape stands for](docs/layouts.md) |
| Put a map on a web page | [Embed a map](docs/embed.md) |
| Look up a command | [Commands](docs/commands.md) |
| See what a branch or a pull request touches | [Maps for changes](docs/changes.md) |
| Let a coding agent ask the map while it works | [Coding agents](docs/agents.md) |
| Map a codebase, or several into one map | [The exploration skill](docs/skill.md), and [huge codebases](docs/lazy.md) |
| Show real traffic, errors and logs on the map | [Live data](docs/live.md) |
| Add owners, where things go, and publish for a team | [Team knowledge](docs/team.md) |
| Read or write an atlas file | [Atlas format](docs/atlas-format.md), [vocabulary](docs/vocabulary.md), [error codes](docs/diagnostics.md) |
| Add a language, a shape, a layout or a live source | [Extending](docs/extending.md), and [viewer internals](docs/viewer-internals.md) |
| See what changed | [Changelog](CHANGELOG.md) |

[The OpenTelemetry Demo](examples/otel-demo/README.md), 15 services in 11 languages, is mapped in full as a real-world example.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems as [SECURITY.md](SECURITY.md) says.

MIT licensed. See [LICENSE](LICENSE).
