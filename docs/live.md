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
| Comet on a link | one call, leaving at its own moment, in the link's colour. It lands, the callee works, and the reply rides back, red if the call or one below it failed. Fatter for more bytes | the same, one span at a time (see [Calls in flight](#calls-in-flight)) |
| Lights on a roof | one per call the thing is working on right now, yellow past eight | spans that have landed and not yet replied |
| Dashed belt | calls the atlas draws **no** link for: drift | as above, `drawn: false` |
| Red ring | share of failed requests over the threshold | span status, error events |
| Issue mark | a grouped error, with its count and link | Sentry, error events, tracebacks in logs |
| Spark | a log line, warnings and errors coloured | log records |
| Tank | how full: used against limit. A drum, or a circuit memory carrier's capacitor, shows it in its own tank; other shapes get a glass tank beside them | gauges (`db.used` and `db.limit`, `redis.memory.used` and `redis.maxmemory`, or the `capacity` in the live file) |
| Port lights, ribbon glow | an outside service's lights (orb, circuit jack) and a way in's ribbon (gate, circuit header) blink at the calls a second reaching them. On a circuit each **port** blinks for its own endpoint and each **wire** of a header glows for its own lane, red when that one fails | spans placed on them, by their route or endpoint (see [Parts of a thing](#parts-of-a-thing)) |
| Chip faces on memory | one chip per table: it flashes cool for reads, warm for writes, red when failing | client spans placed on the table, with `db.operation.name` or `messaging.operation.type` |
| Contact fingers on memory | the connection pool: one finger lit per eighth in use, yellow from 75%, red from 90% | `db.client.connection.count` (state `used`, `idle`) and `db.client.connection.max` |
| Plug collars on a jack | an AI service's tokens a second: brighter as it spends more | `gen_ai.usage.input_tokens` and `.output_tokens` on spans |
| LED flash, crystal beat, lighthouse pulse, turntable | an entry point's runs, a coordinator's dispatches, at the rate requests reach them. Still when nothing is measured | spans placed on them |
| Small lights | a function's dot (smd), a person's story rings (standee), a file bundle's window lines (rom), a closed repository's chips (module) flash once per call | spans placed on them |
| Short stripe on a chip | a chip failing more than the threshold: its stripe shortens and turns yellow, then red | span status |
| Floor gauge | any number a backend gives a thing | Prometheus `queries`, metrics |

Shapes with a gauge of their own take live numbers as params (drum and memory `monitored`, `fill` and `pool`; orb, gate, jack, header, smd, standee, rom and module `rate`; beacon and LED `pulse_rate`; hub and crystal `speed`; header, jack and memory `activity`; jack `tokens`), through the look feed in `viewer/src/live/layer.ts` (`OWN_GAUGE` names which shape takes what). The feed runs after the layout's skin, so it sees the shape really drawn: a circuit's memory, jack and header as much as a factory's drum, orb and gate. `viewer/src/view/feeds.ts` is the registry any other data source can use the same way. Values move in steps (5% for a level, whole calls a second for a rate), so a shape is rebuilt only when its number really changes.

### Parts of a thing

The server also counts each thing's requests by the way in they used, and
whether they wrote, and sends them as `parts` (`{key: [count, errors, writes]}`
per window, at most 16 keys and `*` for the rest). The key is, first found:
`rpc.service/rpc.method`, `gen_ai.operation.name`, `http.route`,
`url.template`, `db.collection.name`, `messaging.destination.name`, and for a
client call the first step of its URL's path (`/v1`). A call writes when its
`db.operation.name` (or a database span's name) starts with INSERT, UPDATE,
DELETE, SET and the like, or its `messaging.operation.type` is `publish` or
`send`.

The page turns parts into one `activity` string per shape (`shapes/activity.ts`:
`"2,0.5w,0,4!"` is one token per lane, port or chip, `w` for mostly writes, `!`
for failing):

- **A header's lanes** come from the routes the atlas lists for it
  (`runtime.routes`): the step of the path after what every route shares names
  the lane, so `/api/cart` and `/api/products/{id}` are two lanes. The atlas
  needs no lane names, and `lanes` defaults to how many there are. A call is
  put in the lane of its route. Without routes, the keys are dealt to the
  lanes in name order.
- **A jack's ports** take the endpoints it was called on, dealt in name order,
  so each endpoint keeps its port.
- **A memory carrier's chips** are its tables, in the atlas's order. A store
  that lists no tables deals the collections its calls named to its chips; a
  table drawn as one stick lights all of its chips together.

Stores send a few more numbers when their gauges say them, shown on the part's
card and in the panel: `pool` (connections in use, of the most), `backlog`
(messages waiting: `kafka.consumer_group.lag_sum` from the Collector's Kafka
receiver), `hit_ratio` (`redis.keyspace.hits` against misses), and `tokens`
for an AI service.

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

## How names find their box

Monitoring speaks in services, routes, loggers, span names and file paths.
The atlas speaks in entity ids. Each event is placed by the first rung of this
ladder that matches; the rung is kept as its confidence.

| Rung | Confidence | Matches |
| --- | --- | --- |
| A rule in the live file | 1.0 | your own `rules` |
| `codeatlas.entity` attribute | 1.0 | set it in code when you want to be exact |
| Stack frame | 0.95 | the innermost in-app frame's file and line, against the atlas's evidence |
| `code.*` attributes | 0.9 | `code.file.path`, `code.function.name` (OpenTelemetry semantic conventions) |
| Route | 0.85 | `http.route` or a span named `GET /todos/{id}`, against runtime hints |
| Other attribute hint | 0.8 | any attribute named in an entity's hints |
| Logger | 0.75 | the logger name, against runtime hints |
| Peer | 0.7 | a client or producer span whose `server.address` (or `net.peer.name`, `peer.service`, the URL's host) matches an outside service's `runtime.hosts`, or whose `peer.service` is an outside service's name. Without it, a call to Stripe or an AI model lands on the service that made it |
| Store | 0.7 | a client or producer span that names a system (`db.system.name`, `messaging.system`) lands on the datastore, table, queue or topic whose name, id or `tech` says it (`redis` also finds `valkey`). A destination, table or database name picks the part inside. Two stores of one system are told apart by which one the calling service is linked to |
| Span name glob | 0.6 | runtime hints `spans` |
| Service | 0.4 | `service.name`: lands on the whole service, coarse |

What matches nothing is counted in the **Unplaced** tray, grouped by its
service and name, with a ready-made rule to copy. `codeatlas live unplaced`
prints the same list.

### Runtime hints, in the atlas

Each entity may carry a `runtime` object (see [atlas-format.md](atlas-format.md)):

```json
"runtime": {
  "service": "api",
  "routes": ["GET /todos", "POST /todos"],
  "loggers": ["app.store"],
  "functions": ["app.store.Store"],
  "spans": ["db.*"],
  "attributes": {"messaging.destination.name": "reminders"},
  "hosts": ["api.mailgun.net", "*.stripe.com"]
}
```

`hosts` is for an outside service: the hosts it answers on, as globs.

They describe the code, so they belong in the atlas, and the exploration skill
writes them. `codeatlas live hints my.atlas.json --write` reads logger, route
and span names straight from the sources (Python, C#, JavaScript, Go, Java) and
adds the ones it finds to the entities whose files they sit in. It also reads
quoted `https://` URLs in code and config, and gives each host to the outside
service whose name the host carries (`api.openai.com` to "OpenAI"), else to
the only outside service the code holding the URL links to. Documentation and
schema hosts (`github.com`, `w3.org`, `example.com` ...) are skipped.

### The live file

`<name>.live.json` sits beside the atlas. It says where data comes from and
holds the rules for names the hints cannot settle. It holds no secrets.

```json
{
  "sources": [
    {"adapter": "otlp"},
    {"adapter": "tail", "paths": ["logs/*.log"]},
    {"id": "grafana", "adapter": "grafana", "url": "https://grafana.example.com",
     "token": "env:GRAFANA_TOKEN",
     "tempo": {}, "prometheus": {}, "loki": {"query": "{service_name=~\"api|bot\"}"}}
  ],
  "rules": [
    {"match": {"service.name": "api", "name": "mail.*"}, "entity": "todo/server/mailer"},
    {"match": {"name": "healthz"}, "ignore": true}
  ],
  "redact": ["(?i)bearer\\s+\\S+", "\\b\\d{16}\\b"],
  "capacity": {"todo/db": 50e9},
  "error_threshold": 0.01
}
```

- **rules**: every key of `match` must hold (globs); `name` is the span,
  logger or metric name, other keys are attributes. A rule places the event on
  `entity`, or drops it with `ignore`. `kinds` limits a rule to `span`, `log`,
  `error` or `metric`.
- **redact**: regular expressions. Every match in a log body, error message or
  attribute is replaced by `‹redacted›` on the server, before anything is kept
  or sent to the page or written to a snapshot.
- **capacity**: a known limit for things that fill, when no gauge reports one.

`codeatlas live check my.atlas.json` runs the sources for a few seconds and
reports what each read and how much of it was placed.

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

## Calls in flight

With **Live** on, everything that moves on a link is a real call (or a simulated
one, which goes through the same code). Nothing loops and nothing is evenly
spaced unless the traffic is.

- **When it leaves.** A request from outside drops onto the thing it entered at,
  at its own moment within the half second the server sends. Each call below it
  leaves when the one above it lands, as long after as it really did.
- **How long it is held.** Calls take milliseconds, so time is stretched for the
  eye: a 5 ms call is held about a tenth of a second, a 500 ms one about three
  seconds, and nothing longer than three. A caller's reply waits for the replies
  of the calls below it, so a slow dependency shows as lights piling up on its
  roof and on every roof above it.
- **Failure.** A call goes out like any other. Its reply comes back red when its
  span failed, and so does every reply above it in that request.
- **Size.** A comet is fatter when the span says how many bytes the call
  carried (`http.request.body.size`, `http.response.body.size`, their older
  `*_content_length` names, `messaging.message.body.size`). Most spans do not
  say; those are drawn at one size.
- **Where.** Calls spread over up to three lanes of the link, and take the
  link's own colour, so calls, reads and writes look different.
- **Stand-ins step aside.** The grey trains (one per recorded flow) and the
  pulses a style puts on a pipe are drawn from the atlas alone. While Live is on
  they are hidden, and come back when Live is switched off.
- **A story has the map to itself.** While a flow is being read no live call
  is drawn, and trains, pulses and the parts' own animations hold still. The
  step is drawn the way a call is: a comet along its link in the link's colour,
  a flash where it lands, and one light on the roof while the step is read.
  Live numbers, rings and warm copper stay. Close the story and calls fly again.
- **Too many to draw.** The server sends at most 240 calls each half second and
  the page draws at most 500 at once. Past that, whole requests are left out
  evenly, never half of one, and the Live bar says **1 drawn in N requests**.
  Meters, rings and copper still count every call.
- **Sums only.** A backend that reports rates instead of spans (a service graph,
  span metrics) has no single calls to draw. Its links get a few one-way comets
  each tick and no replies, since nothing says when they returned.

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

The first guess comes from the atlas: flows a story plays run most, the other
branches of a story's choices and forks of a flow run less, and flows a
developer sets off (editing a contract, a build) do not run at all. Each step
takes a typical time for its kind of thing (a way in a few ms, a database a few
more, an outside service 150 ms), and one step is slow and one fails now and
then, marked `"why": "a hot spot"`, so the map has something to show.

A few things the first guess reads from the atlas rather than assuming:

- A flow that starts at a build or deploy tool (`tech` such as `make`, `docker
  compose`, `github actions`) does not run, even when a story plays it.
- A flow that starts at a load generator (Locust, k6 and the like) does not run:
  it is the load, and counting it again would double the traffic.
- An `external_service` that a container, process or host group holds, or that
  has a runtime service name, is started with the system, so it gets a local
  call's time and not 150 ms.
- A store's limit comes from `capacity` in `<name>.live.json` when it is
  there. Otherwise it is marked `"why": "a guess"`: 256 MB for an in-memory
  store such as Redis or Valkey, 50 GB for the rest.

| Field | Means |
| --- | --- |
| `load` | requests a second arriving at the ways in |
| `errors`, `latency` | multiply every error rate and every time |
| `wave` | `period` seconds and `depth` (0 to 1): load rises and falls, a day squeezed into minutes |
| `spikes` | `every` seconds (0 for none), `length` seconds, `factor`: a burst at the end of each period. Under a spike, times stretch and a few more calls fail, as a real system queues |
| `flows` | per flow: `share` (how often it runs, 0 for never) and `error_rate` |
| `stations` | per thing: `ms` (typical time), `error_rate`, and `bytes` (what one call there carries; guessed from the kind of thing when left out) |
| `stores` | per datastore: `used` (0 to 1), `limit` in bytes, `growth` (share of the limit an hour), `pool` (most connections, 20 when left out) |
| `seed` | the same traffic every run |

Each simulated call says what it used, as real instrumentation would, so the
small parts light up too: a way in's call names one of its `runtime.routes`
(earlier ones more often), a call to a store reads or writes by the link it
came along (`writes` writes, `reads` and `consumes` read, others write about
one time in three), a call to an outside service names a host (its first
`runtime.hosts`, else `<name>.example.com`) and an endpoint per link into it,
and an AI service (a word such as `llm`, `openai` or `ai` in its id, name,
`tech` or tags) spends tokens. Calls to stores and outside services are placed
on them directly, not by the code file they cite. Each store sends a
connection pool that fills with load, an in-memory store its cache hits and
misses, and a broker (Kafka, RabbitMQ, a queue or topic) a backlog that grows
under load and drains when it falls.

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
