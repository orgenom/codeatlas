"""Phase 3: links. In-process imports come from `codeatlas refs` (refs.json); runtime links are cited by quote."""
import json
from pathlib import Path

from lib import C, done, write

rels = []


def R(id, kind, frm, to, ev, label=None, notes=None, **kw):
    r = {"id": "shop/" + id, "kind": kind, "from": frm, "to": to}
    if label:
        r["label"] = label
    if ev:
        r["evidence"] = [ev] if isinstance(ev, dict) else ev
    if notes:
        r["notes"] = [{"aspect": a, "text": t, **({"evidence": [e]} if e else {})} for a, t, e in notes]
    r.update(kw)
    rels.append(r)


SV, FE, AI, TE, BU = "shop/services", "shop/edge/frontend", "shop/ai", "shop/telemetry", "shop/build"
ENVOY = "src/frontend-proxy/envoy.tmpl.yaml"
CO_MAIN = "src/checkout/main.go"

# ---- kept from `codeatlas refs`: imports inside one process
KEEP = {
    "shop/edge/frontend/pages-uses-shop/edge/frontend/ui": "pages-use-ui",
    "shop/edge/frontend/ui-uses-shop/edge/frontend/client-gateway": "ui-uses-client-gateway",
    "shop/edge/frontend/api-uses-shop/edge/frontend/rpc-gateways": "api-uses-rpc-gateways",
    "shop/edge/frontend/api-uses-shop/edge/frontend/telemetry": "api-uses-telemetry",
    "shop/edge/frontend/pages-uses-shop/edge/frontend/telemetry": "pages-use-telemetry",
    "shop/edge/frontend/rpc-gateways-uses-shop/edge/frontend/protos": "rpc-gateways-use-protos",
    "shop/services/cart/program-uses-shop/services/cart/service": "cart-program-uses-service",
    "shop/services/cart/program-uses-shop/services/cart/pressure": "cart-program-uses-pressure",
    "shop/services/product-catalog/main-uses-shop/services/product-catalog/generated": "catalog-uses-generated",
    "shop/services/checkout/main-uses-shop/services/checkout/flags": "checkout-uses-flags",
    "shop/services/checkout/main-uses-shop/services/checkout/genproto": "checkout-uses-genproto",
    "shop/services/checkout/main-uses-shop/services/checkout/kafka": "checkout-uses-kafka",
    "shop/services/checkout/main-uses-shop/services/checkout/money": "checkout-uses-money",
    "shop/ai/agent-uses-shop/ai/tools": "agent-uses-tools",
    "shop/ai/mcp-uses-shop/ai/tools": "mcp-uses-tools",
}
refs = json.loads((Path(__file__).parent / "refs.json").read_text())["relationships"]
for r in refs:
    if r["id"] in KEEP:
        rels.append({"id": "shop/" + KEEP[r["id"]], "kind": "depends_on", "from": r["from"], "to": r["to"],
                     "evidence": [{k: v for k, v in e.items() if k != "note"} for e in r["evidence"][:2]]})

# ---- people
R("shopper-opens-shop", "calls", "shop/people/shopper", "shop/edge/front-door", C(ENVOY, 'port_value: ${ENVOY_PORT}'), "browser")
R("mobile-shopper-uses-app", "calls", "shop/people/mobile-shopper", "shop/edge/mobile", None, "taps")
R("operator-opens-flag-ui", "calls", "shop/people/operator", "shop/flags/flagd-ui/web", C(ENVOY, 'match: { prefix: "/feature" }'), "browser")
R("operator-runs-make", "calls", "shop/people/operator", BU + "/make", C("Makefile", "start:", nth=1), "make start")
R("operator-reads-dashboards", "calls", "shop/people/operator", TE + "/grafana", C(ENVOY, 'match: { prefix: "/grafana/" }'), "browser")
R("contributor-opens-pr", "calls", "shop/people/contributor", BU + "/ci", C(".github/workflows/checks.yml", "pull_request:"), "pull request")
R("contributor-edits-proto", "calls", "shop/people/contributor", "shop/proto", None, "edits")

