"""Live traffic on the small parts of a thing: a way in's lanes, an outside service's ports, a
store's tables, and the gauges stores and AI services send."""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from codeatlas.live.aggregate import Aggregator
from codeatlas.live.config import LiveConfig
from codeatlas.live.events import MAX_PARTS, Event, is_write, part_key, peer_of, tokens_of
from codeatlas.live.hints import collect, host_owner, scan_hosts
from codeatlas.live.hub import Ingestor, level_of_gauges, store_gauges
from codeatlas.live.resolve import Resolver
from codeatlas.live.sim import Simulator

REPO = Path(__file__).resolve().parent.parent
TINY = REPO / "examples" / "tiny" / "tiny.atlas.json"
OTEL = REPO / "examples" / "otel-demo" / "otel-demo.atlas.json"


@pytest.fixture
def atlas() -> dict[str, Any]:
    return json.loads(TINY.read_text(encoding="utf-8"))


def span(attrs: dict[str, Any], name: str = "op", kind: str | None = None, **kw: Any) -> Event:
    return Event(
        "span",
        kw.pop("time", 1000.0),
        name,
        {"service.name": "todo-server"},
        attrs,
        span_kind=kind,
        **kw,
    )


# -- what a call used -----------------------------------------------------------------------


def test_part_key_names_the_way_in() -> None:
    assert part_key(span({"http.route": "/api/cart/{id}"})) == "/api/cart/{id}"
    assert (
        part_key(span({"rpc.service": "oteldemo.Cart", "rpc.method": "AddItem"}))
        == "oteldemo.Cart/AddItem"
    )
    assert part_key(span({"gen_ai.operation.name": "chat", "http.route": "/x"})) == "chat"
    # A client call with only a URL is named by the first step of its path, not one name per id.
    assert (
        part_key(span({"url.full": "https://api.stripe.com/v1/charges/ch_9?x=1"}, kind="client"))
        == "/v1"
    )
    assert part_key(span({"url.full": "https://api.stripe.com/v1/charges"}, kind="server")) is None
    assert part_key(span({"db.collection.name": "orders"}, kind="client")) == "orders"
    assert part_key(span({})) is None


def test_is_write_reads_the_operation() -> None:
    assert is_write(span({"db.operation.name": "INSERT"}))
    assert is_write(span({"db.system.name": "postgresql"}, name="UPDATE shop.orders"))
    assert not is_write(span({"db.system.name": "postgresql"}, name="SELECT shop.orders"))
    assert is_write(span({"db.system": "redis", "db.operation": "hset"}))
    assert is_write(span({"messaging.operation.type": "publish"}))
    assert not is_write(span({"messaging.operation.type": "receive"}))
    assert is_write(span({}, kind="producer"))
    assert not is_write(span({"http.request.method": "POST"}))


def test_tokens_and_peer() -> None:
    assert tokens_of(
        span({"gen_ai.usage.input_tokens": 600, "gen_ai.usage.output_tokens": 200})
    ) == (600.0, 200.0)
    assert tokens_of(span({"gen_ai.usage.prompt_tokens": 10})) == (10.0, 0.0)
    assert tokens_of(span({})) is None
    assert peer_of(span({"server.address": "api.openai.com"})) == "api.openai.com"
    assert peer_of(span({"url.full": "https://user@hooks.stripe.com:443/x"})) == "hooks.stripe.com"
    assert peer_of(span({})) is None


# -- sums ---------------------------------------------------------------------------------


