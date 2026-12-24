# The showcase atlas

`codeatlas demo` opens the atlas in this folder. It ships inside the wheel, so
anyone who installs CodeAtlas can see a map without writing one first.

The atlas maps CodeAtlas itself: the Python package, the viewer, the skill and the
live and team layers, with flows, four stories, a git history overlay (counts only,
no author names) and a code metrics overlay. It is assembled from the fragments in
`examples/showcase/work/`: change those, never the atlas, then run

```
uv run python scripts/refresh_maps.py showcase
```

`scripts/check.py` fails when the fragments quote code that is gone, or when the atlas
was not made again after they changed.

## Replacing the showcase

Put these files here:

| File | What it is |
|---|---|
| `codeatlas.atlas.json` | The atlas. Required: `codeatlas demo` opens this name. |
| `codeatlas.overlay.json` | Optional. Git history overlay (`codeatlas history`). |
| `codeatlas.metrics.overlay.json` | Optional. Code overlay (`codeatlas metrics`). |
| any other `codeatlas.<kind>.overlay.json` | Optional. Every overlay named `<name>.<kind>.overlay.json` beside the atlas is loaded. |
| child atlases (`*.atlas.json`) | Only if the atlas links to them (`child_atlas.href`). |

Then check:

```
uv run codeatlas validate src/codeatlas/showcase/*.json --follow
uv run pytest tests/test_demo.py
uv run codeatlas demo
```

Every `.json` file in this folder is copied to the user's cache folder
(`%LOCALAPPDATA%\codeatlas\demo`, `~/Library/Caches/codeatlas/demo` or
`~/.cache/codeatlas/demo`) and served from there, so dragged positions never
write into the installed package.

## Source preview

The atlas cites files by source id. When `codeatlas demo` runs from a source
checkout, it looks for each source's files in the repository root and in
`examples/*/project`, and serves those that it finds for the source preview.
Installed from a wheel there is no source, and the map works without it.
`codeatlas demo --root ID=PATH` points a source at a folder by hand.

## Live demo

`codeatlas demo` turns on made-up live traffic (`codeatlas view --demo`). It
follows the atlas's flows (or its links, if there are no flows) and places
itself by the atlas's own evidence paths, so it needs no runtime hints.
`--no-live` turns it off.