# ---- storefront
R("front-door-to-proxy", "calls", "shop/edge/front-door", "shop/edge/proxy", C(ENVOY, "stat_prefix: ingress_http"), "HTTP")
R("proxy-routes-frontend", "calls", "shop/edge/proxy", FE, C(ENVOY, "route: { cluster: frontend }"), "/")
R("proxy-routes-images", "calls", "shop/edge/proxy", "shop/edge/image-provider", C(ENVOY, 'match: { prefix: "/images/" }'), "/images")
R("proxy-routes-flagd", "calls", "shop/edge/proxy", "shop/flags/flagd", C(ENVOY, 'match: { prefix: "/flagservice/" }'), "/flagservice")
R("proxy-routes-flag-ui", "calls", "shop/edge/proxy", "shop/flags/flagd-ui/web", C(ENVOY, "cluster: flagd-ui"), "/feature")
R("proxy-routes-loadgen", "calls", "shop/edge/proxy", "shop/edge/load-generator", C(ENVOY, 'route: { cluster: loadgen, prefix_rewrite: "/" }'), "/loadgen",
  notes=[("why", "Not a real cycle: the proxy only serves Locust's web page at /loadgen, while Locust sends its shop traffic in through the proxy.",
          C("src/load-generator/README.md", "You can access the web interface to Locust at `http://localhost:8080/loadgen/`."))])
R("proxy-routes-otlp", "calls", "shop/edge/proxy", TE + "/collector/otlp", C(ENVOY, 'match: { prefix: "/otlp-http/" }'), "/otlp-http",
  notes=[("why", "The browser cannot reach the collector directly, so the proxy forwards its OTLP to it.", C(".env", "PUBLIC_OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://localhost:8080/otlp-http/v1/traces"))])
R("proxy-routes-grafana", "calls", "shop/edge/proxy", TE + "/grafana", C(ENVOY, "cluster: grafana", nth=1), "/grafana")
R("proxy-routes-jaeger", "calls", "shop/edge/proxy", TE + "/jaeger", C(ENVOY, "route: { cluster: jaeger }"), "/jaeger")
R("proxy-routes-opamp", "calls", "shop/edge/proxy", TE + "/opamp", C(ENVOY, 'route: { cluster: opamp, prefix_rewrite: "/" }'), "/opamp")
R("proxy-routes-docs", "calls", "shop/edge/proxy", TE + "/docs", C(ENVOY, 'match: { prefix: "/telemetry/" }'), "/telemetry")
R("proxy-routes-chatbot", "calls", "shop/edge/proxy", AI + "/chatbot", C(ENVOY, "cluster: chatbot", nth=1), "/chatbot")
R("proxy-traces", "calls", "shop/edge/proxy", TE + "/collector/otlp", C(ENVOY, "cluster: opentelemetry_collector_http", nth=1), "OTLP")

R("client-gateway-calls-api", "calls", FE + "/client-gateway", FE + "/api",
  C("src/frontend/gateways/Api.gateway.ts", "const basePath = '/api';"), "fetch /api")
R("pages-read-flags", "calls", FE + "/pages", "shop/flags/flagd", C("src/frontend/pages/_app.tsx", "pathPrefix: 'flagservice',"), "flagd-web")
R("browser-exports-otlp", "calls", FE + "/telemetry", TE + "/collector/otlp",
  C(".env", "PUBLIC_OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://localhost:8080/otlp-http/v1/traces"), "OTLP/HTTP")
R("frontend-loads-images", "calls", FE + "/telemetry", "shop/edge/image-provider",
  C("src/frontend/utils/imageLoader.js", "export default function imageLoader({ src, width, quality }) {"), "/images")