def test_parts_are_summed_per_way_in_with_writes_and_capped() -> None:
    agg = Aggregator()
    now = 1000.0
    for route in ["/a", "/a", "/b"]:
        agg.entry("e", span({"http.route": route}, time=now), now)
    agg.entry("store", span({"db.operation.name": "INSERT"}, time=now), now)
    agg.entry("store", span({"db.operation.name": "SELECT"}, time=now, error=True), now)
    agg.entry("plain", span({}, time=now), now)
    for i in range(MAX_PARTS + 5):
        agg.entry("many", span({"http.route": f"/r{i}"}, time=now), now)
    snap = agg.snapshot()["entities"]
    assert snap["e"]["parts"] == {"/a": [[2, 0, 0]] * 3, "/b": [[1, 0, 0]] * 3}
    assert snap["store"]["parts"] == {"": [[2, 1, 1]] * 3}
    # Nothing named and nothing written: the parts would only repeat the totals.
    assert "parts" not in snap["plain"]
    many = snap["many"]["parts"]
    assert len(many) == MAX_PARTS + 1 and many["*"][0][0] == 5


def test_tokens_are_summed() -> None:
    agg = Aggregator()
    agg.entry(
        "llm", span({"gen_ai.usage.input_tokens": 500, "gen_ai.usage.output_tokens": 100}), 1000.0
    )
    agg.entry("llm", span({"gen_ai.usage.input_tokens": 300}), 1000.0)
    assert agg.snapshot()["entities"]["llm"]["tokens"] == [[800, 100]] * 3


def test_store_gauges_pool_backlog_hits() -> None:
    g = lambda v: {"value": v, "t": 1.0}  # noqa: E731
    assert store_gauges(
        {"db.client.connection.count.used": g(7), "db.client.connection.max": g(20)}
    ) == {"pool": [7, 20]}
    # No limit sent: in use plus idle is the most it has open.
    assert store_gauges(
        {"db.client.connection.count.used": g(3), "db.client.connection.count.idle": g(5)}
    ) == {"pool": [3, 8]}
    assert store_gauges({"kafka.consumer_group.lag_sum": g(42.4)}) == {"backlog": 42}
    assert store_gauges({"redis.keyspace.hits": g(90), "redis.keyspace.misses": g(10)}) == {
        "hit_ratio": 0.9
    }
    assert level_of_gauges({"redis.memory.used": g(50), "redis.maxmemory": g(200)}) == 0.25


def test_a_pool_gauge_splits_by_state(atlas: dict[str, Any]) -> None:
    ing = Ingestor(Resolver(atlas), LiveConfig())
    metric = lambda state, v: Event(  # noqa: E731
        "metric",
        1000.0,
        "db.client.connection.count",
        {},
        {"codeatlas.entity": "todo/db", "db.client.connection.state": state},
        value=v,
    )
    ing.ingest([metric("used", 4), metric("idle", 12)], 1000.0)
    assert ing.snapshot(1000.0)["entities"]["todo/db"]["pool"] == [4, 16]


# -- placing calls that leave the system ---------------------------------------------------


def test_a_client_call_lands_on_the_outside_service_by_host(atlas: dict[str, Any]) -> None:
    mail = next(e for e in atlas["entities"] if e["id"] == "todo/mail")
    mail["runtime"] = {"hosts": ["*.mailgun.net"]}
    resolver = Resolver(atlas)
    hit = resolver.place(span({"server.address": "api.mailgun.net"}, kind="client"))
    assert (hit.entity, hit.method, hit.confidence) == ("todo/mail", "peer", 0.7)
    # The same host on the server side is the system's own: not placed by host.
    assert (
        resolver.place(span({"server.address": "api.mailgun.net"}, kind="server")).method != "peer"
    )
    # Named by peer.service (its name or the last part of its id), even with no host listed.
    named = resolver.place(
        span({"peer.service": "Mail provider", "server.address": "10.0.0.9"}, kind="client")
    )
    assert (named.entity, named.method) == ("todo/mail", "peer")


def test_hosts_validate_in_the_atlas(atlas: dict[str, Any]) -> None:
    from codeatlas.model import Atlas

    next(e for e in atlas["entities"] if e["id"] == "todo/mail")["runtime"] = {
        "hosts": ["api.mailgun.net"]
    }
    Atlas.model_validate(atlas)


