"""What a run on a many-service system (the OpenTelemetry Demo) found, and its fixes."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems.protobuf.detect import _is_template
from codeatlas.explore.edges import compare, parse
from codeatlas.explore.fragments import merge_fragments
from codeatlas.explore.gates import PLUMBING_STATE, STATE_HINT, STATE_SKIP_PATHS
from codeatlas.explore.survey import Guidance, Unit, _rank_guidance
from codeatlas.explore.surveytext import _fold_alike
from codeatlas.live.events import Event
from codeatlas.live.hints import collect, grpc_servers, next_routes, proto_services, scan_text
from codeatlas.live.resolve import Resolver
from codeatlas.live.sim import apply_capacity, profile_from_atlas
from codeatlas.ownership import Owners
from codeatlas.paths import covers, is_glob
from codeatlas.team import componentowners


def shop() -> dict[str, Any]:
    def e(ident: str, kind: str, name: str, parent: str | None = None, **kw: Any) -> dict:
        return {"id": ident, "kind": kind, "name": name, "parent": parent, **kw}

    src = lambda path: [{"source": "shop", "path": path}]  # noqa: E731
    return {
        "sources": [{"id": "shop"}],
        "entities": [
            e("shop", "repository", "Shop"),
            e("shop/cart", "package", "cart", "shop", source=src("src/cart"),
              runtime={"service": "cart"}),
            e("shop/checkout", "package", "checkout", "shop", source=src("src/checkout"),
              runtime={"service": "checkout"}, tech=["go"]),
            e("shop/accounting", "package", "accounting", "shop", source=src("src/accounting"),
              runtime={"service": "accounting"}),
            e("shop/valkey", "datastore", "Cart store", "shop", tech=["valkey"]),
            e("shop/postgres", "datastore", "Postgres", "shop", tech=["postgresql"]),
            e("shop/audit-db", "datastore", "Audit Postgres", "shop", tech=["postgresql"]),
            e("shop/postgres/order", "table", "order", "shop/postgres"),
            e("shop/kafka", "datastore", "Kafka", "shop", tech=["kafka"]),
            e("shop/kafka/orders", "table", "orders topic", "shop/kafka"),
            e("shop/flagd", "external_service", "flagd", "shop", tech=["flagd"]),
            e("shop/llm", "external_service", "LLM", "shop"),
            e("shop/make", "module", "Makefile", "shop", tech=["make"], source=src("Makefile")),
            e("shop/loadgen", "package", "load-generator", "shop", tech=["locust"],
              source=src("src/load-generator")),
        ],
        "relationships": [
            {"id": "a", "kind": "writes", "from": "shop/accounting", "to": "shop/postgres/order"},
            {"id": "b", "kind": "writes", "from": "shop/cart", "to": "shop/valkey"},
            {"id": "c", "kind": "calls", "from": "shop/checkout", "to": "shop/cart"},
            {"id": "d", "kind": "publishes", "from": "shop/checkout", "to": "shop/kafka/orders"},
        ],
        "groups": [
            {"id": "container/flagd", "kind": "container", "name": "flagd",
             "members": ["shop/flagd"]},
            {"id": "stack/minimal", "kind": "stack", "name": "Minimal", "members": ["shop/cart"]},
        ],
        "flows": [
            {"id": "order", "name": "Order", "trigger": "A shopper pays.",
             "steps": [{"at": "shop/checkout"}, {"at": "shop/flagd"}, {"at": "shop/llm"}]},
            {"id": "start", "name": "Start", "trigger": "An operator runs make start.",
             "steps": [{"at": "shop/make"}, {"at": "shop/cart"}]},
            {"id": "load", "name": "Load", "trigger": "The load generator never stops.",
             "steps": [{"at": "shop/loadgen"}, {"at": "shop/checkout"}]},
        ],
        "stories": [{"id": "s", "name": "S", "actor": "operator", "beats": [
            {"kind": "flow", "flow": "start"}, {"kind": "flow", "flow": "order"}]}],
    }  # fmt: skip


def client(service: str, name: str, attrs: dict[str, Any], kind: str = "client") -> Event:
    return Event("span", 1.0, name, {"service.name": service}, attrs, span_kind=kind)


# -- 1: runtime hints ----------------------------------------------------------------------


def test_an_attribute_key_is_not_a_service_name() -> None:
    go = 'case "service.name", "service.instance.id", "service.namespace":\n'
    assert not [f for f in scan_text(go, ".go", "opamp.go") if f[0] == "service"]
    assert ("service", "cart", 1) in scan_text('attrs = {"service.name": "cart"}', ".py", "a.py")


def test_quietening_a_library_logger_is_not_a_logger_hint() -> None:
    py = 'logging.getLogger("vcr").setLevel(logging.ERROR)\nlog = logging.getLogger("agent")\n'
    assert {f[1] for f in scan_text(py, ".py", "a.py") if f[0] == "logger"} == {"agent"}


def test_hints_read_more_languages() -> None:
    java = (
        "package oteldemo;\nclass AdService {\n  Logger l = getLogger(AdService.class);\n"
        '  void f() { tracer.spanBuilder("getRandomAds").startSpan(); }\n}'
    )
    found = scan_text(java, ".java", "src/ad/AdService.java")
    assert ("logger", "oteldemo.AdService", 3) in found and ("span", "getRandomAds", 4) in found
    rust = '#[post("/get-quote")]\nasync fn quote() {}\n.route("/ship", web::post().to(ship))\n'
    routes = [f[1] for f in scan_text(rust, ".rs", "main.rs") if f[0] == "route"]
    assert routes == ["POST /get-quote", "POST /ship"]
    php = "$app->post('/getquote', function () {});\n"
    assert ("route", "POST /getquote", 1) in scan_text(php, ".php", "routes.php")
    ruby = "post '/send_order_confirmation' do\nend\ntracer.in_span('send_email') do |s| end\n"
    found = scan_text(ruby, ".rb", "email_server.rb")
    assert ("route", "POST /send_order_confirmation", 1) in found
    assert ("span", "send_email", 3) in found
    go = 'mux.HandleFunc("POST /orders/{id}", h)\nctx, span := tracer.Start(ctx, "prepare")\n'
    found = scan_text(go, ".go", "main.go")
    assert ("route", "POST /orders/{id}", 1) in found and ("span", "prepare", 2) in found


def test_next_file_routes() -> None:
    text = "switch (method) { case 'GET': break; case 'POST': break; }"
    assert next_routes("src/frontend/pages/api/cart.ts", text) == [
        "GET /api/cart",
        "POST /api/cart",
    ]
    assert next_routes("pages/api/products/[productId]/index.ts", "") == [
        "/api/products/{productId}"
    ]
    assert next_routes("app/(shop)/api/cart/route.ts", "export async function GET() {}") == [
        "GET /api/cart"
    ]
    assert next_routes("src/pages/index.tsx", "") == []


def test_grpc_server_spans_from_the_proto() -> None:
    declared = proto_services({
        "pb/demo.proto": "package oteldemo;\nservice CartService {\n rpc Add(A) returns (B);\n}",
        "health.proto": "package grpc.health.v1;\nservice Health {}\n",
    })  # fmt: skip
    assert declared == {"CartService": "oteldemo.CartService"}
    go = "func main() {\n\tpb.RegisterCartServiceServer(srv, svc)\n}"
    assert grpc_servers(go, declared) == [("oteldemo.CartService/*", 2)]
    assert (
        grpc_servers("func RegisterCartServiceServer(s grpc.ServiceRegistrar) {}", declared) == []
    )
    assert grpc_servers("class Cart : CartService.CartServiceBase {}", declared)
    assert grpc_servers("x = CartServiceClient(conn)", declared) == []


def test_hints_skip_tests_and_stubs_and_names_two_things_claim(tmp_path: Path) -> None:
    root = tmp_path
    for path, text in {
        "pb/demo.proto": "package oteldemo;\nservice CartService {}\n",
        "src/cart/main.go": "pb.RegisterCartServiceServer(srv, svc)\n",
        "src/cart/main_test.go": "pb.RegisterCartServiceServer(srv, fake)\n",
        "src/cart/gen/demo_grpc.pb.go": "x := RegisterCartServiceServer\n",
        "src/cart/health.go": 'r.GET("/health", h)\nr.GET("/cart", h)\n',
    }.items():
        (root / path).parent.mkdir(parents=True, exist_ok=True)
        (root / path).write_text(text, encoding="utf-8")
    found = collect(shop(), {"shop": root})
    assert found["shop/cart"]["runtime"] == {
        "routes": ["GET /cart"],
        "spans": ["oteldemo.CartService/*"],
    }
    assert all("_test" not in line for line in found["shop/cart"]["evidence"])


# -- 2: client spans land on the store they name -------------------------------------------


def test_client_spans_land_on_the_store_they_name() -> None:
    r = Resolver(shop())
    hit = r.place(client("cart", "HGET", {"db.system": "redis"}))
    assert (hit.entity, hit.method) == ("shop/valkey", "store")
    # Two Postgres stores: the one the calling service is linked to, and the table it names.
    hit = r.place(client("accounting", "INSERT", {"db.system.name": "postgresql"}))
    assert hit.entity == "shop/postgres"
    hit = r.place(
        client("accounting", "INSERT", {"db.system": "postgresql", "db.collection.name": "order"})
    )
    assert hit.entity == "shop/postgres/order"
    # Nothing tells them apart for a service linked to neither: fall back to the service.
    assert r.place(client("cart", "SELECT", {"db.system": "postgresql"})).method == "service"
    topic = {"messaging.system": "kafka", "messaging.destination.name": "orders"}
    assert r.place(client("checkout", "orders publish", topic, "producer")).entity == (
        "shop/kafka/orders"
    )
    # The consumer's span is the consumer's own work.
    assert r.place(client("accounting", "orders process", topic, "consumer")).entity == (
        "shop/accounting"
    )


# -- 3, 4: citations and bracketed paths ---------------------------------------------------


def test_a_quote_citation_owns_nothing() -> None:
    entities = [
        {"id": "code", "kind": "module", "source": [{"source": "s", "path": "compose.yaml"}]},
        {"id": "db", "kind": "datastore",
         "source": [{"source": "s", "path": "compose.yaml", "find": "image: postgres"}]},
    ]  # fmt: skip
    owners = Owners(entities, "s")
    assert owners.of("compose.yaml") == "code" and owners.cited_by("compose.yaml") == ["db"]


def test_a_bracketed_folder_is_a_name_not_a_glob() -> None:
    path = "pages/api/products/[productId]/index.ts"
    assert not is_glob(path) and not is_glob("app/[[...slug]]/page.tsx")
    assert not is_glob("routes/[id].svelte") and is_glob("src/[a-z]*.py") and is_glob("x[0-9].py")
    assert covers(path, path) and covers("pages/api/products/[productId]", path)
    assert covers("pages/**/[productId]/*.ts", path)
    assert not covers("pages/api/products/[productId]/index.ts", "pages/api/products/p/index.ts")


# -- 5: clashes name the fragment that wrote the value -------------------------------------


def test_a_clash_names_the_fragment_that_set_the_field() -> None:
    _, clashes = merge_fragments([
        ("10-entities.json", {"entities": [{"id": "a", "kind": "module", "name": "A"}]}),
        ("90-hints.json", {"entities": [{"id": "a", "runtime": {"service": "x"}}]}),
        ("91-services.json", {"entities": [{"id": "a", "runtime": {"service": "y"}}]}),
    ])  # fmt: skip
    assert [(c.first, c.second) for c in clashes] == [("90-hints.json", "91-services.json")]


# -- 6: lifecycle hints --------------------------------------------------------------------


def test_plumbing_states_are_not_lifecycle_hints() -> None:
    for text in ("enum ServingStatus {", "class HttpStatus", "type ConnectionState ="):
        m = STATE_HINT.search(text)
        assert m and PLUMBING_STATE.search(m.group(0)), text
    m = STATE_HINT.search("enum OrderStatus { PAID }")
    assert m and not PLUMBING_STATE.search(m.group(0))
    assert STATE_SKIP_PATHS.search("src/currency/proto/grpc/health/v1/health.proto")


# -- 7: the first simulated profile --------------------------------------------------------


def test_sim_reads_what_runs_from_the_atlas() -> None:
    profile = profile_from_atlas(shop(), hot_spots=False)
    assert profile.flows["start"]["share"] == 0 and "build" in profile.flows["start"]["why"]
    assert profile.flows["load"]["share"] == 0 and "load itself" in profile.flows["load"]["why"]
    assert profile.flows["order"]["share"] == 3
    assert profile.stations["shop/flagd"]["ms"] == 3 and profile.stations["shop/llm"]["ms"] == 150
    assert profile.stores["shop/valkey"]["limit"] == 256e6
    assert profile.stores["shop/postgres"]["why"].startswith("a guess")
    assert apply_capacity(profile, {"shop/postgres": 80e6, "nope": 1})
    assert profile.stores["shop/postgres"]["limit"] == 80e6
    # A limit a person set is not a guess any more, so it stays.
    assert not apply_capacity(profile, {"shop/postgres": 1e6})


# -- 8: reviewers per component ------------------------------------------------------------


def test_component_owners_become_one_team_per_part() -> None:
    text = (
        "# used by assign-reviewers\ncomponents:\n  src/ad:\n    - jack\n    - '@trask'\n"
        "  src/cart/: [ann, bob]\nignored:\n  x:\n    - y\n"
    )
    parts = componentowners.parse(text)
    assert [(p.path, p.handles) for p in parts] == [
        ("src/ad", ("@jack", "@trask")),
        ("src/cart/", ("@ann", "@bob")),
    ]
    proposal = componentowners.proposal(".github/component_owners.yml", parts)
    assert 'id = "ad-reviewers"' in proposal and 'path = "src/ad/"' in proposal
    assert 'handles = ["@ann", "@bob"]' in proposal


# -- 9: the survey -------------------------------------------------------------------------


def test_read_first_ranks_by_code_and_folds_look_alikes() -> None:
    found = [Guidance(f"src/{n}/README.md", "overview", "a well-known name", 90) for n in "abcdef"]
    found.append(Guidance("README.md", "overview", "a well-known name", 100))
    ranked = _rank_guidance(found, {"src/e/main.go": 900, "src/b/x.py": 50, "src/a/y.py": 5})
    assert [g.path for g in ranked[:4]] == [
        "README.md", "src/e/README.md", "src/b/README.md", "src/a/README.md",
    ]  # fmt: skip
    rows = _fold_alike([{"path": g.path, "role": g.role, "reason": g.reason, "score": g.score}
                        for g in ranked])  # fmt: skip
    assert len(rows) == 5 and rows[-1]["path"].startswith("3 more README.md")


def test_a_stub_folder_with_a_shell_variable_is_no_unit() -> None:
    assert _is_template(Unit("generated-code", "$1", "src/$1", "gen.sh", ["protoc"], {}))
    assert not _is_template(Unit("generated-code", "pb", "src/pb", "gen.sh", ["protoc"], {}))


# -- 10: the repository's own map ----------------------------------------------------------


def test_edges_compares_the_atlas_with_the_repositorys_map() -> None:
    pairs, problems = parse(
        "# from tests\ncheckout -> cart\ncheckout -> accounting  # async\n"
        "cart -> nothing\nbad line\n"
    )
    assert len(pairs) == 3 and len(problems) == 1
    report = compare(shop(), pairs)
    assert report.unknown == ["nothing"]
    assert [(a, b) for a, b, _ in report.missing] == [
        ("checkout", "accounting"),
        ("cart", "nothing"),
    ]
    assert not report.ok and "1 of 3 pairs" in report.text()
    ok = compare(shop(), parse("checkout -> cart -> valkey")[0])
    assert ok.ok and ok.pairs == 2