GW = "src/frontend/gateways/rpc/"
R("gateway-calls-ad", "calls", FE + "/rpc-gateways", SV + "/ad", C(GW + "Ad.gateway.ts", "client.getAds("), "gRPC")
R("gateway-calls-cart", "calls", FE + "/rpc-gateways", SV + "/cart/service", C(GW + "Cart.gateway.ts", "client.addItem("), "gRPC")
R("gateway-calls-checkout", "calls", FE + "/rpc-gateways", SV + "/checkout/main", C(GW + "Checkout.gateway.ts", "client.placeOrder("), "gRPC")
R("gateway-calls-currency", "calls", FE + "/rpc-gateways", SV + "/currency", C(GW + "Currency.gateway.ts", "client.convert("), "gRPC")
R("gateway-calls-catalog", "calls", FE + "/rpc-gateways", SV + "/product-catalog/main", C(GW + "ProductCatalog.gateway.ts", "client.listProducts("), "gRPC")
R("gateway-calls-recommendation", "calls", FE + "/rpc-gateways", SV + "/recommendation", C(GW + "Recommendations.gateway.ts", "client.listRecommendations("), "gRPC")
R("gateway-calls-shipping", "calls", FE + "/rpc-gateways", SV + "/shipping",
  C("src/frontend/gateways/http/Shipping.gateway.ts", "const response = await fetch(`${SHIPPING_ADDR}/get-quote`, {"), "HTTP")
R("e2e-verifies-pages", "verifies", FE + "/e2e", FE + "/pages", C("src/frontend/cypress/e2e/Checkout.cy.ts", "describe("))
R("mobile-calls-api", "calls", "shop/edge/mobile", "shop/edge/front-door",
  C("src/react-native-app/gateways/Api.gateway.ts", 'const basePath = "/api";'), "HTTP /api")
LG = "src/load-generator/locustfile.py"
R("loadgen-calls-shop", "calls", "shop/edge/load-generator", "shop/edge/front-door", C(LG, 'self.client.post("/api/checkout", json=checkout_person)', nth=1), "HTTP")
R("loadgen-calls-agent", "calls", "shop/edge/load-generator", AI + "/agent", C(LG, 'f"http://{agent_endpoint}:{agent_port}/prompt",'), "HTTP /prompt")
R("loadgen-reads-flags", "calls", "shop/edge/load-generator", "shop/flags/flagd", C(LG, 'flood_count = get_flagd_value("loadGeneratorFloodHomepage")'), "OFREP")

# ---- checkout
CM = SV + "/checkout/main"
R("checkout-calls-cart", "calls", CM, SV + "/cart/service", C(CO_MAIN, "svc.cartSvcClient = pb.NewCartServiceClient(c)"), "gRPC")
R("checkout-calls-catalog", "calls", CM, SV + "/product-catalog/main", C(CO_MAIN, "svc.productCatalogSvcClient = pb.NewProductCatalogServiceClient(c)"), "gRPC")
R("checkout-calls-currency", "calls", CM, SV + "/currency", C(CO_MAIN, "svc.currencySvcClient = pb.NewCurrencyServiceClient(c)"), "gRPC")
R("checkout-calls-shipping", "calls", CM, SV + "/shipping",
  [C(CO_MAIN, 'cs.shippingSvcAddr+"/get-quote"', note="quote"), C(CO_MAIN, 'cs.shippingSvcAddr+"/ship-order"', note="ship")], "HTTP")
R("checkout-calls-payment", "calls", CM, SV + "/payment/charge", C(CO_MAIN, "svc.paymentSvcClient = pb.NewPaymentServiceClient(c)"), "gRPC")
R("checkout-calls-email", "calls", CM, SV + "/email", C(CO_MAIN, 'cs.emailSvcAddr+"/send_order_confirmation"'), "HTTP")
R("checkout-publishes-order", "writes", SV + "/checkout/kafka", "shop/data/kafka/orders", C(CO_MAIN, "case cs.KafkaProducerClient.Input() <- &msg:"), "produce",
  notes=[("risk", "The send waits for the broker's acknowledgement inside the request, so a slow broker slows PlaceOrder.",
          C(CO_MAIN, "case successMsg := <-cs.KafkaProducerClient.Successes():"))])
