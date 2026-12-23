# Live data on the map

The atlas is a picture of the code. Live mode lays what the running system is
doing on top of it: requests moving along the belts, errors ringing the box
they came from, logs rising as sparks, a database tank filling toward its
limit. The atlas file never changes. Everything live comes from the
`codeatlas view` server, which reads your monitoring stack and sends the page
small sums over a server-sent event stream.

```
your services ── OTLP ──┐
log files ──────────────┤
Tempo, Prometheus, ─────┼──▶ codeatlas view --live ──SSE──▶ the page
Loki, Sentry, Grafana ──┘     places, sums, redacts         draws
```

## Try it

```
codeatlas view examples/tiny/tiny.atlas.json
```

The tiny example has a simulated environment beside it (`tiny.sim.json`), so
the map shows made-up traffic along its flows straight away: the Live bar says
**Simulated** and is striped, so it is never taken for real data. See
[Simulated traffic](#simulated-traffic). Nothing is read from your machine.

The Live bar starts as a small pill in the top right: where the data comes
from, the call rate and a sparkline of the last minute. Click it for the full
bar (source switch, window, pause, back to now, sources); ▴ folds it again.

To watch a real program that already speaks OpenTelemetry:

```
codeatlas view my.atlas.json --live
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 python -m myapp
```

To send the demo traffic as real OTLP to any receiver (a collector, or the
viewer): `codeatlas live demo my.atlas.json --send http://localhost:4318`.

## What you see

| On the map | Means | Where it comes from |
| --- | --- | --- |
| Meter on a box | requests a second arriving there, and p95 | spans placed on it |
| Glowing belt, warm copper | calls along a link drawn by the atlas; brighter is busier. On a circuit the copper itself warms with the call rate, and a link nothing used stays plain | a span and its parent on two boxes |
| Comet on a link | one call, leaving at its own moment, in the link's colour. It lands, the callee works, and the reply rides back, red if the call or one below it failed. Fatter for more bytes | the same, one span at a time (see [Calls in flight](live-reference.md#calls-in-flight)) |
| Lights on a roof | one per call the thing is working on right now, yellow past eight | spans that have landed and not yet replied |
| Dashed belt | calls the atlas draws **no** link for: drift | as above, `drawn: false` |
| Red ring | share of failed requests over the threshold | span status, error events |
| Issue mark | a grouped error, with its count and link | Sentry, error events, tracebacks in logs |
| Spark | a log line, warnings and errors coloured | log records |
| Tank | how full: used against limit. A drum, or a circuit memory carrier's capacitor, shows it in its own tank; other shapes get a glass tank beside them | gauges (`db.used` and `db.limit`, `redis.memory.used` and `redis.maxmemory`, or the `capacity` in the live file) |
| Port lights, ribbon glow | an outside service's lights (orb, circuit jack) and a way in's ribbon (gate, circuit header) blink at the calls a second reaching them. On a circuit each **port** blinks for its own endpoint and each **wire** of a header glows for its own lane, red when that one fails | spans placed on them, by their route or endpoint (see [Parts of a thing](live-reference.md#parts-of-a-thing)) |
| Chip faces on memory | one chip per table: it flashes cool for reads, warm for writes, red when failing | client spans placed on the table, with `db.operation.name` or `messaging.operation.type` |
| Contact fingers on memory | the connection pool: one finger lit per eighth in use, yellow from 75%, red from 90% | `db.client.connection.count` (state `used`, `idle`) and `db.client.connection.max` |
| Plug collars on a jack | an AI service's tokens a second: brighter as it spends more | `gen_ai.usage.input_tokens` and `.output_tokens` on spans |
| LED flash, crystal beat, lighthouse pulse, turntable | an entry point's runs, a coordinator's dispatches, at the rate requests reach them. Still when nothing is measured | spans placed on them |
| Small lights | a function's dot (smd), a person's story rings (standee), a file bundle's window lines (rom), a closed repository's chips (module) flash once per call | spans placed on them |
| Short stripe on a chip | a chip failing more than the threshold: its stripe shortens and turns yellow, then red | span status |
| Floor gauge | any number a backend gives a thing | Prometheus `queries`, metrics |

A closed box stands for everything inside it. It counts what arrives from
outside, so a request that passes through three of its parts is counted once,
and it shows the slowest part's p95.

The **Live** bar at the bottom picks the window (1, 5 or 15 minutes), pauses
and scrubs back, freezes a window into a snapshot, and opens the trays: things
that could not be placed, and the state of each source. A badge warns when a
service reports a different code revision than the one the atlas was drawn
from.

The panel gains a **Live** section for the selected thing: the numbers per
window, how it was placed and how sure that is, gauges, issues and recent
logs. On a flow it shows how many real traces follow the flow's steps in
order (conformance), the real time of each step, and buttons to replay a
real trace along the flow. The Time view's **Real time** switch spaces the
flow's steps by when they really happen instead of one level each.

## Connect your own system

1. Run `codeatlas live hints my.atlas.json --write` once. It reads logger, route and span names from the code, so live names find their box.
2. Say where the data comes from in `<name>.live.json` beside the atlas. With no file, `--live` listens for OpenTelemetry on port 4318.
3. Run `codeatlas live check my.atlas.json`. It reads each source for a few seconds and reports how much was placed.
4. Open the map with `--live`. What matched nothing is in the **Unplaced** tray, each with a rule to copy into the live file.

[The live file](live-reference.md#the-live-file) has every field, and [How names find their box](live-reference.md#how-names-find-their-box) says why something landed where it did.

## Sources

`codeatlas live adapters` lists them. Each one's options are in its module's
docstring under `src/codeatlas/live/adapters/`.

| Adapter | Reads | Kind |
| --- | --- | --- |
| `otlp` | OpenTelemetry traces, logs and metrics over OTLP/HTTP (JSON, and protobuf with the `live-otlp` extra) | push |
| `tail` | log files: JSON lines, Python and Serilog layouts, or your own regex; tracebacks become errors | push |
| `sim` (or `demo`) | simulated traffic from the sim profile | push |
| `tempo` | Grafana Tempo trace search | poll |
| `prometheus` | span metrics and service graph from the OpenTelemetry collector, plus your own PromQL `queries` as gauges | poll |
| `loki` | a LogQL query | poll |
| `sentry` | issues, placed by the frames of their latest event | poll |
| `grafana` | Tempo, Loki and Prometheus through one Grafana service account token | poll |

The `otlp` receiver listens on 127.0.0.1:4318, and the same `/v1/traces`,
`/v1/logs` and `/v1/metrics` paths are served on the viewer's own port, so a
collector that already holds 4318 can send a second copy to the viewer.

The `grafana` adapter goes through Grafana's data source proxy,
`/api/datasources/proxy/uid/<uid>/...`, so the backends need not be reachable
from your machine and one Viewer-role token reaches all three. It does not use
`/api/ds/query`: the proxy returns each backend's own answer, which the Tempo,
Loki and Prometheus adapters already read.

Poll adapters can also read a past window. That is how the scrub bar goes
further back than the page has kept, and how `codeatlas live snapshot --since
15m` freezes a window that is already over.

Other stacks plug in through the `codeatlas.live` entry point group; see
[extending.md](extending.md#live-adapters).

## Simulated traffic

Before anything is connected, or to see how the map behaves under a load the
real system has not had yet, the viewer runs a simulated environment: made-up
spans, logs, errors and gauges shaped like real ones, placed and summed exactly
as real data is.

It comes from `<name>.sim.json` beside the atlas:

- `codeatlas assemble` writes it for every new atlas, unless the work folder was
  made with `codeatlas init --no-sim`. Later assembles add new flows and things
  and drop gone ones, and keep every number you tuned.
- `codeatlas live sim my.atlas.json --write` writes one for an atlas made any
  other way (`--load`, `--no-hot-spots`, `--force` to start over).

What each number means, and how the first guess is made, is in the [reference](live-reference.md#the-simulated-environment).

**Tuning while it runs.** The Live bar's **Traffic** button opens sliders for
load, errors, latency, the daily wave, spike size and how often spikes come,
**Spike now**, and how often each flow runs. The map answers within a second.
**Keep this tuning** writes it to `<name>.sim.json`.

**Real and simulated.** `codeatlas view` runs the simulation whenever the
profile is there (`--no-sim` to leave it out). With `--live` or a live file as
well, the bar gets a **Real | Simulated** switch: one feeds the map at a time,
and switching starts the map afresh, so made-up and real numbers never mix.
`--sim` starts on the simulation. The panel's section reads "Live · simulated"
while it runs.

A map with a live file starts on **Real**. Until a real source sends something
the map is empty, and the bar says **Waiting for data: nothing received yet**
(hover it for what each source is listening on) with **Show simulated** beside
it.

`codeatlas live demo my.atlas.json --send URL` sends the same traffic as real
OTLP to a collector, to test a pipeline end to end.

## Snapshots

```
codeatlas live snapshot my.atlas.json --since 15m
```

writes `my.runtime.json`: an overlay (like `codeatlas history`) with live
rate, errors, p95, logs and fill level per entity, plus the whole live state
for the panel. The viewer loads it when it sits beside the atlas, with no
server and no monitoring: send it with the atlas to show what the system was
doing. Redaction has already been applied.

## Safety

- The server listens on 127.0.0.1 only. The live routes need the per-run token
  the page is given; the OTLP paths accept only JSON or protobuf bodies, so a
  web page cannot post to them without the browser asking first.
- Secrets are named in the live file as `env:NAME` or `keyring:service/user`
  and read by the adapter when it starts. The page never sees them, nor any
  backend URL with credentials.
- Live mode is for one person on their own machine. Sharing a live view with a
  team means a snapshot, or each person running their own viewer.

## Known limits

- The adapters for Tempo, Prometheus, Loki, Sentry and Grafana are tested
  against recorded answers, not live servers. Field names differ between
  versions; `codeatlas live check` shows what each one actually read.
- Placement is only as good as the hints and evidence in the atlas. Start with
  the simulation, then `live check`, then fill in the Unplaced tray.
