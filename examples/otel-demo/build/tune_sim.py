"""Tune otel-demo.sim.json from what the demo's own files say.

Run after `codeatlas assemble` (which adds new flows and keeps tuned numbers):
    python tune_sim.py path/to/otel-demo.sim.json

Sources, all in the demo repository:
  src/load-generator/locustfile.py  5 users (LOCUST_USERS in .env), each waiting 1 to 10 s between tasks,
                                    so about 0.9 tasks a second. Task weights give the flow shares.
  compose*.yaml                     deploy.resources.limits.memory per container gives the store limits.
  src/flagd/demo.flagd.json         every failure flag is off by default, so no flow fails by design.
Times per step are estimates, not measurements. Replace them from a real run with `codeatlas live snapshot`.
"""
import json
import sys

path = sys.argv[1]
sim = json.load(open(path))

sim["about"] = ("Simulated traffic shaped like the demo's load generator: 5 Locust users, task weights from "
                "src/load-generator/locustfile.py, store limits from the compose memory limits. Step times are "
                "estimates, not measurements. Not connected to anything. See docs/live.md#simulated-traffic.")
sim["load"] = 0.9
sim["errors"] = 1.0
sim["latency"] = 1.0
sim["wave"] = {"period": 600.0, "depth": 0.15}  # Locust load is flat; a little movement keeps the map readable
sim["spikes"] = {"every": 0.0, "length": 20.0, "factor": 4.0}  # no bursts unless loadGeneratorFloodHomepage is on

W = "Locust weight"
flows = {
    "shop/shop-opens": (1, f"{W} 1 (index)"),
    "shop/product-viewed": (10, f"{W} 10 (browse_product)"),
    "shop/recommendations-listed": (3, f"{W} 3 (get_recommendations)"),
    "shop/ads-shown": (3, f"{W} 3 (get_ads)"),
    "shop/item-added": (4, f"{W} 2 (add_to_cart) plus one add per checkout"),
    "shop/shipping-previewed": (0.5, "only a real browser on the cart page asks; Locust's view_cart does not"),
    "shop/order-placed": (2, f"{W} 1 (checkout) + 1 (checkout_multi)"),
    "shop/order-accounted": (2, "once per order placed; full stack only"),
    "shop/order-screened": (2, "once per order placed; full stack only"),
    "shop/telemetry-exported": (2, "the collector batches; every request above feeds it"),
    "shop/payment-declined": (0, "paymentFailure is off by default; raise this to rehearse the drill"),
    "shop/valkey-pressured": (0, "valkeyMemoryPressure is off by default"),
    "shop/flag-switched": (0, "an operator does this by hand"),
    "shop/flags-scheduled": (0, "runs only when an operator has scheduled a flag"),
    "shop/load-generated": (0, "this is the load itself: counting it again would double the traffic"),
    "shop/assistant-asked": (0, "agentic stack only; Locust weight 3 (ask_agent) when it is up"),
    "shop/mobile-shops": (0, "the mobile app is run by hand"),
    "shop/stack-started": (0, "set off by a person: make start"),
    "shop/pr-checked": (0, "set off by a person opening a pull request"),
    "shop/contract-changed": (0, "set off by a person changing the code"),
}
for fid in sim["flows"]:
    if fid not in flows:
        raise SystemExit(f"new flow {fid}: give it a share in tune_sim.py")
sim["flows"] = {fid: {"share": float(s), "why": why} for fid, (s, why) in flows.items() if fid in sim["flows"]}

EST = "estimate"
stations = {
    "shop/edge/front-door": 1, "shop/edge/proxy": 1, "shop/edge/frontend/api": 8, "shop/edge/frontend/pages": 30,
    "shop/edge/frontend/rpc-gateways": 1, "shop/edge/frontend/client-gateway": 1,
    "shop/services/ad": 4, "shop/services/cart/service": 3, "shop/services/cart/store": 1, "shop/services/checkout/main": 12,
    "shop/services/checkout/kafka": 3, "shop/services/currency": 1, "shop/services/email": 20, "shop/services/payment/charge": 3,
    "shop/services/product-catalog/main": 4, "shop/services/quote": 5, "shop/services/shipping": 3,
    "shop/services/accounting/consumer": 15, "shop/services/fraud-detection/main": 5,
    "shop/data/valkey": 1, "shop/data/kafka/orders": 4, "shop/data/postgres/products": 3, "shop/data/postgres/order": 4,
    "shop/data/postgres/orderitem": 4, "shop/data/postgres/shipping": 4,
    "shop/flags/flagd": 2,  # in the stack, a local gRPC call: not the 150 ms of an outside service
    "shop/flags/flag-file": 1, "shop/telemetry/collector": 2, "shop/telemetry/collector/otlp": 1,
    "shop/telemetry/jaeger": 5, "shop/telemetry/prometheus": 8, "shop/telemetry/opensearch": 10,
    "shop/ai/llm": 900,
}
for eid, ms in stations.items():
    if eid in sim["stations"]:
        sim["stations"][eid] = {"ms": float(ms), "error_rate": 0.001, "why": EST}
sim["stations"]["shop/services/recommendation"] = {
    "ms": 60.0, "error_rate": 0.001,
    "why": "a hot spot, estimate: asks the catalogue for every product before it picks"}
sim["stations"]["shop/services/payment/charge"]["error_rate"] = 0.0
sim["stations"]["shop/flags/flagd"]["error_rate"] = 0.0

M = 1_000_000
stores = {  # used and growth are estimates; limit is the container's memory limit
    "shop/data/valkey": (0.3, 20 * M, 0.0), "shop/data/postgres": (0.5, 80 * M, 0.01), "shop/data/kafka": (0.6, 620 * M, 0.005),
    "shop/flags/flag-file": (0.1, 75 * M, 0.0), "shop/telemetry/jaeger": (0.5, 1200 * M, 0.02),
    "shop/telemetry/prometheus": (0.6, 200 * M, 0.01), "shop/telemetry/opensearch": (0.6, 1000 * M, 0.02),
}
for eid, (used, limit, growth) in stores.items():
    if eid in sim["stores"]:
        sim["stores"][eid] = {"used": used, "limit": float(limit), "growth": growth}

json.dump(sim, open(path, "w"), indent=2)
print(f"tuned {path}: load {sim['load']}/s, {sum(1 for f in sim['flows'].values() if f['share'])} flows running")
