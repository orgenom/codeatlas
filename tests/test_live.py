"""Live data:

placing runtime names on the atlas, summing them, the adapters and the server routes.
"""

from __future__ import annotations

import base64
import gzip
import json
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import pytest

from codeatlas.live import otlp
from codeatlas.live.adapters import adapter_class, names
from codeatlas.live.adapters.base import AdapterError
from codeatlas.live.adapters.tail import LogTail, Parser
from codeatlas.live.aggregate import Aggregator, Rolling, quantile, span_summary, span_values
from codeatlas.live.config import ConfigError, LiveConfig, SourceConfig, config_path, parse, secret
from codeatlas.live.demo import DemoTraffic
from codeatlas.live.events import Event, Frame, level_of
from codeatlas.live.hints import collect, merge_into, scan_text
from codeatlas.live.hub import Hub, Ingestor, level_of_gauges
from codeatlas.live.resolve import Resolver, module_of, normalise_template
from codeatlas.live.serve import answer, child_atlases, make_hub
from codeatlas.live.snapshot import snapshot_path, take
from codeatlas.live.traces import Trace, TraceSpan, conformance, follow
from codeatlas.viewer import ViewOptions, make_server

REPO = Path(__file__).resolve().parent.parent
TINY = REPO / "examples" / "tiny" / "tiny.atlas.json"


STACK = (
    'Traceback (most recent call last):\n  File "/srv/app/api.py", line 3, in get\nValueError: x'
)


@pytest.fixture
def atlas() -> dict[str, Any]:
    return json.loads(TINY.read_text(encoding="utf-8"))


def span(
    name: str = "op", attrs: dict[str, Any] | None = None, service: str = "todo-server", **kw: Any
) -> Event:
    return Event("span", kw.pop("time", 1000.0), name, {"service.name": service}, attrs or {}, **kw)


# -- config ---------------------------------------------------------------------------------


def test_live_file_sits_beside_the_atlas() -> None:
    assert config_path(Path("a/tiny.atlas.json")) == Path("a/tiny.live.json")
    assert snapshot_path(Path("a/tiny.atlas.json")) == Path("a/tiny.runtime.json")


def test_config_parses_sources_rules_and_redaction() -> None:
    cfg = parse(
        {
            "sources": [
                {"adapter": "otlp", "port": 0},
                {"id": "logs", "adapter": "tail", "paths": "*.log"},
            ],
            "rules": [
                {"match": {"logger.name": "app.*"}, "entity": "x"},
                {"match": {"name": "health*"}, "ignore": True},
            ],
            "redact": [r"\d{16}"],
            "capacity": {"todo/db": 1000},
        }
    )
    assert [s.id for s in cfg.sources] == ["otlp", "logs"]
    assert cfg.sources[1].options == {"paths": "*.log"}
    assert cfg.rules[1].ignore and cfg.rules[0].index == 1
    assert cfg.capacity == {"todo/db": 1000.0}


@pytest.mark.parametrize(
    "bad",
    [
        [],
        {"sources": [{"port": 1}]},
        {"sources": [{"adapter": "otlp"}, {"adapter": "otlp"}]},
        {"rules": [{"match": {}, "entity": "x"}]},
        {"rules": [{"match": {"a": "b"}}]},
        {"redact": ["("]},
    ],
)
def test_config_refuses_what_it_cannot_use(bad: Any) -> None:
    with pytest.raises(ConfigError):
        parse(bad)


