# Security

## Reporting a problem

Please report security problems privately: on GitHub, open the **Security** tab of this repository and choose **Report a vulnerability**. Do not open a public issue for them.

Say what is affected (a command, the viewer, a published site), how to reproduce it, and what it lets someone do. You will get an answer within a week.

## What CodeAtlas exposes

- `codeatlas view` and `codeatlas demo` serve on `127.0.0.1` only, on a free port. They answer only requests addressed to `127.0.0.1` or `localhost` (and names given with `--allow-host`). Reading source lines, saving the layout and opening the editor need a token that only the served page can read. See [docs/viewer.md](docs/viewer.md).
- The OTLP receiver for `--live` listens on `127.0.0.1:4318` by default and accepts telemetry from any local program.
- An atlas can quote source code. `codeatlas publish` copies the atlas and its overlays into the site or page it makes, so publish only what the readers may see.
- The exploration skill runs in your agent host with that host's permissions. CodeAtlas adds no network calls of its own.