R("checkout-reads-flags", "calls", CM, "shop/flags/flagd", C(CO_MAIN, "err = openfeature.SetProvider(provider)"), "flagd")
R("checkout-tests-verify-main", "verifies", SV + "/checkout/tests", CM, C("src/checkout/main_test.go", "func Test", nth=1))
R("checkout-tests-verify-money", "verifies", SV + "/checkout/tests", SV + "/checkout/money", C("src/checkout/money/money_test.go", "func Test", nth=1))
R("checkout-tests-verify-kafka", "verifies", SV + "/checkout/tests", SV + "/checkout/kafka", C("src/checkout/kafka/producer_test.go", "func Test", nth=1))

# ---- cart
R("cart-service-uses-store", "depends_on", SV + "/cart/service", SV + "/cart/store",
  C("src/cart/src/services/CartService.cs", "public CartService(ICartStore cartStore, ICartStore badCartStore, IFeatureClient featureFlagService)"))
R("cart-pressure-uses-store", "depends_on", SV + "/cart/pressure", SV + "/cart/store",
  C("src/cart/src/services/ValkeyMemoryPressureService.cs", "internal sealed class ValkeyMemoryPressureService(ValkeyCartStore cartStore, ILogger<ValkeyCartStore> logger) : BackgroundService"))
R("cart-reads-valkey", "reads", SV + "/cart/store", "shop/data/valkey", C("src/cart/src/cartstore/ValkeyCartStore.cs", "await db.HashGetAsync(userId, CartFieldName);", nth=1), "HGET")
R("cart-writes-valkey", "writes", SV + "/cart/store", "shop/data/valkey",
  C("src/cart/src/cartstore/ValkeyCartStore.cs", "await db.HashSetAsync(userId, [new HashEntry(CartFieldName, cart.ToByteArray())]);"), "HSET")
R("cart-reads-flags", "calls", SV + "/cart/program", "shop/flags/flagd", C("src/cart/src/Program.cs", ".AddProvider(_ => new FlagdProvider())"), "flagd")
R("cart-store-reads-flags", "calls", SV + "/cart/store", "shop/flags/flagd",
  C("src/cart/src/cartstore/ValkeyCartStore.cs", 'await _featureClient.GetBooleanValueAsync("cartMetricCardinalityOverflow", false);'), "flagd")
R("cart-reports-opamp", "calls", SV + "/cart/program", TE + "/opamp", C("src/cart/src/Program.cs", 'var opampEndpoint = builder.Configuration["OPAMP_SERVER_ENDPOINT"];'), "OpAMP")
R("cart-tests-verify-service", "verifies", SV + "/cart/tests", SV + "/cart/service", C("src/cart/tests/CartServiceTests.cs", "public class CartServiceTests"))
R("cart-tests-verify-store", "verifies", SV + "/cart/tests", SV + "/cart/store", C("src/cart/tests/ValkeyMemoryPressureTests.cs", "class ValkeyMemoryPressureTests"))

# ---- product catalog, recommendation, ad
PCM = "src/product-catalog/main.go"
R("catalog-reads-products", "reads", SV + "/product-catalog/main", "shop/data/postgres/products", C(PCM, "// Query all products with categories"), "SQL")
R("catalog-locks-products", "writes", SV + "/product-catalog/main", "shop/data/postgres/products",
  C(PCM, "LOCK TABLE catalog.products IN ACCESS EXCLUSIVE MODE"), "LOCK",
  notes=[("risk", "This is the injected lock contention, not a real write: it only runs while productCatalogLockContention is on.",
          C(PCM, "enabled := flags.ProductCatalogLockContention.Value(ctx, openfeature.NewTargetlessEvaluationContext(nil))"))])