def test_secrets_come_from_the_environment_only(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CA_TOKEN", "s3cret")
    assert secret("env:CA_TOKEN") == "s3cret"
    assert secret(None) is None
    with pytest.raises(ConfigError, match="never in the file"):
        secret("s3cret")
    with pytest.raises(ConfigError, match="not set"):
        secret("env:CA_NOT_SET_ANYWHERE")


# -- placing --------------------------------------------------------------------------------


def test_route_templates_and_modules_normalise() -> None:
    assert (
        normalise_template("/todos/{id}")
        == normalise_template("/todos/:id")
        == normalise_template("/todos/<int:id>")
    )
    assert module_of("src/pkg/mod.py") == "pkg.mod"
    assert module_of("app/__init__.py") == "app"


def test_the_ladder_places_by_the_strongest_clue(atlas: dict[str, Any]) -> None:
    from codeatlas.live.config import Rule

    r = Resolver(atlas, [Rule({"name": "special"}, "todo/server/audit", index=1)])
    by_rule = r.place(span("special", {"code.file.path": "/srv/app/api.py"}))
    assert (by_rule.entity, by_rule.method, by_rule.confidence) == (
        "todo/server/audit",
        "rule",
        1.0,
    )
    explicit = r.place(span("x", {"codeatlas.entity": "todo/server/mailer"}))
    assert (explicit.entity, explicit.method) == ("todo/server/mailer", "explicit")
    # A line range picks the symbol inside the module.
    code = r.place(
        span("x", {"code.file.path": "/srv/tinytodo/app/service.py", "code.line.number": 15})
    )
    assert code.entity == "todo/server/service/add" and code.method == "code"
    whole = r.place(span("x", {"code.filepath": "C:\\deploy\\app\\api.py"}))
    assert whole.entity == "todo/server/api"
    err = Event(
        "error",
        1.0,
        "ValueError",
        {},
        {},
        frames=[
            Frame("/usr/lib/python3/x.py", "run", None, 1, False),
            Frame("/srv/app/store.py", "save", None, 20, True),
        ],
    )
    framed = r.place(err)
    assert framed.method == "frame" and framed.entity == "todo/server/store/sqlite"
    logged = r.place(Event("log", 1.0, "app.mailer", {}, {}))
    assert (logged.entity, logged.method) == ("todo/server/mailer", "logger")


def test_service_names_place_coarsely_and_the_rest_is_listed(atlas: dict[str, Any]) -> None:
    r = Resolver(atlas)
    coarse = r.place(span("GET /nothing-known", service="server"))
    assert coarse.entity == "todo/server" and coarse.coarse and coarse.confidence < 0.5
    missing = r.place(span("mystery", service="billing"))
    assert missing.entity is None
    r.place(span("mystery", service="billing"))
    assert r.unplaced_list() == [{"kind": "span", "name": "billing · mystery", "count": 2}]


def test_runtime_hints_on_entities_place_routes_and_loggers(atlas: dict[str, Any]) -> None:
    api = next(e for e in atlas["entities"] if e["id"] == "todo/server/api")
    api["runtime"] = {
        "service": "todo-api",
        "routes": ["POST /todos/{id}"],
        "loggers": ["todo.http"],
        "spans": ["handle *"],
    }
    r = Resolver(atlas)
    assert (
        r.place(span("POST", {"http.route": "/todos/:id", "http.request.method": "POST"})).entity
        == "todo/server/api"
    )
    assert r.place(span("POST /todos/7")).method == "route"
    # A client span names the route it calls, not the one it serves.
    client = r.place(span("POST /todos/7", span_kind="client", service="nobody"))
    assert client.method != "route"
    assert r.place(Event("log", 1.0, "todo.http.access", {}, {})).entity == "todo/server/api"
    assert r.place(span("handle request", service="other")).method == "span"
    assert r.place(span("?", service="todo-api")).method == "service"


def test_child_atlases_are_placed_under_their_prefix(atlas: dict[str, Any]) -> None:
    mailer = json.loads((TINY.parent / "mailer.atlas.json").read_text(encoding="utf-8"))
    r = Resolver(atlas)
    r.add_child(mailer, "todo/mail")
    found = r.place(span("x", {"codeatlas.entity": f"todo/mail::{mailer['entities'][0]['id']}"}))
    assert found.entity and found.entity.startswith("todo/mail::")
    assert "todo/server/mailer" in child_atlases(TINY, atlas)


# -- summing --------------------------------------------------------------------------------


def test_rolling_windows_subtract_seconds_as_they_leave() -> None:
    roll = Rolling(2)
    now = 10_000.0
    roll.add(now - 100, [(0, 1.0)], now)
    roll.add(now - 10, [(0, 2.0), (1, 1.0)], now)
    assert [t[0] for t in roll.totals] == [2.0, 3.0, 3.0]
    roll.advance(now + 60)
    assert [t[0] for t in roll.totals] == [0.0, 3.0, 3.0]
    roll.advance(now + 1000)
    assert roll.empty() and [t[0] for t in roll.totals] == [0.0, 0.0, 0.0]


def test_percentiles_come_from_the_histogram() -> None:
    total = [0.0] * 18
    for ms in [3.0] * 90 + [300.0] * 10:
        for i, v in span_values(ms, False):
            total[i] += v
    count, errors, p50, p95, mean = span_summary(total)
    assert count == 100 and errors == 0
    assert p50 is not None and 2 <= p50 <= 5
    assert p95 is not None and 200 <= p95 <= 500
    assert mean == pytest.approx(32.7)
    assert quantile([0.0] * 15, 0.5) is None


def test_spans_become_links_and_arrivals(atlas: dict[str, Any]) -> None:
    ing = Ingestor(Resolver(atlas), LiveConfig())
    now = time.time()
    api = span(
        "api",
        {"code.file.path": "app/api.py"},
        trace_id="t1",
        span_id="a",
        time=now,
        duration_ms=10,
    )
    inner = span(
        "api.inner",
        {"code.file.path": "app/api.py"},
        trace_id="t1",
        span_id="a2",
        parent_id="a",
        time=now,
        duration_ms=2,
    )
    svc = span(
        "svc",
        {"code.file.path": "app/service.py", "code.line.number": 14},
        trace_id="t1",
        span_id="b",
        parent_id="a",
        time=now,
        duration_ms=5,
        error=True,
    )
    # The child arrives first, as it usually does.
    ing.ingest([svc, inner], now)
    assert not ing.agg.edges
    ing.ingest([api], now)
    snap = ing.snapshot(now)
    assert {(e["a"], e["b"]) for e in snap["edges"]} == {
        ("todo/server/api", "todo/server/service/add")
    }
    assert snap["entities"]["todo/server/api"]["w"][0][0] == 1  # the inner span adds nothing
    assert snap["entities"]["todo/server/service/add"]["w"][0][:2] == [1, 1]
    orphan = span(
        "svc",
        {"code.file.path": "app/mailer.py"},
        trace_id="t2",
        span_id="c",
        parent_id="gone",
        time=now,
    )
    ing.ingest([orphan], now)
    ing.flush(now + 5)
    assert ing.snapshot(now)["entities"]["todo/server/mailer"]["w"][0][0] == 1


def test_paths_through_other_peoples_packages_are_not_the_projects(atlas: dict[str, Any]) -> None:
    r = Resolver(atlas)
    assert r.by_path("/srv/app/api.py") == "todo/server/api"
    # The same tail inside a dependency is not this project's file, nor its folder.
    assert r.by_path("/usr/lib/python3/site-packages/app/api.py") is None
    assert r.by_path("/web/node_modules/app/api.py") is None
    assert r.by_path("go.example.io/lib/helper@v0.166.0/app/api.py") is None
    assert r.by_path("/go/pkg/mod/go.example.io/x@v1.2.0/app/other.py") is None


def test_flush_survives_a_held_chain_that_settles_itself(atlas: dict[str, Any]) -> None:
    # Children first, then their parent late, then its parent never: what a real collector
    # sends when services batch on their own clocks. Settling the first held span settles the
    # ones below it too, so the flush must not look them up again.
    ing = Ingestor(Resolver(atlas), LiveConfig())
    t0 = time.time()
    where = {"code.file.path": "app/api.py"}
    a = span("a", where, trace_id="t", span_id="A", parent_id="H", time=t0)
    b = span("b", where, trace_id="t", span_id="B", parent_id="A", time=t0)
    c = span("c", where, trace_id="t", span_id="C", parent_id="B", time=t0)
    ing.ingest([a, b, c], t0)
    h = span("h", where, trace_id="t", span_id="H", parent_id="G", time=t0 + 1.5)
    ing.ingest([h], t0 + 1.5)
    ing.flush(t0 + 2.5)  # A and B have waited long enough, H has not
    ing.flush(t0 + 10)
    assert not ing.held and not ing.pending and not ing.waiting


def test_a_failing_tick_does_not_stop_the_ticks(atlas: dict[str, Any], tmp_path: Path) -> None:
    path = tmp_path / "tiny.atlas.json"
    path.write_text(json.dumps(atlas), encoding="utf-8")
    hub = make_hub(path, live=True, use_profile=False, otlp_port=0)
    hub.tick = 0.01
    broken = {"n": 0}

    def flush(_now: float) -> None:
        broken["n"] += 1
        if broken["n"] == 1:
            raise KeyError("boom")

    hub.ingestor.flush = flush  # type: ignore[method-assign]
    sub = hub.subscribe()
    hub.start()
    try:
        message = sub.get(timeout=2)
    finally:
        hub.stop()
    assert message and message["type"] == "tick"
    assert broken["n"] >= 2


def test_errors_group_into_issues_and_logs_are_kept(atlas: dict[str, Any]) -> None:
    ing = Ingestor(Resolver(atlas), parse({"redact": ["secret-\\w+"]}))
    now = time.time()
    frames = [Frame("/srv/app/store.py", "save", None, 20, True)]
    for _ in range(3):
        ing.ingest(
            [Event("error", now, "KeyError", {}, {}, body="no secret-abc", frames=frames)], now
        )
    snap = ing.snapshot(now)
    assert len(snap["issues"]) == 1 and snap["issues"][0]["total"] == 3
    assert "secret-abc" not in snap["issues"][0]["message"]
    assert snap["entities"]["todo/server/store/sqlite"]["logs"][0][2] == 3


def test_levels_come_from_used_and_limit_gauges() -> None:
    assert level_of_gauges({"db.used": {"value": 30}, "db.limit": {"value": 40}}) == 0.75
    assert level_of_gauges({"utilization": {"value": 80}}) == 0.8
    assert level_of_gauges({"other": {"value": 1}}) is None


def test_capacity_in_the_live_file_fills_a_tank(atlas: dict[str, Any]) -> None:
    ing = Ingestor(Resolver(atlas), parse({"capacity": {"todo/db": 100}}))
    now = time.time()
    ing.ingest([Event("metric", now, "used", {}, {"codeatlas.entity": "todo/db"}, value=91)], now)
    assert ing.snapshot(now)["entities"]["todo/db"]["level"] == 0.91


def test_backend_sums_are_kept_per_series_and_added_up(atlas: dict[str, Any]) -> None:
    ing = Ingestor(Resolver(atlas), LiveConfig())
    now = time.time()
    events = [
        Event(
            "metric",
            now,
            "x",
            {},
            {
                "codeatlas.entity": "todo/server/api",
                "codeatlas.stat": "rate",
                "codeatlas.series": s,
            },
            value=v,
        )
        for s, v in (("a", 2.0), ("b", 3.0))
    ]
    events.append(
        Event(
            "metric",
            now,
            "codeatlas.edge",
            {},
            {"client": "server", "server": "mail", "stat": "rate"},
            value=4.0,
        )
    )
    ing.ingest(events, now)
    snap = ing.snapshot(now)
    assert snap["entities"]["todo/server/api"]["stat"] == {"rate": 5.0}
    assert {"a": "todo/server", "b": "todo/mail", "stat": {"rate": 4.0}} in snap["edges"]


# -- traces and flows -----------------------------------------------------------------------


def test_follow_and_conformance_match_steps_in_order() -> None:
    def trace(*entities: str) -> Trace:
        t = Trace("t")
        for i, e in enumerate(entities):
            t.spans.append(TraceSpan(str(i), None, e, e, 100 + i, 1.0, False, None))
        return t

    related = lambda a, b: a == b or (b or "").startswith(a + "/")  # noqa: E731
    hits, matched = follow(["a", "b", "c"], trace("a", "b/x", "c"), related)
    assert hits == 3 and matched[1] and matched[1]["entity"] == "b/x"
    score = conformance(
        ["a", "b", "c"], [trace("a", "b", "c"), trace("a", "c", "b"), trace("z")], related
    )
    assert score == {"reached": 2, "followed": 1, "partial": 1, "share": 0.5}


def test_the_hub_reports_flow_traces_drift_and_revisions(atlas: dict[str, Any]) -> None:
    hub = Hub(atlas, parse({"sources": [{"adapter": "demo", "seed": 2}]}))
    traffic = DemoTraffic(atlas, rate=30, seed=2)
    now = time.time()
    events = traffic.tick(now - 20, now)
    # A call the atlas draws no link for, from a service running other code than the atlas shows.
    events.append(
        span(
            "odd",
            {"codeatlas.entity": "todo/server/audit"},
            service="server",
            trace_id="z",
            span_id="p",
            time=now,
        )
    )
    events.append(
        span(
            "odd",
            {"codeatlas.entity": "todo/server/gen"},
            service="server",
            trace_id="z",
            span_id="q",
            parent_id="p",
            time=now,
        )
    )
    events[-1].resource["vcs.revision"] = "abcdef1"
    hub.emit(events)
    state = hub.state()
    drift = [e for e in state["edges"] if not e.get("drawn", True)]
    assert {(e["a"], e["b"]) for e in drift} == {("todo/server/audit", "todo/server/gen")}
    assert all(
        e["drawn"]
        for e in state["edges"]
        if (e["a"], e["b"]) != ("todo/server/audit", "todo/server/gen")
    )
    flow = hub.flow_traces("add-todo")
    assert flow["conformance"]["reached"] > 0 and flow["traces"]
    assert flow["traces"][0]["steps"][0]["entity"] == "todo/server/http"
    revision = next(r for r in state["revisions"] if r["service"] == "server")
    assert revision["atlas"] == "0000000" and revision["match"] is False
    assert answer(hub, "flow", "id=nope")[1]["error"]
    assert answer(hub, "past", "at=x")[0] == 400


def test_the_past_is_read_again_from_sources_that_can(atlas: dict[str, Any]) -> None:
    hub = Hub(atlas, parse({"sources": [{"adapter": "demo", "seed": 4, "rate": 20}]}))
    past = hub.past(time.time() - 3600, 60)
    assert past["from"] == "backfill" and past["entities"]
    assert (
        sum(hub.resolver.unplaced.values()) == 0 and sum(hub.resolver.placed.values()) == 0
    )  # backfill does not count twice


# -- OTLP -----------------------------------------------------------------------------------


def test_otlp_json_spans_logs_and_metrics_decode() -> None:
    trace_id = base64.b64encode(bytes.fromhex("0af7651916cd43dd8448eb211c80319c")).decode()
    body = {
        "resourceSpans": [
            {
                "resource": {
                    "attributes": [{"key": "service.name", "value": {"stringValue": "api"}}]
                },
                "scopeSpans": [
                    {
                        "scope": {"name": "app"},
                        "spans": [
                            {
                                "traceId": trace_id,
                                "spanId": "b7ad6b7169203331",
                                "name": "GET /todos",
                                "kind": 2,
                                "startTimeUnixNano": "1700000000000000000",
                                "endTimeUnixNano": "1700000000250000000",
                                "attributes": [
                                    {"key": "http.route", "value": {"stringValue": "/todos"}},
                                    {"key": "n", "value": {"intValue": "3"}},
                                ],
                                "status": {"code": 2, "message": "boom"},
                                "events": [
                                    {
                                        "name": "exception",
                                        "attributes": [
                                            {
                                                "key": "exception.type",
                                                "value": {"stringValue": "ValueError"},
                                            },
                                            {
                                                "key": "exception.stacktrace",
                                                "value": {"stringValue": STACK},
                                            },
                                        ],
                                    }
                                ],
                            }
                        ],
                    }
                ],
            }
        ]
    }
    events = otlp.decode(
        "traces", gzip.compress(json.dumps(body).encode()), "application/json", "gzip"
    )
    s, e = events
    assert s.trace_id == "0af7651916cd43dd8448eb211c80319c" and s.span_id == "b7ad6b7169203331"
    assert s.duration_ms == 250 and s.error and s.span_kind == "server" and s.attrs["n"] == 3
    assert e.kind == "error" and e.name == "ValueError" and e.frames[-1].file == "/srv/app/api.py"
    logs = otlp.decode(
        "logs",
        json.dumps(
            {
                "resourceLogs": [
                    {
                        "resource": {},
                        "scopeLogs": [
                            {
                                "scope": {"name": "app.mailer"},
                                "logRecords": [
                                    {
                                        "timeUnixNano": "1700000000000000000",
                                        "severityNumber": 13,
                                        "body": {"stringValue": "hi"},
                                    }
                                ],
                            }
                        ],
                    }
                ]
            }
        ).encode(),
        "application/json",
    )
    assert logs[0].level == "warn" and logs[0].name == "app.mailer" and logs[0].body == "hi"
    with pytest.raises(otlp.OtlpError):
        otlp.decode("traces", b"<xml/>", "text/xml")


@pytest.mark.parametrize(
    ("text", "file", "line"),
    [
        (
            'Traceback (most recent call last):\n  File "/app/a.py", line 3, in f\nKeyError: 1',
            "/app/a.py",
            3,
        ),
        (
            "Error: x\n    at handler (/srv/app/routes.js:12:5)\n    at node:internal/x:1:1",
            "/srv/app/routes.js",
            12,
        ),
        (
            "System.Exception: x\n   at App.Svc.Run() in C:\\src\\Svc.cs:line 40",
            "C:\\src\\Svc.cs",
            40,
        ),
        ("java.lang.IllegalStateException: x\n\tat com.acme.Svc.run(Svc.java:22)", "Svc.java", 22),
    ],
)
def test_stack_traces_in_four_languages(text: str, file: str, line: int) -> None:
    frames = otlp.parse_stacktrace(text)
    inner = [f for f in frames if f.in_app][-1]
    assert inner.file == file and inner.line == line


def test_demo_traffic_survives_a_round_trip_through_otlp(atlas: dict[str, Any]) -> None:
    traffic = DemoTraffic(atlas, rate=10, seed=1)
    events = traffic.tick(1000.0, 1010.0)
    encoded = otlp.encode(events)
    back = [
        e
        for signal, body in encoded.items()
        for e in otlp.decode(signal, json.dumps(body).encode(), "application/json")
    ]
    assert sum(e.kind == "span" for e in back) == sum(e.kind == "span" for e in events)
    r = Resolver(atlas)
    assert all(r.place(e).entity for e in back if e.kind == "span")


# -- adapters -------------------------------------------------------------------------------


def test_every_built_in_adapter_loads() -> None:
    for name in names():
        # ``demo`` is the simulator's old name.
        assert adapter_class(name).name == ("sim" if name == "demo" else name)
    with pytest.raises(AdapterError):
        adapter_class("nope")


def test_log_tail_reads_python_logs_and_tracebacks(tmp_path: Path) -> None:
    log = tmp_path / "api" / "logs" / "app.log"
    log.parent.mkdir(parents=True)
    log.write_text(
        "2026-12-12 10:00:00,123 - INFO - app.games - started\n"
        "2026-12-12 10:00:01,000 - ERROR - app.games - failed\n"
        "Traceback (most recent call last):\n"
        '  File "/srv/app/games.py", line 9, in play\n'
        "ValueError: bad move\n"
        '{"time": "2026-12-12T10:00:02Z", "level": "warning", "name": "app.store", "message": '
        '"slow"}\n',
        encoding="utf-8",
    )
    tail = LogTail(SourceConfig("logs", "tail", {"paths": "*/logs/*.log"}), base=tmp_path)
    events = tail.poll(0, 2e9)
    assert [e.kind for e in events] == ["log", "log", "error", "log"]
    assert events[0].service == "api" and events[0].name == "app.games"
    assert events[2].frames[-1].file == "/srv/app/games.py" and events[2].name == "ValueError"
    assert events[3].level == "warn" and events[3].name == "app.store"
    assert Parser().line("INFO:app.x:hello", 0).logger == "app.x"  # type: ignore[union-attr]


def test_log_tail_follows_new_lines(tmp_path: Path) -> None:
    log = tmp_path / "x.log"
    log.write_text("2026-12-12 10:00:00 INFO app.a: old\n", encoding="utf-8")
    tail = LogTail(
        SourceConfig("logs", "tail", {"paths": "x.log", "interval": 0.05}), base=tmp_path
    )
    got: list[Event] = []
    stop = threading.Event()
    thread = threading.Thread(target=tail.run, args=(got.extend, stop), daemon=True)
    thread.start()
    time.sleep(0.2)
    with log.open("a", encoding="utf-8") as handle:
        handle.write("2026-12-12 10:00:05 WARNING app.a: new\n")
    time.sleep(0.3)
    stop.set()
    thread.join(2)
    assert [e.body for e in got] == ["new"]


class FakeHttp:
    """Recorded answers by URL path, standing in for a backend."""

    def __init__(self, answers: dict[str, Any]) -> None:
        self.answers = answers
        self.calls: list[tuple[str, dict[str, Any], dict[str, str]]] = []

    def __call__(
        self,
        url: str,
        params: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
        **_: Any,
    ) -> Any:
        self.calls.append((url, params or {}, headers or {}))
        for key, value in self.answers.items():
            if url.split("?")[0].endswith(key):
                return value
        raise AssertionError(f"unexpected call {url}")


def test_tempo_finds_traces_and_reads_old_and_new_shapes(monkeypatch: pytest.MonkeyPatch) -> None:
    from codeatlas.live.adapters import tempo

    old = {
        "batches": [
            {
                "resource": {"attributes": []},
                "instrumentationLibrarySpans": [
                    {
                        "spans": [
                            {
                                "traceId": "AQI=",
                                "spanId": "AQ==",
                                "name": "a",
                                "startTimeUnixNano": "1",
                                "endTimeUnixNano": "2000001",
                            }
                        ]
                    }
                ],
            }
        ]
    }
    fake = FakeHttp({"/api/search": {"traces": [{"traceID": "0102"}]}, "/api/traces/0102": old})
    monkeypatch.setattr(tempo, "get", fake)
    monkeypatch.setenv("TEMPO_TOKEN", "tk")
    adapter = tempo.Tempo(
        SourceConfig(
            "t", "tempo", {"url": "http://tempo:3200/", "token": "env:TEMPO_TOKEN", "org": "acme"}
        )
    )
    events = adapter.poll(0, 10)
    assert (
        [e.name for e in events] == ["a"]
        and events[0].trace_id == "0102"
        and events[0].duration_ms == 2
    )
    assert adapter.poll(0, 10) == []  # each trace is read once
    url, params, headers = fake.calls[0]
    assert url == "http://tempo:3200/api/search" and params["q"] == "{}"
    assert headers == {"Authorization": "Bearer tk", "X-Scope-OrgID": "acme"}
    assert tempo.normalise_trace({"trace": {"resourceSpans": [{"scopeSpans": []}]}})[
        "resourceSpans"
    ]


def test_prometheus_reads_span_metrics_service_graph_and_queries(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from codeatlas.live.adapters import prometheus

    def fake(url: str, params: dict[str, Any] | None = None, **_: Any) -> Any:
        q = (params or {})["query"]
        if "service_graph" in q:
            rows = [{"metric": {"client": "a", "server": "b"}, "value": [1, "4"]}]
        elif "histogram_quantile" in q:
            rows = [
                {"metric": {"service_name": "api", "span_name": "GET /todos"}, "value": [1, "0.25"]}
            ]
        elif "STATUS_CODE_ERROR" in q:
            rows = [
                {"metric": {"service_name": "api", "span_name": "GET /todos"}, "value": [1, "NaN"]}
            ]
        elif "disk" in q:
            rows = [{"metric": {"job": "db"}, "value": [1, "123"]}]
        else:
            rows = [
                {
                    "metric": {
                        "service_name": "api",
                        "span_name": "GET /todos",
                        "span_kind": "SPAN_KIND_SERVER",
                    },
                    "value": [1, "2.5"],
                }
            ]
        return {"status": "success", "data": {"result": rows}}

    monkeypatch.setattr(prometheus, "get", fake)
    adapter = prometheus.Prometheus(
        SourceConfig(
            "p",
            "prometheus",
            {
                "url": "http://prom",
                "duration_metric": "traces_span_metrics_duration_seconds",
                "queries": [
                    {"query": "disk_used", "name": "used", "entity": "todo/db", "unit": "By"}
                ],
            },
        )
    )
    events = adapter.poll(0, 100)
    by = {e.attrs.get("codeatlas.stat") or e.name: e for e in events}
    assert (
        by["rate"].value == 2.5 and by["rate"].name == "GET /todos" and by["rate"].service == "api"
    )
    assert by["p95_ms"].value == 250  # seconds become milliseconds
    assert "errors" not in by  # NaN means no data
    assert by["codeatlas.edge"].attrs["client"] == "a"
    assert (
        by["used"].attrs == {"codeatlas.entity": "todo/db", "unit": "By"}
        and by["used"].service == "db"
    )


def test_loki_reads_lines_once_with_labels(monkeypatch: pytest.MonkeyPatch) -> None:
    from codeatlas.live.adapters import loki

    answer_ = {
        "data": {
            "resultType": "streams",
            "result": [
                {
                    "stream": {
                        "service_name": "bot",
                        "logger": "bot.games",
                        "detected_level": "error",
                    },
                    "values": [
                        [
                            "1700000000000000000",
                            "oops\nTraceback (most recent call last):\n  File "
                            '"/srv/bot/games.py", line 4, in play\nKeyError: 1',
                        ]
                    ],
                }
            ],
        }
    }
    monkeypatch.setattr(loki, "get", lambda *a, **k: answer_)
    adapter = loki.Loki(
        SourceConfig("l", "loki", {"url": "http://loki", "query": '{service_name="bot"}'})
    )
    events = adapter.poll(1699999990, 1700000010)
    assert [e.kind for e in events] == ["log", "error"]
    assert (
        events[0].level == "error" and events[0].name == "bot.games" and events[0].service == "bot"
    )
    assert events[1].frames[-1].file == "/srv/bot/games.py"
    assert adapter.poll(1699999990, 1700000010) == []
    with pytest.raises(AdapterError):
        loki.Loki(SourceConfig("l", "loki", {"url": "http://loki"}))


def test_sentry_counts_issue_growth_and_places_by_frames(monkeypatch: pytest.MonkeyPatch) -> None:
    from codeatlas.live.adapters import sentry

    issue = {
        "id": "42",
        "title": "KeyError: x",
        "count": "5",
        "lastSeen": "2026-12-12T10:00:00Z",
        "permalink": "https://sentry.io/i/42",
        "project": {"slug": "api"},
        "metadata": {"type": "KeyError", "value": "x"},
    }
    latest = {
        "entries": [
            {
                "type": "exception",
                "data": {
                    "values": [
                        {
                            "type": "KeyError",
                            "value": "x",
                            "stacktrace": {
                                "frames": [
                                    {
                                        "absPath": "/srv/app/store.py",
                                        "function": "save",
                                        "lineNo": 20,
                                        "inApp": True,
                                    }
                                ]
                            },
                        }
                    ]
                },
            }
        ],
        "tags": [],
    }
    fake = FakeHttp({"/issues/": [issue], "/events/latest/": latest})
    monkeypatch.setattr(sentry, "get", fake)
    monkeypatch.setenv("SENTRY_TOKEN", "x")
    adapter = sentry.Sentry(
        SourceConfig(
            "s", "sentry", {"token": "env:SENTRY_TOKEN", "org": "acme", "projects": ["api"]}
        )
    )
    seen = sentry.parse_iso(issue["lastSeen"])
    first = adapter.poll(seen - 10, seen + 10)
    assert (
        len(first) == 1
        and first[0].value == 1
        and first[0].attrs["issue.url"] == "https://sentry.io/i/42"
    )
    assert first[0].frames[0].file == "/srv/app/store.py"
    issue["count"] = "8"
    assert adapter.poll(seen, seen + 20)[0].value == 3
    assert adapter.poll(seen, seen + 20) == []
    with pytest.raises(AdapterError):
        sentry.Sentry(SourceConfig("s", "sentry", {"org": "acme"}))


def test_grafana_goes_through_the_data_source_proxy(monkeypatch: pytest.MonkeyPatch) -> None:
    from codeatlas.live.adapters import grafana, tempo

    monkeypatch.setattr(
        grafana,
        "get",
        lambda url, **k: [{"type": "tempo", "uid": "T1"}, {"type": "loki", "uid": "L1"}],
    )
    fake = FakeHttp({"/api/search": {"traces": []}})
    monkeypatch.setattr(tempo, "get", fake)
    monkeypatch.setenv("GRAFANA_TOKEN", "glsa")
    adapter = grafana.Grafana(
        SourceConfig(
            "g",
            "grafana",
            {"url": "https://grafana.example", "token": "env:GRAFANA_TOKEN", "tempo": {}},
        )
    )
    assert adapter.poll(0, 10) == []
    url, _, headers = fake.calls[0]
    assert url == "https://grafana.example/api/datasources/proxy/uid/T1/api/search"
    assert headers["Authorization"] == "Bearer glsa"
    with pytest.raises(AdapterError):
        grafana.Grafana(
            SourceConfig("g", "grafana", {"url": "https://g", "token": "env:GRAFANA_TOKEN"})
        )


# -- hints ----------------------------------------------------------------------------------


def test_hints_read_names_from_code() -> None:
    py = (
        'import logging\nlog = logging.getLogger(__name__)\n@router.post("/todos/{id}")\ndef '
        'add(): ...\nwith tracer.start_as_current_span("save todo"):\n    pass\n'
    )
    found = scan_text(py, ".py", "app/api.py")
    assert (
        ("logger", "app.api", 2) in found
        and ("route", "POST /todos/{id}", 3) in found
        and ("span", "save todo", 5) in found
    )
    cs = (
        '[Route("api/[controller]")]\npublic class GamesController {\n  [HttpGet("{id}")]\n  '
        "public void Get() {}\n  ILogger<GamesController> log;\n}"
    )
    kinds = {k for k, _, _ in scan_text(cs, ".cs", "Controllers/GamesController.cs")}
    assert kinds == {"route", "logger"}
    assert ("route", "GET /health", 1) in scan_text("app.get('/health', h)", ".ts", "server.ts")


def test_hints_land_on_entities_and_merge(tmp_path: Path, atlas: dict[str, Any]) -> None:
    root = tmp_path / "code"
    (root / "app").mkdir(parents=True)
    (root / "app" / "api.py").write_text(
        'import logging\nlog = logging.getLogger("todo.http")\n@app.get("/todos")\ndef '
        "list_todos(): ...\n",
        encoding="utf-8",
    )
    found = collect(atlas, {"tinytodo": root})
    assert found["todo/server/api"]["runtime"] == {
        "loggers": ["todo.http"],
        "routes": ["GET /todos"],
    }
    assert merge_into(atlas, found) == 1
    assert merge_into(atlas, found) == 0
    api = next(e for e in atlas["entities"] if e["id"] == "todo/server/api")
    assert api["runtime"]["routes"] == ["GET /todos"]


def test_atlas_with_hints_still_validates(atlas: dict[str, Any]) -> None:
    from codeatlas.model import Atlas

    atlas["entities"][1]["runtime"] = {
        "service": "todo-server",
        "routes": ["GET /todos"],
        "attributes": {"db.name": "todo*"},
    }
    Atlas.model_validate(atlas)


# -- snapshot and server --------------------------------------------------------------------


def test_snapshot_writes_overlay_metrics_and_the_live_state(atlas: dict[str, Any]) -> None:
    hub = Hub(atlas, parse({"sources": [{"adapter": "demo", "seed": 1, "rate": 10}]}))
    end = time.time()
    snap = take(hub, end - 300, end)
    assert (
        snap["kind"] == "runtime"
        and snap["entities"]["todo/server/http"]["metrics"]["live_rate"] > 0
    )
    assert snap["live"]["entities"] and "live_rate" in snap["metric_defs"]


@pytest.fixture
def live_server(tmp_path: Path):
    viewer = tmp_path / "dist"
    viewer.mkdir()
    (viewer / "index.html").write_text("<!doctype html>", encoding="utf-8")
    atlas = tmp_path / "tiny.atlas.json"
    atlas.write_text(TINY.read_text(encoding="utf-8"), encoding="utf-8")
    (tmp_path / "tiny.live.json").write_text(
        json.dumps({"sources": [{"adapter": "otlp", "port": 0}]}), encoding="utf-8"
    )
    server, app = make_server(
        ViewOptions(atlas=atlas, viewer_dir=viewer, open_browser=False, live=True)
    )
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_address[1]}"

    def call(
        path: str, method: str = "GET", body: bytes | None = None, ctype: str = "application/json"
    ):
        request = urllib.request.Request(base + path, method=method, data=body)
        if body is not None:
            request.add_header("Content-Type", ctype)
        try:
            with urllib.request.urlopen(request, timeout=5) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as error:
            return error.code, error.read()

    yield call, app, base
    app.hub.stop()
    server.shutdown()
    server.server_close()


def test_live_routes_need_the_token_and_take_otlp(live_server: Any, atlas: dict[str, Any]) -> None:
    call, app, base = live_server
    config = json.loads(call("/api/config")[1])
    assert config["live"]["stream"].endswith(app.token)
    assert call("/api/live/state")[0] == 403
    body = json.dumps(
        otlp.encode(DemoTraffic(atlas, seed=3).request(time.time()))["traces"]
    ).encode()
    assert call("/v1/traces", "POST", body, "text/plain")[0] == 415
    status, answer_ = call("/v1/traces", "POST", body)
    assert status == 200 and json.loads(answer_) == {"partialSuccess": {}}
    state = json.loads(call(f"/api/live/state?token={app.token}")[1])
    assert state["events"] > 0 and state["entities"]
    assert json.loads(call(f"/api/live/unplaced?token={app.token}")[1])["unplaced"] == []
    trace_id = state["traces"][0]["id"]
    assert json.loads(call(f"/api/live/trace?id={trace_id}&token={app.token}")[1])["spans"]
    # The stream opens with the whole state, then ticks.
    with urllib.request.urlopen(f"{base}/api/live/stream?token={app.token}", timeout=5) as stream:
        assert stream.headers["Content-Type"].startswith("text/event-stream")
        first = b""
        while b"event: state" not in first:
            first += stream.readline()
        assert b'"entities"' in stream.readline()


def test_live_is_off_unless_asked(tmp_path: Path) -> None:
    viewer = tmp_path / "dist"
    viewer.mkdir()
    (viewer / "index.html").write_text("<!doctype html>", encoding="utf-8")
    atlas = tmp_path / "tiny.atlas.json"
    atlas.write_text(TINY.read_text(encoding="utf-8"), encoding="utf-8")
    server, app = make_server(ViewOptions(atlas=atlas, viewer_dir=viewer, open_browser=False))
    try:
        assert app.hub is None and "live" not in app.config()
    finally:
        server.server_close()


def test_make_hub_defaults_to_an_otlp_receiver(tmp_path: Path) -> None:
    atlas = tmp_path / "tiny.atlas.json"
    atlas.write_text(TINY.read_text(encoding="utf-8"), encoding="utf-8")
    hub = make_hub(atlas, otlp_port=0)
    assert [(a.name, a.port) for a in hub.adapters] == [("otlp", 0)]  # type: ignore[attr-defined]
    assert make_hub(atlas, demo=True).adapters[0].name == "sim"
    with pytest.raises(ConfigError):
        make_hub(atlas, config=tmp_path / "missing.live.json")


def test_levels_name_otel_severities() -> None:
    assert [level_of(n) for n in (1, 9, 13, 17, 21)] == ["trace", "info", "warn", "error", "fatal"]
    assert level_of("WARNING") == "warn" and level_of(None) == "info"


def test_cli_demo_and_adapters_run(capsys: pytest.CaptureFixture[str]) -> None:
    from codeatlas.cli import main

    assert main(["live", "adapters"]) == 0
    assert "tempo" in capsys.readouterr().out


def test_aggregator_caps_issues() -> None:
    agg = Aggregator(issues=2)
    from codeatlas.live.resolve import UNPLACED

    for i in range(4):
        agg.error(None, Event("error", float(i), f"E{i}", {}, {}), [], 10.0)
    agg.note(UNPLACED)
    assert len(agg.issues) == 2


# -- single calls, for the comets --------------------------------------------------------------


def test_a_tick_carries_each_call_with_the_call_that_brought_it(atlas: dict[str, Any]) -> None:
    ing = Ingestor(Resolver(atlas), LiveConfig())
    now = time.time()
    api = span(
        "api",
        {"code.file.path": "app/api.py", "http.response.body.size": 900},
        trace_id="t1",
        span_id="a",
        time=now,
        duration_ms=10,
    )
    inner = span(
        "api.inner",
        {"code.file.path": "app/api.py"},
        trace_id="t1",
        span_id="a2",
        parent_id="a",
        time=now + 0.001,
        duration_ms=2,
    )
    svc = span(
        "svc",
        {
            "code.file.path": "app/service.py",
            "http.request.body.size": 100,
            "http.response_content_length": 4000,
        },
        trace_id="t1",
        span_id="b",
        parent_id="a2",
        time=now + 0.002,
        duration_ms=5,
        error=True,
    )
    # Children first, as exporters usually send them.
    ing.ingest([svc, inner], now)
    ing.ingest([api], now)
    delta = ing.agg.take_delta()
    calls = sorted(delta["calls"])
    assert delta["per_dot"] == 1
    # The request from outside, then the call it set off: its parent is the first call's id,
    # though the span between them stayed inside one box.
    assert [c[:4] for c in calls] == [
        [1, None, None, "todo/server/api"],
        [2, 1, "todo/server/api", "todo/server/service"],
    ]
    assert calls[0][5:] == [10, 0, 900]
    assert calls[1][5:] == [5, 1, 4100]
    assert "calls" not in ing.agg.take_delta()


def test_a_busy_tick_keeps_whole_requests_and_says_how_many_it_left_out() -> None:
    from codeatlas.live.aggregate import CALLS_PER_TICK

    agg = Aggregator()
    for i in range(CALLS_PER_TICK * 5):
        trace = f"t{i // 2}"  # two calls a request
        agg.call(i, None if i % 2 == 0 else i - 1, "a", "b", span(trace_id=trace, time=1000.0 + i))
    delta = agg.take_delta()
    assert delta["per_dot"] > 1
    assert 0 < len(delta["calls"]) <= CALLS_PER_TICK
    kept = {c[0] for c in delta["calls"]}
    # Never half a request: a call that is kept has its parent kept too.
    assert all(c[1] is None or c[1] in kept for c in delta["calls"])
    # Once traffic drops, every request is sent again.
    for _ in range(8):
        agg.call(1, None, "a", "b", span(trace_id="quiet"))
        agg.take_delta()
    assert agg.per_dot == 1


def test_payload_size_is_read_only_where_a_span_states_it() -> None:
    from codeatlas.live.events import payload_bytes

    assert payload_bytes(span()) is None
    assert payload_bytes(span(attrs={"messaging.message.body.size": 512})) == 512
    assert payload_bytes(span(attrs={"http.response.body.size": True})) is None
