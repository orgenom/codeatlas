# Contributing

Issues and pull requests are welcome. For a large change, open an issue first so the approach can be agreed before the work.

## Setting up

You need [uv](https://docs.astral.sh/uv/), Node 22 for the viewer, and Git 2.29 or newer: this repository uses SHA-256 object names, which older Git and some Git tools cannot read. Then follow [Develop](README.md#develop) in the README.

## Before a pull request

```
cd viewer; npm ci; cd ..
uv run python scripts/check.py
```

It runs what CI runs: lint, types, Python and viewer tests, the drift checks on generated files, and the viewer build. `--smoke` adds the browser check, which needs Playwright with Chromium. CI on a pull request runs the Linux checks without the smoke test, so run `--smoke` yourself before asking for a merge; a maintainer can start it on CI by hand (`gh workflow run check.yml -f smoke=true`).

- Add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md) for anything a user would notice.
- Regenerate what the drift checks name (`codeatlas schema`, `codeatlas docs ...`, `npm run gen`, `npm run docs`) rather than editing generated files by hand.
- New kinds, shapes, ecosystems, layouts and panels go through the extension points in [docs/extending.md](docs/extending.md).
- Atlases committed as examples must describe public code only.

## Licence

By contributing you agree that your contribution is licensed under the [MIT licence](LICENSE) of this project.