R("catalog-reads-flags", "calls", SV + "/product-catalog/main", "shop/flags/flagd", C(PCM, "provider, err := newFeatureFlagProvider()"), "flagd")
RS = "src/recommendation/src/main/java/oteldemo/recommendation/"
R("recommendation-calls-catalog", "calls", SV + "/recommendation", SV + "/product-catalog/main",
  C(RS + "RecommendationService.java", ".listProducts(Empty.getDefaultInstance()).getProductsList().stream()"), "gRPC")
R("recommendation-reads-flags", "calls", SV + "/recommendation", "shop/flags/flagd",
  C(RS + "RecommendationService.java", "if (featureFlags.getBooleanValue(CACHE_FAILURE_FLAG, false)) {"), "flagd")
R("recommendation-tests-verify", "verifies", SV + "/recommendation/tests", SV + "/recommendation",
  C("src/recommendation/src/test/java/oteldemo/recommendation/RecommendationServiceTests.java", "class RecommendationServiceTests {"))
ADS = "src/ad/src/main/java/oteldemo/AdService.java"
R("ad-reads-flags", "calls", SV + "/ad", "shop/flags/flagd", C(ADS, "FlagdProvider flagdProvider = new FlagdProvider(options);"), "flagd")
R("ad-uses-problems", "depends_on", SV + "/ad", SV + "/ad/problems", C(ADS, "import oteldemo.problempattern.CPULoad;"))

# ---- payment, shipping, quote, email, currency
R("payment-reads-flags", "calls", SV + "/payment/charge", "shop/flags/flagd",
  C("src/payment/charge.js", 'await OpenFeature.getClient().getNumberValue("paymentFailure", 0);'), "flagd")
R("payment-index-uses-charge", "depends_on", SV + "/payment", SV + "/payment/charge", C("src/payment/index.js", "const charge = require('./charge')"))
R("shipping-calls-quote", "calls", SV + "/shipping", SV + "/quote", C("src/shipping/src/shipping_service/quote.rs", '"/getquote"'), "HTTP")
R("shipping-reads-flags", "calls", SV + "/shipping", "shop/flags/flagd", C("src/shipping/src/main.rs", "let provider = FlagdProvider::new(FlagdOptions {"), "flagd")
R("email-reads-flags", "calls", SV + "/email", "shop/flags/flagd", C("src/email/email_server.rb", 'flag_key: "emailMemoryLeak"'), "flagd")

# ---- kafka consumers
R("accounting-reads-orders", "reads", SV + "/accounting/consumer", "shop/data/kafka/orders", C("src/accounting/Consumer.cs", "_consumer.Subscribe(TopicName);"), "consume")
R("accounting-writes-order", "writes", SV + "/accounting/consumer", "shop/data/postgres/order", C("src/accounting/Consumer.cs", "dbContext.Add(orderEntity);"), "EF Core")
R("accounting-writes-orderitem", "writes", SV + "/accounting/consumer", "shop/data/postgres/orderitem", C("src/accounting/Consumer.cs", "dbContext.Add(orderItem);"), "EF Core")
R("accounting-writes-shipping", "writes", SV + "/accounting/consumer", "shop/data/postgres/shipping", C("src/accounting/Consumer.cs", "dbContext.Add(shipping);"), "EF Core")
R("accounting-tests-verify", "verifies", SV + "/accounting/tests", SV + "/accounting/consumer", C("src/accounting/tests/ConsumerTests.cs", "public class ConsumerTests"))
FM = "src/fraud-detection/src/main/kotlin/frauddetection/main.kt"
R("fraud-reads-orders", "reads", SV + "/fraud-detection/main", "shop/data/kafka/orders", C(FM, "subscribe(listOf(topic))", nth=1), "consume")
R("fraud-reads-flags", "calls", SV + "/fraud-detection/main", "shop/flags/flagd", C(FM, "val flagdProvider = FlagdProvider(options)"), "flagd")
R("fraud-tests-verify", "verifies", SV + "/fraud-detection/tests", SV + "/fraud-detection/main",
  C("src/fraud-detection/src/test/kotlin/frauddetection/MainTest.kt", "class MainTest"))

