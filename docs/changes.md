# Maps for changes

A map can show what a branch or a pull request touches, and what that reaches: the parts that use what changed, their tests, the flows to try and the rules to keep. It can also say that the code has moved on since the map was made.

![A pull request on the map: changed parts are amber, parts that use or test them are blue, and a list beside the map names each part with its files](images/changes.jpg)

You need a map of the code and the code itself in a git checkout. `codeatlas map .` makes a map in seconds.

## See it on the map

`codeatlas view FILE` has a **Changes** button in the bar when it finds the code. It offers what there is to compare:

- **Your branch**: everything it has that the default branch does not, with what you have not committed yet.
- **Not committed yet**: only the files you are working on.
- **Since the map was made**: every change after the commit the map was drawn from.

The box under them takes another branch, a tag, a range such as `v1.2..v1.3`, or a pull request such as `#43`.

Changed parts turn amber, new ones green, and ones that are gone red. Parts that use or test a changed one turn blue. The rest goes grey. The panel on the left lists each part with its files and line counts. Click a part to go there, or a file to open it in your editor. `Esc` takes the change off and gives the colours back.

To keep only the parts to check solid, type `change:affected` in Find.

## When the code has moved on

If the code has commits the map does not know, a line at the top says so, with how many and how many parts they touch. **Show where** puts those changes on the map. The line goes away when you close it, and comes back when the code moves again. It says nothing when only files outside the map changed.

To bring the map up to date, run `codeatlas map .` again, or ask your agent to update an atlas it wrote.

## In the terminal

```
codeatlas changes my.atlas.json
codeatlas changes my.atlas.json release-2
codeatlas changes my.atlas.json --pr 43
```

| You write | It compares |
|---|---|
| nothing | This branch with the default branch. On the default branch, what is not committed, or else what came after the map. |
| `branch`, `work` or `map` | The three from the Changes button. |
| `release-2` | That branch with the default branch. |
| `v1.2` | A tag or a commit with the code as it is now. |
| `v1.2..v1.3` | Two points with each other. With three dots, the second with where it left the first. |
| `--pr 43` | A pull request, fetched from `origin`. Add the branch it goes into when that is not the default one. It works for GitHub and GitLab. |

`--view` opens the map on it. `--format markdown` writes a summary with a diagram, and `--format json` is for scripts. When the code is not where the map expects it, say where with `--root ID=PATH`.

## On a pull request

This step puts the summary on the run's page in GitHub Actions. It makes a fresh map each time, so there is nothing to keep up to date:

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0            # the comparison needs the history
- uses: actions/setup-python@v5
  with:
    python-version: "3.12"
- run: pip install "$CODEATLAS"   # the address from the README's install line
- run: |
    codeatlas map . --no-view
    codeatlas changes .codeatlas/map/atlas.json --format markdown >> "$GITHUB_STEP_SUMMARY"
```

For reviewers to open the map itself, `codeatlas publish FILE --one-file --changes branch` writes one HTML file that opens on the change.

## What it can miss

What a change reaches comes from the links and flows on the map. It is a list of places to look, not a test. A link the map does not have is not followed, and a change to one line counts as much as a rewrite. Files no part accounts for are listed under **Not on the map**.

## Add your own

A plugin can add a comparison (such as "since the last release") or a format for `--format`: see [Extending](extending.md).
