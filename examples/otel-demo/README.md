# The OpenTelemetry Demo, mapped

An atlas of [open-telemetry/opentelemetry-demo](https://github.com/open-telemetry/opentelemetry-demo)
(the "Astronomy Shop") at commit `bc82e79`: 15 services in 11 languages behind
one Envoy front door, with Postgres, Valkey, Kafka, a feature-flag service, an
LLM agent and a full telemetry stack. It was made by the exploration skill, not
by hand, and every link cites the line it was read from.

| File | What it is |
|---|---|
| `otel-demo.atlas.json` | 95 entities, 145 links, 20 flows, 5 stories, 40 groups (one container per compose service, and a `stack` group per compose tier). |
| `otel-demo.overlay.json` | Git history, counts only (no author names). |
| `otel-demo.sim.json` | Simulated traffic shaped like the demo's load generator. |
| `otel-demo.live.json` | The live file: an OTLP source, a rule that drops health checks, redaction of card numbers and email addresses, store limits. |
| `otelcol-config-extras.yml` | Drop-in collector config that sends the running demo's telemetry to CodeAtlas. |
| `work/` | The skill run's fragments and team proposals. |
| `build/` | The scripts the run wrote its fragments with, so the run can be repeated. |

## Look at it

```
uv run codeatlas view examples/otel-demo/otel-demo.atlas.json
```

That runs on simulated traffic. To open source previews as well, clone the demo,
check out `bc82e79` and add `--root shop=<path to the clone>`.

## Watch the real demo on the map

The demo's collector receives everything its services emit. One extra exporter
sends a copy to CodeAtlas.

1. Start the viewer. It listens for OTLP on `127.0.0.1:4318`.

   ```
   uv run codeatlas view examples/otel-demo/otel-demo.atlas.json --live
   ```

2. In a clone of the demo, replace `src/otel-collector/otelcol-config-extras.yml`
   with the file of that name from this folder, then start the demo.

   ```
   make start
   ```

   The demo loads that file last, as its seam for forks. The exporter posts
   OTLP/JSON to `http://host.docker.internal:4318`, which needs no extra Python
   package on the CodeAtlas side. The collector itself keeps port 4318 inside the
   compose network, so the two do not clash.

3. Switch the Live bar from Simulated to Real.

Docker Desktop (Windows, macOS) resolves `host.docker.internal` by itself. On
plain Linux Docker, add `extra_hosts: ["host.docker.internal:host-gateway"]` to
the `otel-collector` service; CodeAtlas listens on loopback only, so the
collector may also need host networking there.

How names are placed: each service's `OTEL_SERVICE_NAME` is a runtime hint on
its entity, gRPC spans match `oteldemo.<Service>/*`, HTTP spans match the
routes read from the code, and Valkey, Postgres and Kafka client spans land on
the store they name (`db.system.name`, `messaging.destination.name`).
`codeatlas live unplaced examples/otel-demo/otel-demo.atlas.json --listen 60`
prints whatever could not be placed, as rules to fill in.

The collector's own logs land on `otel-collector` (its image's default
`service.name` is `otelcol-contrib`), the Valkey file log on Valkey, and the
Postgres receiver's query samples on Postgres through a rule in the live file.

**Checked against a real run** of `make start` (images 3.2.0, Docker Desktop on
Windows): over a minute, about 12,000 spans and logs arrived and none was left
unplaced. 29 parts light up. The AI parts stay dark because the agent runs only
with `make start-agentic`, so the load generator's calls to it fail.

## The simulated traffic

`build/tune_sim.py` sets the numbers and says where each comes from:

- Load is 0.9 requests a second: 5 Locust users, each waiting 1 to 10 seconds.
- Flow shares are the Locust task weights (browse 10, recommendations 3, ads 3,
  add to cart 2, checkout 2, home page 1).
- Every failure flag is off, as in `src/flagd/demo.flagd.json`. To rehearse a
  drill, raise the share of "Payment is declined" in the viewer's Traffic panel.
- Store limits are the containers' memory limits from the compose files.
- Step times are estimates, not measurements. `codeatlas live snapshot` on a
  real run gives real ones.

## Run it again

```
git clone https://github.com/open-telemetry/opentelemetry-demo && git -C opentelemetry-demo checkout bc82e79
uv run codeatlas init work --title "OpenTelemetry Demo" --root shop=opentelemetry-demo
cp -r examples/otel-demo/work/team work/
export OTEL_DEMO_WORK=work
python examples/otel-demo/build/gen_entities.py
python examples/otel-demo/build/gen_links.py
python examples/otel-demo/build/gen_flows.py
uv run codeatlas assemble work -o out/otel-demo.atlas.json
uv run codeatlas live hints out/otel-demo.atlas.json --work work --out work/fragments/90-system.runtime.json
uv run codeatlas assemble work -o out/otel-demo.atlas.json
python examples/otel-demo/build/tune_sim.py out/otel-demo.sim.json
uv run codeatlas check out/otel-demo.atlas.json --work work
uv run codeatlas edges work --expect examples/otel-demo/build/edges.txt
uv run codeatlas history out/otel-demo.atlas.json --work work --counts-only
```

The generators check that every quoted phrase still occurs exactly once in the
file it cites, so on a newer commit of the demo they list what moved.

The [OpenTelemetry Demo](https://github.com/open-telemetry/opentelemetry-demo) is
copyright the OpenTelemetry Authors and licensed under
[Apache-2.0](https://github.com/open-telemetry/opentelemetry-demo/blob/main/LICENSE).
This folder describes it: the atlas, its fragments and `otelcol-config-extras.yml`
quote short excerpts of the demo's code and configuration (each `x-quote` and
`find`) under that licence, to cite where each fact comes from. The reviewer
handles in `work/team/` come from its public `.github/component_owners.yml`.