# ---- flags
R("flagd-reads-file", "reads", "shop/flags/flagd", "shop/flags/flag-file", C("compose.yaml", '"file:./etc/flagd/demo.flagd.json"'), "file watch")
ST = "src/flagd-ui/lib/flagd_ui/storage.ex"
R("storage-reads-file", "reads", "shop/flags/flagd-ui/storage", "shop/flags/flag-file", C(ST, "case File.read(@file_path) do"))
R("storage-writes-file", "writes", "shop/flags/flagd-ui/storage", "shop/flags/flag-file", C(ST, "File.rename!(tmp_path, @file_path)"))
R("flag-ui-uses-storage", "depends_on", "shop/flags/flagd-ui/web", "shop/flags/flagd-ui/storage",
  C("src/flagd-ui/lib/flagd_ui_web/live/dashboard.ex", "Phoenix.PubSub.subscribe(FlagdUi.PubSub, FlagdUi.Storage.topic())"))
R("flag-ui-uses-scheduler", "depends_on", "shop/flags/flagd-ui/web", "shop/flags/flagd-ui/scheduler",
  C("src/flagd-ui/lib/flagd_ui_web/live/scheduler.ex", "case FlagdUi.Scheduler.start_schedule(config) do"))
R("scheduler-uses-storage", "depends_on", "shop/flags/flagd-ui/scheduler", "shop/flags/flagd-ui/storage",
  C("src/flagd-ui/lib/flagd_ui/scheduler.ex", "def handle_info({:revert, epoch, flag}, %{running: true, epoch: epoch} = state) do"))
R("flag-ui-tests-verify-storage", "verifies", "shop/flags/flagd-ui/tests", "shop/flags/flagd-ui/storage", C("src/flagd-ui/test/flagd_ui/storage_test.exs", "defmodule"))
R("flag-ui-tests-verify-scheduler", "verifies", "shop/flags/flagd-ui/tests", "shop/flags/flagd-ui/scheduler", C("src/flagd-ui/test/flagd_ui/scheduler_test.exs", "defmodule"))

# ---- AI
R("chatbot-calls-agent", "calls", AI + "/chatbot", AI + "/agent",
  C("src/chatbot/src/chat_interface/chat_interface.py", "agentBaseUrl=f\"http://{os.getenv('AGENT_ENDPOINT', '0.0.0.0')}:{os.getenv('AGENT_PORT', '8010')}/prompt\","), "HTTP /prompt")
R("chatbot-reports-opamp", "calls", AI + "/chatbot", TE + "/opamp", C("compose.agent.yaml", "- OPAMP_SERVER_ENDPOINT=https://${OPAMP_SERVER_HOST}:4320/v1/opamp"), "OpAMP")
AG = "src/agent/src/agents/agents.py"
R("agent-calls-mcp", "calls", AI + "/agent", AI + "/mcp", C(AG, "MCPAdapter(self.mcp_server_url)"), "MCP")
R("agent-calls-llm", "calls", AI + "/agent", AI + "/llm", C("src/agent/src/agents/llm.py", 'kwargs.setdefault("openai_api_base", os.getenv("LLM_BASE_URL"))'), "OpenAI API")
R("agent-reads-flags", "calls", AI + "/agent", "shop/flags/flagd", C("src/agent/src/agents/feature_flags.py", 'host = os.environ.get("FLAGD_HOST") or "flagd"'), "flagd")
R("tools-call-api", "calls", AI + "/tools", FE + "/api", C("src/shared/tools.py", 'url = f"http://{BASE_URL}/api/checkout"'), "HTTP /api")

