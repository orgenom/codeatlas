# Live data reference

How live data is placed, counted and drawn. To set it up, start with [Live data on the map](live.md).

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

## The live file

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

## Parts of a thing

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

## The simulated environment

`<name>.sim.json` beside the atlas describes [simulated traffic](live.md#simulated-traffic).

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

## Shapes with a gauge of their own

Some shapes take live numbers as params (drum and memory `monitored`, `fill` and `pool`; orb, gate, jack, header, smd, standee, rom and module `rate`; beacon and LED `pulse_rate`; hub and crystal `speed`; header, jack and memory `activity`; jack `tokens`), through the look feed in `viewer/src/live/layer.ts` (`OWN_GAUGE` names which shape takes what). The feed runs after the layout's skin, so it sees the shape really drawn: a circuit's memory, jack and header as much as a factory's drum, orb and gate. `viewer/src/view/feeds.ts` is the registry any other data source can use the same way. Values move in steps (5% for a level, whole calls a second for a rate), so a shape is rebuilt only when its number really changes.