def test_hints_find_the_hosts_code_calls(tmp_path: Path, atlas: dict[str, Any]) -> None:
    text = 'URL = "https://api.mailgun.net/v3/send"\n# docs: "https://github.com/x/y"\nLOCAL = "http://localhost:9/"\n'
    assert scan_hosts(text) == [("api.mailgun.net", 1)]
    outside = {"a/llm": {"llm", "openai"}, "a/pay": {"stripe"}}
    assert host_owner("api.openai.com", None, outside, {}) == "a/llm"
    # No word in common: the only outside service the calling code links to.
    assert host_owner("api.mailgun.net", "svc", outside, {"svc": {"a/pay", "other"}}) == "a/pay"
    assert host_owner("api.mailgun.net", "svc", outside, {"svc": {"a/pay", "a/llm"}}) is None
    root = tmp_path / "code"
    (root / "app").mkdir(parents=True)
    (root / "app" / "mailer.py").write_text(text, encoding="utf-8")
    found = collect(atlas, {"tinytodo": root})
    assert found["todo/mail"]["runtime"]["hosts"] == ["api.mailgun.net"]


# -- the simulator says what each call used --------------------------------------------------


def test_sim_names_routes_reads_writes_hosts_and_tokens(atlas: dict[str, Any]) -> None:
    atlas = copy.deepcopy(atlas)
    by_id = {e["id"]: e for e in atlas["entities"]}
    by_id["todo/server/http"]["runtime"] = {"routes": ["GET /todos", "POST /todos/{id}/done"]}
    by_id["todo/mail"]["runtime"] = {"hosts": ["*.mailgun.net"]}
    sim = Simulator(atlas, seed=3)
    route = sim._detail("todo/server/http", {})
    assert route["http.route"] in ("/todos", "/todos/{id}/done") and route[
        "http.request.method"
    ] in ("GET", "POST")
    assert sim._detail("todo/db/todo", {"via": "store-writes"})["db.operation.name"] in (
        "INSERT",
        "UPDATE",
    )
    read = sim._detail("todo/db/todo", {"via": "store-reads"})
    assert read == {"db.operation.name": "SELECT", "db.collection.name": "todo"}
    out = sim._detail("todo/mail", {"via": "mailer-mail"})
    assert out == {"server.address": "api.mailgun.net", "url.template": "/https"}
    by_id["todo/mail"]["name"] = "OpenAI"
    ai = Simulator(atlas, seed=3)._detail("todo/mail", {})
    assert ai["gen_ai.operation.name"] == "chat" and ai["gen_ai.usage.input_tokens"] > 0
    # A call to a store or outside service lands on it, not on code that cites the same file.
    assert sim._attrs("todo/db/todo") == {"codeatlas.entity": "todo/db/todo"}


def test_sim_stores_send_a_pool_and_cache_hits(atlas: dict[str, Any]) -> None:
    sim = Simulator(atlas, seed=3)
    names = {e.name for e in sim.tick(1000.0, 1001.0) if e.kind == "metric"}
    assert {
        "db.used",
        "db.limit",
        "db.client.connection.count",
        "db.client.connection.max",
    } <= names


@pytest.mark.skipif(not OTEL.exists(), reason="example not present")
def test_sim_on_the_otel_demo_lights_lanes_tables_and_backlog() -> None:
    from codeatlas.live.sim import load_profile

    atlas = json.loads(OTEL.read_text(encoding="utf-8"))
    profile = load_profile(OTEL.with_name("otel-demo.sim.json"))
    profile.load = 20
    sim = Simulator(atlas, profile, seed=1)
    ing = Ingestor(Resolver(atlas), LiveConfig())
    for i in range(40):
        t = 1000.0 + i * 0.5
        ing.ingest(sim.tick(t - 0.5, t), t)
        ing.flush(t)
    snap = ing.snapshot(1020.0)["entities"]
    assert len(snap["shop/edge/frontend/api"]["parts"]) > 3
    assert any(w[0][2] for w in snap["shop/data/postgres/order"]["parts"].values())
    assert "backlog" in snap["shop/data/kafka"] and "hit_ratio" in snap["shop/data/valkey"]
    assert snap["shop/data/postgres"]["pool"][1] == 20