# ---- telemetry
OCC = "src/otel-collector/otelcol-config.yml"
OBS = "src/otel-collector/otelcol-config-observability.yml"
R("services-export-otlp", "calls", SV, TE + "/collector/otlp", C(".env", "OTEL_EXPORTER_OTLP_ENDPOINT=http://${OTEL_COLLECTOR_HOST}:${OTEL_COLLECTOR_PORT_HTTP}"), "OTLP",
  summary="Every backend service exports traces, metrics and logs here.")
R("ai-exports-otlp", "calls", AI, TE + "/collector/otlp", C("compose.agent.yaml", "- OTEL_SERVICE_NAME=agent"), "OTLP")
R("otlp-feeds-collector", "calls", TE + "/collector/otlp", TE + "/collector", C(OCC, "receivers: [otlp]", nth=1), "pipelines")
R("collector-writes-jaeger", "writes", TE + "/collector", TE + "/jaeger", C(OBS, 'endpoint: "jaeger:4317"'), "traces")
R("collector-writes-prometheus", "writes", TE + "/collector", TE + "/prometheus", C(OBS, 'endpoint: "http://prometheus:9090/api/v1/otlp"'), "metrics")
R("collector-writes-opensearch", "writes", TE + "/collector", TE + "/opensearch", C(OBS, 'endpoint: "http://opensearch:9200"'), "logs")
R("collector-reports-opamp", "calls", TE + "/collector", TE + "/opamp", C(OBS, "endpoint: wss://opamp-server:4320/v1/opamp"), "OpAMP")
R("collector-scrapes-valkey", "reads", TE + "/collector", "shop/data/valkey", C(OCC, 'endpoint: "valkey-cart:6379"'), "metrics scrape")
R("collector-scrapes-postgres", "reads", TE + "/collector", "shop/data/postgres", C(OCC, "endpoint: ${POSTGRES_HOST}:${POSTGRES_PORT}"), "metrics scrape")
R("collector-scrapes-kafka", "reads", TE + "/collector", "shop/data/kafka", C("src/otel-collector/otelcol-config-full.yml", "kafkametrics:", nth=1), "metrics scrape")
R("collector-scrapes-images", "calls", TE + "/collector", "shop/edge/image-provider", C(OCC, "endpoint: http://${env:IMAGE_PROVIDER_HOST}:${env:IMAGE_PROVIDER_PORT}/status"), "nginx status")
GD = "src/grafana/provisioning/datasources/"
R("grafana-reads-prometheus", "reads", TE + "/grafana", TE + "/prometheus", C(GD + "default.yaml", "url: http://prometheus:9090"), "PromQL")
R("grafana-reads-jaeger", "reads", TE + "/grafana", TE + "/jaeger", C(GD + "jaeger.yaml", "url: http://jaeger:16686/jaeger/ui"))
R("grafana-reads-opensearch", "reads", TE + "/grafana", TE + "/opensearch", C(GD + "opensearch.yaml", "url: http://opensearch:9200/"))
R("docs-consume-schema", "consumes", TE + "/docs", TE + "/schema", C("src/telemetry-docs/Dockerfile", "COPY --chown=weaver:weaver telemetry-schema ./telemetry-schema"))
R("services-follow-schema", "consumes", SV, TE + "/schema", C("AGENTS.md", "service declares the telemetry it emits under `services/`."),
  summary="Each service's custom attributes and metrics are declared in the registry.")

