# Launchers

One-step starters for people who do not develop software. Each one makes sure
[uv](https://docs.astral.sh/uv/) is there (installing it after asking), installs
CodeAtlas from the wheel lying next to it, and opens the showcase map with
`codeatlas demo`, or a given atlas with `codeatlas view FILE`. Node is never
needed: the wheel carries the built viewer.

| File | For | How |
|---|---|---|
| `CodeAtlas.cmd` | Windows | Double-click it. Drag an `.atlas.json` onto it to open that map. |
| `codeatlas.sh` | macOS, Linux | `sh codeatlas.sh`, or `sh codeatlas.sh my.atlas.json`. |
| `READ ME FIRST.txt` | Windows | The note that goes in the zip, in plain words. |

## What they do

1. Find `uv` on `PATH`, or where its installer puts it
   (`%USERPROFILE%\.local\bin`, `~/.local/bin`, or the older `.cargo\bin`).
   If it is not there, say what will be installed and from where, wait for a
   key, and run the official installer
   (`powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"`,
   or `curl -LsSf https://astral.sh/uv/install.sh | sh`). It installs for the
   user only. `PATH` is updated for the session.
2. Find `codeatlas-<version>-*.whl` next to the launcher. If `codeatlas --version`
   already says that version, skip the install, so later starts are quick and
   work offline. Otherwise `uv tool install --force <wheel>`, which also gets a
   Python if the machine has none. With no wheel next to it, an installed
   CodeAtlas is used as it is.
3. Run `codeatlas demo`, or `codeatlas view FILE` for a dropped or given file.

Any failure leaves the window open with a plain message, until a key is pressed.

## The release zip

`.github/workflows/release.yml` builds `CodeAtlas-windows.zip` on every `v*` tag:
the wheel, `CodeAtlas.cmd`, `READ ME FIRST.txt`, `LICENSE` and
`THIRD_PARTY_LICENSES.txt` (the licences of what the viewer bundles), side by
side at the top of the zip, so Windows' "Extract All" makes one folder holding
them all. To make it by hand:

```
cd viewer && npm ci && npm run build && cd ..
uv build
zip -j dist/CodeAtlas-windows.zip dist/*.whl launch/CodeAtlas.cmd "launch/READ ME FIRST.txt" LICENSE viewer/dist/THIRD_PARTY_LICENSES.txt
```

## Editing CodeAtlas.cmd

- `.gitattributes` keeps it CRLF: `cmd.exe` can misread labels in a batch file
  with LF line endings.
- It uses labels and `goto`, never blocks in parentheses: a `PATH` holding
  `C:\Program Files (x86)\...` ends a block early when expanded inside one.
- Paths are only ever used inside quotes, or printed through a `for` variable,
  so names with spaces, `&` or parentheses are safe.
- Check after each program with `if errorlevel 1`, which means "1 or more".
- It has not been run on Windows by CI. Try a change by hand: double-click with
  and without uv installed, with and without the wheel next to it, and drag an
  atlas onto it from a folder whose name has a space.