# ---- contract
R("tools-generate-checkout-stubs", "generates", BU + "/tools", SV + "/checkout/genproto", C("docker-gen-proto.sh", "gen_proto_go checkout"))
R("tools-generate-catalog-stubs", "generates", BU + "/tools", SV + "/product-catalog/generated", C("docker-gen-proto.sh", "gen_proto_go product-catalog"))
R("tools-generate-frontend-stubs", "generates", BU + "/tools", FE + "/protos", C("docker-gen-proto.sh", "gen_proto_ts frontend"))
R("tools-consume-proto", "consumes", BU + "/tools", "shop/proto", C("docker-gen-proto.sh", "/build/pb/demo.proto'", nth=1))
R("cart-consumes-proto", "consumes", SV + "/cart", "shop/proto", C("src/cart/src/cart.csproj", '<Protobuf Include="$(ProtosDir)\\**\\*.proto" GrpcServices="Both" />'))
R("accounting-consumes-proto", "consumes", SV + "/accounting", "shop/proto", C("src/accounting/Accounting.csproj", '<Protobuf Include="$(ProtosDir)\\demo.proto" GrpcServices="none" />'))
R("ad-consumes-proto", "consumes", SV + "/ad", "shop/proto", C("src/ad/build.gradle", "// Default protoSourceDir is in /opentelemetry-demo/pb."))
R("recommendation-consumes-proto", "consumes", SV + "/recommendation", "shop/proto", C("src/recommendation/build.gradle", "// Default protoSourceDir is in /opentelemetry-demo/pb."))
R("payment-consumes-proto", "consumes", SV + "/payment", "shop/proto", C("src/payment/index.js", "protoLoader.loadSync('demo.proto')"))
R("currency-consumes-proto", "consumes", SV + "/currency", "shop/proto", C("src/currency/CMakeLists.txt", "add_dependencies(currency demo-proto)"))

# ---- build
R("make-runs-compose", "calls", BU + "/make", BU + "/compose", C("Makefile", "DOCKER_COMPOSE_FILES_FULL=$(DOCKER_COMPOSE_FILES_CORE) -f compose.full.yaml"), "docker compose")
R("make-runs-trace-tests", "calls", BU + "/make", BU + "/trace-tests", C("Makefile", "run-telemetry-tests: start"), "docker run")
R("make-runs-tools", "calls", BU + "/make", BU + "/tools", C("Makefile", "docker-generate-protobuf:"), "script")
R("compose-consumes-images", "consumes", BU + "/compose", BU + "/images", C("compose.yaml", "image: ${IMAGE_NAME}:${DEMO_VERSION}-checkout"))
R("compose-starts-front-door", "calls", BU + "/compose", "shop/edge/front-door", C("compose.yaml", "# Frontend Proxy (Envoy)"), "starts")
R("ci-builds-images", "generates", BU + "/ci", BU + "/images", C(".github/workflows/build-images.yml", "/.github/workflows/component-build-images.yml"))
R("ci-runs-make", "calls", BU + "/ci", BU + "/make", C(".github/workflows/run-telemetry-tests.yml", "run: make run-telemetry-tests", nth=1), "make")
R("ci-checks-schema", "verifies", BU + "/ci", TE + "/schema", C(".github/workflows/checks.yml", "weaver-check:", nth=1))
R("trace-tests-verify-collector", "verifies", BU + "/trace-tests", TE + "/collector", C("test/telemetry/test_collector.py", "def test_", nth=1))
R("trace-tests-read-jaeger", "reads", BU + "/trace-tests", TE + "/jaeger", C("test/telemetry/conftest.py", 'f"{jaeger_url}/jaeger/ui/api/v3/traces",'))
R("trace-tests-read-prometheus", "reads", BU + "/trace-tests", TE + "/prometheus", C("test/telemetry/conftest.py", "def _prometheus_service_count():"))
R("trace-tests-read-opensearch", "reads", BU + "/trace-tests", TE + "/opensearch", C("test/telemetry/conftest.py", "/otel-logs*/_count"))
R("trace-tests-verify-services", "verifies", BU + "/trace-tests", SV, C("test/telemetry/test_traces.py", "def test_", nth=1))

third = len(rels) // 3 + 1
write("20-shop.links-edge.json", relationships=rels[:third])
write("21-shop.links-services.json", relationships=rels[third: 2 * third])
write("22-shop.links-platform.json", relationships=rels[2 * third:])
done()
