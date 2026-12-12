"""Phases 1, 2 and 5: sources, entities and their notes."""
import json

from lib import WORK, C, S, done, lim, write

ents, notes = [], []


def E(id, kind, name, parent, summary, tech=None, src=None, n=(), **kw):
    e = {"id": id, "kind": kind, "name": lim("name", name, id), "summary": lim("summary", summary, id)}
    if parent:
        e["parent"] = parent
    if tech:
        e["tech"] = tech
    if src:
        e["source"] = [S(s) if isinstance(s, str) else s for s in src]
    e.update(kw)
    ents.append(e)
    if n:
        notes.append({"id": id, "notes": [
            {"aspect": a, "text": lim("text", t, id), **({"evidence": [ev] if isinstance(ev, dict) else ev} if ev else {})}
            for a, t, ev in n]})


P = "shop"
ENVOY = "src/frontend-proxy/envoy.tmpl.yaml"

# ---------------------------------------------------------------- clusters
E("shop/people", "cluster", "People", P, "Everyone who uses or runs the shop.",
  n=[("why", "The demo has three audiences: shoppers who generate traffic, operators who break and observe it, and contributors who change it.", None)])
E("shop/edge", "cluster", "Storefront", P, "What a shopper touches: the proxy, the web shop, the mobile app, images, and the simulated shoppers.",
  n=[("why", "Every user-facing interface is reached through one Envoy origin, so the browser never talks to a backend service directly.",
      C("src/frontend-proxy/README.md", "This service acts as a reverse proxy for the various user-facing web interfaces."))])
E("shop/services", "cluster", "Shop services", P, "Twelve small backend services, one per business job, in ten languages.",
  n=[("why", "Each service is written in a different language on purpose: the demo exists to show OpenTelemetry across languages in a near real-world system.",
      C("README.md", "distributed system intended to illustrate the implementation of OpenTelemetry in")),
     ("rule", "Do not add a new service without agreeing it with the maintainers first.",
      C("AGENTS.md", "Do not add new services without collaborating with the maintainers"))])
E("shop/data", "cluster", "Data and messaging", P, "The three stores the shop keeps state in: PostgreSQL, Valkey and Kafka.",
  n=[("how", "Only PostgreSQL holds lasting data. Valkey carts expire after an hour and the Kafka topic is a hand-off, not a record.", None)])
E("shop/flags", "cluster", "Feature flags", P, "flagd, its flag file and the UI that edits it. Flags here switch failures on, not features.",
  n=[("why", "Every flag injects a fault (failed payments, slow images, memory leaks) so there is something for the telemetry to reveal.",
      C("src/flagd/demo.flagd.json", '"description": "Fail payment service charge requests n%"'))])
E("shop/ai", "cluster", "AI assistant", P, "A chat UI, a ReAct agent and an MCP server that shop on a user's behalf. Runs only in the agentic stack.",
  n=[("when", "These three services start only when compose.agent.yaml is layered on top of the base stack.",
      C("compose.agent.yaml", "# Patch frontend-proxy to expose chatbot host/port and depend on chatbot"))])
E("shop/telemetry", "cluster", "Telemetry", P, "The collector every service exports to, the backends that store signals, and the schema they must follow.",
  n=[("how", "The base stack only prints telemetry to the collector's debug exporter. Jaeger, Prometheus, OpenSearch and Grafana arrive with compose.observability.yaml.",
      C("compose.yaml", "# Add compose.observability.yaml to enable Jaeger, Prometheus, OpenSearch, Grafana, and OpAMP."))])
E("shop/build", "cluster", "Build, run and CI", P, "How the stack is started, tested and released.",
  n=[("how", "One Makefile fronts everything: it layers the compose files, builds images and runs the trace-based tests.",
      C("Makefile", "run-telemetry-tests: start"))])

# ---------------------------------------------------------------- people
E("shop/people/shopper", "actor", "A shopper", "shop/people", "Anyone browsing and buying in the web shop.",
  n=[("how", "A session id generated in the browser stands in for a user: there are no accounts or logins.",
      C("src/frontend/gateways/Session.gateway.ts", "userId: v4(),"))])
E("shop/people/mobile-shopper", "actor", "A mobile shopper", "shop/people", "Someone using the React Native app instead of the browser.",
  n=[("how", "The app talks to the same /api routes through the proxy, so the backend cannot tell it from the web shop.",
      C("src/react-native-app/README.md", "Content was taken from the web app example in src/frontend and modified to work"))])
E("shop/people/operator", "actor", "A demo operator", "shop/people", "Whoever runs the stack: starts it, switches failure flags and reads the dashboards.",
  n=[("how", "Everything an operator uses hangs off the proxy: /feature for flags, /grafana, /jaeger and /loadgen.",
      C(ENVOY, 'match: { prefix: "/loadgen/" }'))])
E("shop/people/contributor", "actor", "A contributor", "shop/people", "A developer changing a service, the contract or the telemetry schema.",
  n=[("rule", "AI agents may only post text on issues and pull requests that a human wrote or approved word for word.",
      C("AGENTS.md", "The most important rule is never to post AI-generated content on issues or PRs.")),
     ("rule", "Changes must be tested by hand locally before a pull request is opened.",
      C("AGENTS.md", "Manually test all changes locally before creating a PR"))])

# ---------------------------------------------------------------- storefront
E("shop/edge/front-door", "interface", "Front door :8080", "shop/edge", "The one public port. Every browser, app and load-generator request enters here.",
  ["envoy"], [C(ENVOY, 'port_value: ${ENVOY_PORT}')],
  n=[("when", "Any HTTP request to localhost:8080. The path prefix decides which service answers.",
      C(ENVOY, '- match: { prefix: "/" }')),
     ("risk", 'The catch-all "/" route must stay last: Envoy takes the first matching prefix.',
      C(ENVOY, "# Default/catch-all route - keep last since prefix"))],
  layout={"importance": 1})
E("shop/edge/proxy", "package", "frontend-proxy", "shop/edge", "Envoy configuration: one route per user-facing tool, plus tracing and access logs.",
  ["envoy", "yaml"], ["src/frontend-proxy"],
  n=[("why", "One origin for the shop, Grafana, Jaeger, flagd-ui, Locust and the chatbot avoids cross-origin setup and gives every request a first span.",
      C("src/frontend-proxy/README.md", "This service acts as a reverse proxy for the various user-facing web interfaces.")),
     ("how", "The template is filled with environment variables when the container starts, not at build time.",
      C("src/frontend-proxy/README.md", "Environment variables are substituted at deploy-time."))])

FE = "shop/edge/frontend"
E(FE, "package", "frontend", "shop/edge", "The Next.js web shop: pages in the browser and an /api layer on the server that fronts the backend.",
  ["typescript", "next.js", "react"], ["src/frontend"],
  n=[("why", "It is split in two layers so the browser only ever speaks REST, while the server side speaks gRPC to the services.",
      C("src/frontend/README.md", "2. API layer. Connects the client to the backend services by exposing REST endpoints."))],
  layout={"importance": 1})
E(FE + "/pages", "package", "pages", FE, "The five screens: home, product, cart, order confirmation and error pages.",
  ["typescript", "react"], ["src/frontend/pages/*.tsx", "src/frontend/pages/cart", "src/frontend/pages/product"],
  n=[("how", "_app.tsx wraps every page in the OpenFeature provider, so flags are read in the browser as well as in services.",
      C("src/frontend/pages/_app.tsx", "new FlagdWebProvider({"))])
E(FE + "/ui", "package", "components and providers", FE, "React components plus the Cart, Currency and Ad providers that hold client state.",
  ["typescript", "react", "styled-components"],
  ["src/frontend/components", "src/frontend/providers", "src/frontend/styles", "src/frontend/types"],
  n=[("how", "Providers own all server state through react-query and expose it to components by context.",
      C("src/frontend/providers/Cart.provider.tsx", "useQuery({"))])
E(FE + "/client-gateway", "module", "Api.gateway", FE, "The browser's only way to the server: one fetch wrapper per /api route.",
  ["typescript"], ["src/frontend/gateways/Api.gateway.ts", "src/frontend/gateways/Session.gateway.ts", "src/frontend/utils/Request.ts"],
  n=[("how", "Every call carries the session id and currency as query parameters: the API layer keeps no state of its own.",
      C("src/frontend/gateways/Api.gateway.ts", "const basePath = '/api';"))])
E(FE + "/api", "interface", "Shop API /api/*", FE, "Eight REST routes served by Next.js. Each one turns a browser call into gRPC or HTTP calls to services.",
  ["typescript", "next.js"], ["src/frontend/pages/api"],
  n=[("when", "A browser, the mobile app, the load generator or the AI tools call /api/cart, /api/checkout, /api/products and the rest.",
      C("src/frontend/pages/api/cart.ts", "case 'POST': {")),
     ("how", "Each handler is wrapped in InstrumentationMiddleware, which records request metrics and ties the handler to the active span.",
      C("src/frontend/pages/api/checkout.ts", "export default InstrumentationMiddleware(handler);")),
     ("risk", "A declined payment is told apart from an outage by matching the text of the gRPC error, not by a status code.",
      C("src/frontend/pages/api/checkout.ts", "if (details.startsWith(PAYMENT_FAILURE_PREFIX)) {"))],
  layout={"importance": 1})
E(FE + "/rpc-gateways", "package", "service gateways", FE, "One thin client per backend service: six over gRPC, shipping over HTTP.",
  ["typescript", "grpc"], ["src/frontend/gateways/rpc", "src/frontend/gateways/http", "src/frontend/services"],
  n=[("how", "Addresses come from *_ADDR environment variables set in compose, so a gateway never names a host.",
      C("src/frontend/gateways/rpc/Cart.gateway.ts", "const { CART_ADDR = '' } = process.env;")),
     ("how", "Prices are stored in USD. ProductCatalog.service converts each one through the currency service when another currency is chosen.",
      C("src/frontend/services/ProductCatalog.service.ts", "currencyCode !== defaultCurrencyCode"))])
E(FE + "/telemetry", "package", "telemetry and utils", FE, "Browser and server OpenTelemetry setup, the image loader and small helpers.",
  ["typescript", "opentelemetry"],
  ["src/frontend/utils", "src/frontend/next.config.js", "src/frontend/package.json", "src/frontend/tsconfig.json",
   "src/frontend/eslint.config.mjs", "src/frontend/Dockerfile", "src/frontend/.*"],
  n=[("how", "The browser exports its own traces and logs under the service name frontend-web, through the proxy's /otlp-http route.",
      C("compose.yaml", "WEB_OTEL_SERVICE_NAME=frontend-web")),
     ("how", "Images keep a relative URL so the same proxy origin serves them in server and client rendering.",
      C("src/frontend/utils/imageLoader.js", "Images are served through the same frontend-proxy origin as the application."))])
E(FE + "/protos", "package", "protos (generated)", FE, "TypeScript types and gRPC clients generated from demo.proto.",
  ["typescript", "ts-proto"], ["src/frontend/protos", "src/frontend/genproto"], origin="generated",
  n=[("rule", "Never edit by hand: regenerate with make docker-generate-protobuf after changing pb/demo.proto.",
      C("Makefile", "docker-generate-protobuf:"))])
E(FE + "/e2e", "package", "cypress tests", FE, "Five browser tests: home, product, checkout, declined payment and a slow interaction.",
  ["typescript", "cypress"], ["src/frontend/cypress", "src/frontend/cypress.config.ts", "src/frontend/Dockerfile.cypress"], tags=["tests"],
  n=[("when", "make run-frontend-tests runs them in a container against a running stack.", C("Makefile", "run-frontend-tests:"))])

E("shop/edge/image-provider", "package", "image-provider", "shop/edge", "nginx serving the product photos and banner, with the OpenTelemetry module tracing each request.",
  ["nginx"], ["src/image-provider"],
  n=[("why", "Static images get their own traced service so slow image loads show up as spans.",
      C("src/image-provider/nginx.conf.template", "otel_span_name image-provider;"))])
E("shop/edge/mobile", "package", "react-native-app", "shop/edge", "An Expo React Native shop with products, cart and settings tabs.",
  ["typescript", "react-native", "expo"], ["src/react-native-app"],
  n=[("why", "It shows mobile instrumentation against the same backend, reusing the web shop's gateway code.",
      C("src/react-native-app/README.md", "Content was taken from the web app example in src/frontend and modified to work")),
     ("risk", "On the Android emulator localhost means the emulator itself, so the app swaps in the emulator's host loopback address.",
      C("src/react-native-app/utils/Localhost.ts", "// The Android emulator has a special loopback for localhost"))])
E("shop/edge/load-generator", "package", "load-generator", "shop/edge", "Locust users that browse, fill carts and check out forever, so the stack always has traffic.",
  ["python", "locust", "playwright"], ["src/load-generator"],
  n=[("why", "Without it an idle demo emits no telemetry worth looking at.",
      C("src/load-generator/README.md", "The load generator creates simulated traffic to the demo.")),
     ("when", "Starts with the stack and runs five users, each waiting one to ten seconds between tasks.",
      C("src/load-generator/locustfile.py", "wait_time = between(1, 10)")),
     ("how", "Every request carries baggage synthetic_request=true, which payment uses to avoid recording a real charge.",
      C("src/load-generator/locustfile.py", 'ctx = baggage.set_baggage("synthetic_request", "true", context=ctx)')),
     ("how", "Task weights set the mix: product views 10, recommendations, ads and cart views 3 each, add to cart 2, checkout 1 and multi-item checkout 1.",
      C("src/load-generator/locustfile.py", "@task(10)"))])

# ---------------------------------------------------------------- services
SV = "shop/services"

CO = SV + "/checkout"
E(CO, "package", "checkout", SV, "Places an order: prices the cart, charges the card, ships, emails and publishes the order.",
  ["go", "grpc", "sarama"], ["src/checkout"],
  n=[("why", "It is the orchestrator: the only service that calls six others, so one PlaceOrder trace crosses most of the system.",
      C("src/checkout/README.md", "This service provides checkout services for the application."))],
  layout={"importance": 1})
E(CO + "/main", "module", "main.go", CO, "The gRPC server and PlaceOrder itself, start to finish.",
  ["go"], ["src/checkout/main.go"], tags=["hub"],
  n=[("how", "PlaceOrder runs strictly in order: prepare, charge, ship, empty cart, email, publish. A failure in the first three aborts the order.",
      C("src/checkout/main.go", "txID, err := cs.chargeCard(ctx, total, req.CreditCard)")),
     ("risk", "A failed confirmation email only logs a warning: the order still succeeds.",
      C("src/checkout/main.go", 'logger.WarnContext(ctx, "failed to send order confirmation: "+err.Error(),')),
     ("risk", "With paymentUnreachable on, the charge is sent to an address that does not exist, so the call fails as Unavailable.",
      C("src/checkout/main.go", "if flags.PaymentUnreachable.Value(ctx, openfeature.EvaluationContext{}) {"))])
E(CO + "/kafka", "package", "kafka producer", CO, "Builds the Sarama async producer and names the topic orders go to.",
  ["go", "sarama"], ["src/checkout/kafka"],
  n=[("when", "Only used when KAFKA_ADDR is set, which compose.full.yaml does. The minimal stack never publishes.",
      C("src/checkout/main.go", "// send to kafka only if kafka broker address is set"))])
E(CO + "/money", "package", "money", CO, "Adds and multiplies Money values held as units and nanos, without floats.",
  ["go"], ["src/checkout/money"],
  n=[("how", "Money is whole units plus billionths, and Sum refuses two amounts in different currencies.",
      C("src/checkout/money/money.go", "func Sum("))])
E(CO + "/flags", "package", "flags (generated)", CO, "Typed Go accessors for the flags checkout reads, generated by the OpenFeature CLI.",
  ["go", "openfeature"], ["src/checkout/flags", "src/checkout/flags.json"], origin="generated",
  n=[("how", "go generate reads flags.json and writes one typed accessor per flag.",
      C("src/checkout/main.go", "//go:generate openfeature generate -o flags --package-name flags go"))])
E(CO + "/genproto", "package", "genproto (generated)", CO, "Go messages and gRPC stubs generated from demo.proto.",
  ["go", "protobuf"], ["src/checkout/genproto"], origin="generated",
  n=[("rule", "Generated from pb/demo.proto. Regenerate, do not edit.", C("docker-gen-proto.sh", "gen_proto_go checkout"))])
E(CO + "/tests", "package", "checkout tests", CO, "Unit tests for order logging, the Kafka producer and money arithmetic.",
  ["go"], ["src/checkout/*_test.go", "src/checkout/kafka/producer_test.go", "src/checkout/money/money_test.go"], tags=["tests"],
  n=[("how", "Plain go test files beside the code they check.", None)])

CA = SV + "/cart"
E(CA, "package", "cart", SV, "Keeps each shopper's cart in Valkey behind a three-call gRPC service.",
  ["csharp", "asp.net core", "grpc"], ["src/cart"],
  n=[("why", "Carts are short-lived session state, so they live in a cache and not in the database.",
      C("src/cart/README.md", "This service stores user shopping carts in Valkey."))])
E(CA + "/program", "module", "Program.cs", CA, "Start-up: wires the store, flagd, OpenTelemetry and the optional OpAMP client.",
  ["csharp"], ["src/cart/src/Program.cs", "src/cart/src/OpAmpClientSetup.cs", "src/cart/src/Log.cs"],
  n=[("how", "A second store pointing at badhost:1234 is registered on purpose: the cartFailure flag routes EmptyCart to it.",
      C("src/cart/src/Program.cs", '"badhost:1234"'))])
E(CA + "/service", "module", "CartService", CA, "The gRPC handlers AddItem, GetCart and EmptyCart.",
  ["csharp", "grpc"], ["src/cart/src/services/CartService.cs", "src/cart/src/services/HealthCheckService.cs"],
  n=[("risk", "With cartFailure on, a share of EmptyCart calls go to a store that cannot connect. Checkout ignores the error, so the cart stays full.",
      C("src/cart/src/services/CartService.cs", 'var cartFailureRate = await _featureFlagHelper.GetDoubleValueAsync("cartFailure", 0);'))])
E(CA + "/store", "package", "cartstore", CA, "ValkeyCartStore: one hash per user holding the cart as protobuf bytes.",
  ["csharp", "stackexchange.redis"], ["src/cart/src/cartstore"],
  n=[("how", "Each write renews a 60 minute expiry, so an abandoned cart disappears on its own.",
      C("src/cart/src/cartstore/ValkeyCartStore.cs", "await db.KeyExpireAsync(userId, TimeSpan.FromMinutes(60));", nth=1))])
E(CA + "/pressure", "module", "ValkeyMemoryPressureService", CA, "A background loop that applies or lifts the valkeyMemoryPressure failure.",
  ["csharp"], ["src/cart/src/services/ValkeyMemoryPressureService.cs"],
  n=[("when", "Runs for the life of the process, re-reading the flag on a timer.",
      C("src/cart/src/services/ValkeyMemoryPressureService.cs", "protected override async Task ExecuteAsync(CancellationToken stoppingToken)")),
     ("how", "It sets Valkey's maxmemory just under current use with no eviction, so the next cart write is rejected as out of memory.",
      C("src/flagd/demo.flagd.json", "Sets the cart service's Valkey maxmemory just below its current usage"))])
E(CA + "/tests", "package", "cart tests", CA, "xUnit tests for the service and the memory pressure logic.",
  ["csharp", "xunit"], ["src/cart/tests"], tags=["tests"],
  n=[("how", "CartServiceTests drives the gRPC handlers against a real store.", C("src/cart/tests/CartServiceTests.cs", "class CartServiceTests"))])

PC = SV + "/product-catalog"
E(PC, "package", "product-catalog", SV, "Lists, fetches and searches products straight from PostgreSQL.",
  ["go", "grpc", "postgres"], ["src/product-catalog"],
  n=[("why", "It is the only reader of the product table, so every price and name on screen comes through it.",
      C("src/product-catalog/main.go", "func loadProductsFromDB(ctx context.Context) ([]*pb.Product, error) {")),
     ("history", "The README still shows the service parsing a product JSON file. The code now queries the database instead.",
      C("src/product-catalog/README.md", "successfully parsed product catalog json"))])
E(PC + "/main", "module", "main.go", PC, "The whole service: gRPC handlers, SQL queries and two failure switches.",
  ["go"], ["src/product-catalog/main.go"],
  n=[("risk", "productCatalogFailure makes GetProduct fail for one specific product only, so the fault looks intermittent.",
      C("src/product-catalog/main.go", "// GetProduct will fail on a specific product when feature flag is enabled")),
     ("risk", "productCatalogLockContention takes an exclusive lock on the products table in a loop, stalling every reader.",
      C("src/product-catalog/main.go", "LOCK TABLE catalog.products IN ACCESS EXCLUSIVE MODE")),
     ("how", "Any query slower than one second is logged as a slow query.", C("src/product-catalog/main.go", "const slowQueryThreshold = time.Second"))])
E(PC + "/generated", "package", "flags and genproto", PC, "Generated flag accessors and protobuf stubs.",
  ["go"], ["src/product-catalog/flags", "src/product-catalog/flags.json", "src/product-catalog/genproto"], origin="generated",
  n=[("rule", "Generated from flags.json and pb/demo.proto. Regenerate, do not edit.", C("docker-gen-proto.sh", "gen_proto_go product-catalog"))])

CU = SV + "/currency"
E(CU, "package", "currency", SV, "Converts money between currencies from a fixed table of rates.",
  ["c++", "grpc"], ["src/currency"],
  n=[("why", "It is the C++ example, and the highest-volume service: every non-USD price shown is one Convert call.",
      C("src/currency/README.md", "The Currency Service does the conversion from one currency to another.")),
     ("how", "Rates are a hard-coded map against the euro. Nothing is fetched at run time.",
      C("src/currency/src/server.cpp", "std::unordered_map<std::string, double> currency_conversion"))])

PA = SV + "/payment"
E(PA, "package", "payment", SV, "Validates a card and returns a transaction id. No money moves.",
  ["javascript", "node.js", "grpc"], ["src/payment"],
  n=[("why", "It stands in for a payment provider, and is where the demo's best-known failure, paymentFailure, is injected.",
      C("src/payment/README.md", "This service is responsible for processing and validating payments through the"))])
E(PA + "/charge", "module", "charge.js", PA, "The charge itself: flag check, card validation, loyalty level and transaction id.",
  ["javascript"], ["src/payment/charge.js"],
  n=[("risk", "paymentFailure fails a set share of charges, and marks each failed one as a gold loyalty customer.",
      C("src/payment/charge.js", "throw new Error('Payment request failed. Invalid token. demo.user_context.loyalty_level=gold');")),
     ("rule", "Synthetic requests from the load generator are validated but never recorded as charged.",
      C("src/payment/charge.js", "// Do not charge synthetic requests.")),
     ("rule", "Only VISA and MasterCard are accepted, and an expired card is refused.",
      C("src/payment/charge.js", "Only VISA or MasterCard is accepted."))])

SH = SV + "/shipping"
E(SH, "package", "shipping", SV, "Quotes a shipping price and hands out tracking ids, over plain HTTP.",
  ["rust", "actix-web"], ["src/shipping"],
  n=[("why", "It gives the impression of fulfilment: nothing ships, but checkout gets a price and a tracking id.",
      C("src/shipping/README.md", "and the impression of order fulfillment & shipping processes.")),
     ("risk", "intlShippingSlowdown delays ship-order for addresses outside the US by five or ten seconds.",
      C("src/shipping/src/shipping_service.rs", 'feature_flag_key = "intlShippingSlowdown",')),
     ("history", "demo.proto still declares a ShippingService, but the service is called over HTTP JSON, not gRPC.",
      C("src/shipping/src/shipping_service.rs", '#[post("/get-quote")]'))])
E(SV + "/quote", "package", "quote", SV, "Works out a shipping cost from the number of items.",
  ["php", "slim"], ["src/quote"],
  n=[("why", "It is the PHP example, and exists only so shipping has something to call.",
      C("src/quote/README.md", "based on the number of items to be shipped."))])
E(SV + "/email", "package", "email", SV, 'Renders an order confirmation and "sends" it by logging it.',
  ["ruby", "sinatra"], ["src/email"],
  n=[("why", "No mail leaves the stack: the rendered email becomes a log record so it can be found in the logs backend.",
      C("src/email/README.md", "rendering it as a log message.")),
     ("risk", "emailMemoryLeak pads every email and stops clearing the test mailer, so memory grows until the container is killed.",
      C("src/email/email_server.rb", "# We use this to create a memory leak."))])
AD = SV + "/ad"
E(AD, "package", "ad", SV, "Returns ads matching the product categories on screen, or random ones.",
  ["java", "grpc"], ["src/ad"],
  n=[("why", "It is the plain Java example and carries three JVM faults: failures, CPU load and forced garbage collection.",
      C("src/ad/README.md", "The Ad service provides advertisement based on context keys.")),
     ("risk", "With adFailure on, one request in ten throws.",
      C("src/ad/src/main/java/oteldemo/AdService.java", "if (ffClient.getBooleanValue(AD_FAILURE, false, evaluationContext) && random.nextInt(10) == 0) {"))])
E(AD + "/problems", "package", "problempattern", AD, "The code that burns CPU and forces garbage collection when a flag asks for it.",
  ["java"], ["src/ad/src/main/java/oteldemo/problempattern"],
  n=[("why", "Kept apart from the service so the injected faults are easy to tell from real logic.",
      C("src/ad/src/main/java/oteldemo/problempattern/CPULoad.java", "This class is designed to simulate a high CPU load scenario."))])
RE = SV + "/recommendation"
E(RE, "package", "recommendation", SV, "Suggests other products, excluding the ones already on screen.",
  ["java", "spring boot", "grpc"], ["src/recommendation"],
  n=[("why", "It shows the OpenTelemetry Spring Boot starter, where the ad service shows the Java agent.",
      C("src/recommendation/README.md", "This service uses the OpenTelemetry Spring Boot starter so the demo shows a")),
     ("risk", "recommendationCacheFailure makes every cache miss append the catalogue plus a quarter of the cache to itself, so it grows without limit.",
      C("src/recommendation/src/main/java/oteldemo/recommendation/RecommendationService.java",
        "// cache miss appends the catalog plus a quarter of the cache to itself."))])
E(RE + "/tests", "package", "recommendation tests", RE, "JUnit tests for the service against a stubbed catalogue.",
  ["java", "junit"], ["src/recommendation/src/test"], tags=["tests"],
  n=[("how", "One test class covers the handler and the cache switch.",
      C("src/recommendation/src/test/java/oteldemo/recommendation/RecommendationServiceTests.java", "class RecommendationServiceTests"))])
AC = SV + "/accounting"
E(AC, "package", "accounting", SV, "Reads every order off Kafka and stores it in PostgreSQL.",
  ["csharp", ".net", "ef core", "kafka"], ["src/accounting"],
  n=[("why", "It is the system's only durable record of an order: checkout itself stores nothing.",
      C("src/accounting/README.md", "This service consumes new orders from a Kafka topic.")),
     ("when", "Runs only in the full stack, alongside Kafka.", C("compose.full.yaml", "# Accounting service (Kafka consumer)"))])
E(AC + "/consumer", "module", "Consumer.cs", AC, "The background consumer: one order message in, one order, its items and its shipping row out.",
  ["csharp"], ["src/accounting/Consumer.cs", "src/accounting/Entities.cs"],
  n=[("how", "All three rows are added and saved in one SaveChanges call, so an order is stored whole or not at all.",
      C("src/accounting/Consumer.cs", "dbContext.SaveChanges();"))])
E(AC + "/tests", "package", "accounting tests", AC, "Tests for the consumer's Kafka security settings and message handling.",
  ["csharp", "xunit"], ["src/accounting/tests"], tags=["tests"],
  n=[("how", "ConsumerTests exercises the consumer without a broker.", C("src/accounting/tests/ConsumerTests.cs", "class ConsumerTests"))])
FR = SV + "/fraud-detection"
E(FR, "package", "fraud-detection", SV, "Reads every order off Kafka and records order and sales metrics.",
  ["kotlin", "java", "kafka"], ["src/fraud-detection"],
  n=[("why", "A second, independent consumer of the same topic, so the demo has consumer lag and a dead consumer to show.",
      C("src/fraud-detection/README.md", "This service receives new orders by a Kafka topic and returns cases which are")),
     ("risk", "kafkaQueueProblems makes it sleep per record, and kafkaConsumerDead makes it leave the group, so lag builds while checkout keeps publishing.",
      C("src/fraud-detection/src/main/kotlin/frauddetection/main.kt", "// kafkaConsumerDead: leave the group and stop polling; re-subscribe when off"))])
E(FR + "/main", "module", "main.kt", FR, "The poll loop: subscribe to orders, parse each one, record metrics.",
  ["kotlin"], ["src/fraud-detection/src/main/kotlin", "src/fraud-detection/src/main/java"],
  n=[("how", "It reads from the start of the topic, so orders published before it joined the group are still processed.",
      C("src/fraud-detection/src/main/kotlin/frauddetection/main.kt", "// Read from the start of the topic so a freshly-joined consumer group still"))])
E(FR + "/tests", "package", "fraud-detection tests", FR, "Tests for the consumer loop and the order metrics.",
  ["kotlin", "java", "junit"], ["src/fraud-detection/src/test"], tags=["tests"],
  n=[("how", "MainTest covers the loop and OrderMetricsTest the business metrics.",
      C("src/fraud-detection/src/test/java/frauddetection/OrderMetricsTest.java", "class OrderMetricsTest"))])

# ---------------------------------------------------------------- data
PG = "shop/data/postgres"
E(PG, "datastore", "astronomy-db", "shop/data", "PostgreSQL with two schemas: the product catalogue and the accounting ledger.",
  ["postgresql"], ["src/postgresql"],
  n=[("how", "init.sql creates both schemas and seeds the products when the container is first created.",
      C("src/postgresql/init.sql", "CREATE DATABASE astronomy_db OWNER astronomy_user;")),
     ("rule", "The application user may read and update the catalogue but not insert into it.",
      C("src/postgresql/init.sql", "GRANT SELECT, UPDATE ON ALL TABLES IN SCHEMA catalog TO astronomy_user;"))])
for tid, tname, summ, find in [
    ("products", "catalog.products", "Every product: name, description, picture, price in USD and categories.", "CREATE TABLE catalog.products ("),
    ("order", "accounting.order", "One row per placed order.", 'CREATE TABLE accounting."order" ('),
    ("orderitem", "accounting.orderitem", "The products and cost of each order line.", "CREATE TABLE accounting.orderitem ("),
    ("shipping", "accounting.shipping", "Where each order went, its cost and tracking id.", "CREATE TABLE accounting.shipping ("),
]:
    E(f"{PG}/{tid}", "table", tname, PG, summ, ["postgresql"], [C("src/postgresql/init.sql", find)],
      n=[("how", "Seeded by init.sql and never changed by the shop." if tid == "products" else "Written only by the accounting consumer.",
          C("src/postgresql/init.sql", "INSERT INTO catalog.products") if tid == "products"
          else C("src/postgresql/init.sql", "GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA accounting TO astronomy_user;"))])
E("shop/data/valkey", "datastore", "valkey-cart", "shop/data", "The cache that holds shopping carts.",
  ["valkey"], [C("compose.yaml", "# Valkey used by Cart service", until="image: ${VALKEY_IMAGE}")],
  n=[("rule", "Only the cart service uses it.", C("compose.yaml", "# Valkey used by Cart service")),
     ("how", "Its log is written to a shared volume so the collector can tail it for out-of-memory lines.",
      C("compose.yaml", "exec valkey-server --logfile /data/valkey.log"))])
KF = "shop/data/kafka"
E(KF, "datastore", "kafka", "shop/data", "A single Kafka broker in KRaft mode that carries placed orders to their consumers.",
  ["kafka"], ["src/kafka"],
  n=[("why", "It decouples checkout from accounting and fraud detection: an order is done before either has seen it.",
      C("src/kafka/README.md", "This is used as a message queue service to connect the checkout service with")),
     ("how", "Topics are created on first use, so nothing declares the orders topic ahead of time.",
      C("src/kafka/Dockerfile", "ENV KAFKA_AUTO_CREATE_TOPICS_ENABLE=true"))])
E(KF + "/orders", "table", "orders topic", KF, "Each message is one OrderResult protobuf, with trace context in its headers.",
  ["kafka"], [C(".env", "KAFKA_TOPIC=orders")],
  n=[("how", "Two consumer groups read it independently: accounting and fraud-detection.",
      C("src/fraud-detection/src/main/kotlin/frauddetection/main.kt", 'const val groupID = "fraud-detection"'))])

# ---------------------------------------------------------------- flags
E("shop/flags/flagd", "external_service", "flagd", "shop/flags", "The OpenFeature flag daemon every service asks before it decides whether to misbehave.",
  ["flagd", "openfeature"], [C("compose.yaml", "# Flagd, feature flagging service", until='"file:./etc/flagd/demo.flagd.json"')],
  origin="external",
  n=[("how", "It is the stock flagd image started against a file: it watches demo.flagd.json and serves evaluations over gRPC and OFREP.",
      C("compose.yaml", '"file:./etc/flagd/demo.flagd.json"')),
     ("how", "The browser reaches it too, through the proxy's /flagservice route.",
      C("src/frontend/pages/_app.tsx", "* We connect to flagd through the envoy proxy, straight from the browser,"))])
E("shop/flags/flag-file", "datastore", "demo.flagd.json", "shop/flags", "The 22 failure flags, their variants and which one is on.",
  ["json"], ["src/flagd"],
  n=[("how", "Every flag ships off. Changing defaultVariant in this file is the whole act of turning a failure on.",
      C("src/flagd/demo.flagd.json", '"paymentFailure": {')),
     ("risk", "The file is bind-mounted from the checkout, so toggling a flag in the UI changes a tracked file in the working tree.",
      C("compose.yaml", "- ./src/flagd:/etc/flagd"))])
FU = "shop/flags/flagd-ui"
E(FU, "package", "flagd-ui", "shop/flags", "A Phoenix LiveView app for switching flags by hand or on a schedule.",
  ["elixir", "phoenix", "liveview"], ["src/flagd-ui"],
  n=[("why", "flagd has no UI of its own, and editing JSON by hand mid-demo is error prone.",
      C("src/flagd-ui/README.md", "This application provides a user interface for configuring the feature"))])
E(FU + "/web", "interface", "Flag UI /feature", FU, "The dashboard, advanced JSON editor and scheduler pages, plus a small read and write API.",
  ["elixir", "phoenix"], ["src/flagd-ui/lib/flagd_ui_web", "src/flagd-ui/lib/flagd_ui_web.ex", "src/flagd-ui/assets"],
  n=[("when", "An operator opens /feature on the proxy, or a script posts to /feature/api/write.",
      C("src/flagd-ui/lib/flagd_ui_web/router.ex", 'post "/write", FeatureController, :write'))])
E(FU + "/storage", "module", "Storage", FU, "A GenServer that owns the flag file: reads it once, then serialises every write.",
  ["elixir"], ["src/flagd-ui/lib/flagd_ui/storage.ex", "src/flagd-ui/lib/flagd_ui", "src/flagd-ui/lib/flagd_ui.ex",
               "src/flagd-ui/config", "src/flagd-ui/mix.exs", "src/flagd-ui/rel", "src/flagd-ui/priv", "src/flagd-ui/Dockerfile", "src/flagd-ui/.*"],
  n=[("rule", "Writes go to a temporary file and are renamed into place, so flagd never reads half a file.",
      C("src/flagd-ui/lib/flagd_ui/storage.ex", "# rename/2 is atomic on the same filesystem, plain File.write!/2 is not."))])
E(FU + "/scheduler", "module", "Scheduler", FU, "Turns chosen flags on for an interval and back off again, on repeat.",
  ["elixir"], ["src/flagd-ui/lib/flagd_ui/scheduler.ex"],
  n=[("when", "Runs once an operator starts a schedule, then fires on its own timers until stopped.",
      C("src/flagd-ui/lib/flagd_ui/scheduler.ex", "def start_schedule(server \\\\ Scheduler, config),")),
     ("how", "Each revert message carries an epoch, so a timer left over from a stopped schedule is ignored.",
      C("src/flagd-ui/lib/flagd_ui/scheduler.ex", "def handle_info({:revert, epoch, flag}, %{running: true, epoch: epoch} = state) do"))])
E(FU + "/tests", "package", "flagd-ui tests", FU, "ExUnit tests for storage, the scheduler, controllers and LiveViews.",
  ["elixir", "exunit"], ["src/flagd-ui/test"], tags=["tests"],
  n=[("how", "storage_test and scheduler_test cover the two GenServers.", C("src/flagd-ui/test/flagd_ui/storage_test.exs", "defmodule"))])

# ---------------------------------------------------------------- AI
AI = "shop/ai"
E(AI + "/chatbot", "package", "chatbot", AI, "A Gradio chat page that forwards each message to the agent.",
  ["python", "gradio"], ["src/chatbot"],
  n=[("why", "It keeps the browser UI apart from the agent, so the agent can also be driven by the load generator.",
      C("src/chatbot/README.md", "interface and forwards user messages to the Agent service."))])
E(AI + "/agent", "package", "agent", AI, "A LangGraph ReAct agent behind POST /prompt that answers by calling shop tools.",
  ["python", "fastapi", "langgraph"], ["src/agent"],
  n=[("why", "It demonstrates GenAI telemetry: every model call and tool call becomes a span.",
      C("src/agent/README.md", "through a LangGraph ReAct agent, and uses either built-in shop tools or")),
     ("risk", "aiRunawayAgent tells the model to keep calling tools until it hits the recursion limit.",
      C("src/agent/src/agents/agents.py", 'runaway_iterations = get_int_feature_flag("aiRunawayAgent")')),
     ("how", "With MCP_ENABLED it lists its tools from the MCP server. Otherwise it uses the same functions built in.",
      C("src/agent/src/agents/agents.py", 'mcp_enabled = os.getenv("MCP_ENABLED", "False") == "True"', nth=1)),
     ("how", "Recorded model replies in fixtures/ let the agent be tested without a live model.", None)])
E(AI + "/mcp", "package", "mcp", AI, "A FastMCP server that offers the shop tools over the Model Context Protocol.",
  ["python", "fastmcp"], ["src/mcp"],
  n=[("why", "It shows tools served over a protocol boundary, where the agent's built-in tools run in process.",
      C("src/mcp/README.md", "The MCP service exposes the OpenTelemetry Astronomy Shop demo's tools over the"))])
E(AI + "/tools", "module", "shared tools.py", AI, "Eleven shop actions as functions: list products, add to cart, check out and so on.",
  ["python", "httpx"], ["src/shared"],
  n=[("how", "One file is copied into both the agent and the MCP image at build time, so the two can never drift apart.",
      C("src/agent/Dockerfile", "COPY src/shared/tools.py src/agents")),
     ("how", "Every tool is a plain HTTP call to the shop's /api routes: the assistant has no back door.",
      C("src/shared/tools.py", 'BASE_URL = os.getenv("APPLICATION_ENDPOINT", "localhost:8080")'))])
E(AI + "/llm", "external_service", "LLM endpoint", AI, "Any OpenAI-compatible chat model, named by LLM_BASE_URL.",
  ["openai api"], None, origin="external",
  n=[("risk", "aiSlowResponse delays every model reply by five or ten seconds.",
      C("src/agent/src/agents/llm.py", 'delay_ms = get_int_feature_flag("aiSlowResponse")', nth=1))])

# ---------------------------------------------------------------- telemetry
TE = "shop/telemetry"
OC = TE + "/collector"
E(OC, "package", "otel-collector", TE, "Collector configuration in layers: base, full, observability and extras.",
  ["opentelemetry collector", "yaml"], ["src/otel-collector"],
  n=[("why", "Services only know one address. Where telemetry ends up is decided here, not in any service.",
      C(".env", "OTEL_EXPORTER_OTLP_ENDPOINT=http://${OTEL_COLLECTOR_HOST}:${OTEL_COLLECTOR_PORT_HTTP}")),
     ("how", "Besides receiving OTLP it scrapes Valkey, PostgreSQL, nginx, Docker and the host for metrics.",
      C("src/otel-collector/otelcol-config.yml",
        "receivers: [docker_stats, http_check/frontend-proxy, host_metrics, nginx, otlp, redis, postgresql, prometheus/ad, span_metrics]")),
     ("rule", "Spans pass a redaction step before export, so card numbers and emails do not reach a backend.",
      C("src/otel-collector/otelcol-config.yml", "transform/redact_sensitive_data:", nth=1)),
     ("how", "To send telemetry anywhere else, add an exporter in otelcol-config-extras.yml: the file is merged last.",
      C("compose.extras.yaml", "# Then add your exporter config to src/otel-collector/otelcol-config-extras.yml."))],
  layout={"importance": 1})
E(OC + "/otlp", "interface", "OTLP :4317 / :4318", OC, "Where every service, the proxy and the browser send traces, metrics and logs.",
  ["otlp"], [C("src/otel-collector/otelcol-config.yml", "endpoint: ${env:OTEL_COLLECTOR_HOST}:${env:OTEL_COLLECTOR_PORT_GRPC}")],
  n=[("when", "Continuously: each SDK batches and exports every few seconds while the stack runs.", None)])
E(TE + "/jaeger", "datastore", "jaeger", TE, "Stores and shows traces.", ["jaeger"], ["src/jaeger"],
  n=[("when", "Present only with compose.observability.yaml.", C("compose.observability.yaml", "# Jaeger"))])
E(TE + "/prometheus", "datastore", "prometheus", TE, "Stores metrics, received over OTLP rather than scraped.", ["prometheus"], ["src/prometheus"],
  n=[("how", "The collector pushes to Prometheus's OTLP endpoint. Prometheus scrapes nothing itself.",
      C("src/otel-collector/otelcol-config-observability.yml", 'endpoint: "http://prometheus:9090/api/v1/otlp"'))])
E(TE + "/opensearch", "datastore", "opensearch", TE, "Stores logs.", ["opensearch"], ["src/opensearch"],
  n=[("how", "Logs land in indices named otel-logs*, which the trace-based tests count.", C("test/telemetry/conftest.py", "/otel-logs*/_count"))])
E(TE + "/grafana", "package", "grafana", TE, "Provisioned datasources, twelve dashboards and alert rules.",
  ["grafana"], ["src/grafana"],
  n=[("how", "Datasources link signals to each other: a metric exemplar opens its trace in Jaeger, a trace opens its logs.",
      C("src/grafana/provisioning/datasources/default.yaml", "urlDisplayLabel: View in Jaeger UI"))])
E(TE + "/opamp", "package", "opamp-server", TE, "The reference OpAMP server, built from upstream, that agents report their status to.",
  ["go", "opamp"], ["src/opamp-server"],
  n=[("why", "It shows remote agent management: the collector, cart and chatbot each connect as managed agents.",
      C("src/opamp-server/README.md", "The OpenTelemetry Collector connects to this service through the Collector"))])
E(TE + "/schema", "artifact", "telemetry-schema", TE, "A Weaver registry defining every custom attribute and metric the demo may emit.",
  ["yaml", "weaver"], ["telemetry-schema"],
  n=[("rule", "Define a new attribute or metric here before using it in code. The schema is the single source of truth.",
      C("AGENTS.md", "Define any genuinely new attribute or metric in the registry before using it")),
     ("rule", "Demo attributes use the demo. prefix. app. is reserved for client-side instrumentation.",
      C("AGENTS.md", "Use the `demo.` prefix for demo specific attributes.")),
     ("rule", "Prefer an upstream semantic convention attribute over a demo one when it exists.",
      C("AGENTS.md", "Prefer an upstream semantic convention attribute over a demo specific one"))])
E(TE + "/docs", "package", "telemetry-docs", TE, "Builds the schema into a documentation site and serves it at /telemetry.",
  ["mkdocs", "weaver", "nginx"], ["src/telemetry-docs"],
  n=[("why", "People read rendered pages, not registry YAML.",
      C("src/telemetry-docs/README.md", "documents all custom attributes and metrics used across the OpenTelemetry Demo"))])

# ---------------------------------------------------------------- contract and build
E("shop/proto", "artifact", "demo.proto", P, "The one gRPC contract: ten services and every message they exchange.",
  ["protobuf"], ["pb"],
  n=[("why", "One file shared by every language keeps ten services agreeing on the wire format.",
      C("pb/demo.proto", "service CartService {")),
     ("when", "Editing it is the start of a change: stubs for Go and TypeScript must be regenerated and committed.",
      C("Makefile", 'did you forget to run "make docker-generate-protobuf"?')),
     ("risk", "Go and TypeScript stubs are committed. C#, Java, C++ and Node build theirs at image build time, so a stale stub only shows in two languages.",
      None)],
  layout={"importance": 1})
BU = "shop/build"
E(BU + "/make", "module", "Makefile", BU, "The front panel: start, stop, build, test, lint and generate.",
  ["make"], ["Makefile"],
  n=[("when", "A person runs make start, make start-minimal or make start-agentic to bring a stack up.", C("Makefile", "start-minimal:")),
     ("how", "Each start target layers a different set of compose files: minimal, full with observability, profiling or agentic.",
      C("Makefile", "start-agentic:"))])
E(BU + "/compose", "package", "compose files", BU, "Seven compose files that layer into stacks, plus the .env that names every port and image.",
  ["docker compose"], ["compose*.yaml", ".env", ".env.override", "otel-config.yml", "buildkitd.toml", ".dockerignore"], tags=["tooling"],
  n=[("how", "compose.yaml is the minimal shop. full adds Kafka and its consumers, observability adds the backends, agent adds the assistant.",
      C("compose.full.yaml", "# Patch checkout to add Kafka dependency in full mode")),
     ("how", "compose.extras.yaml is left empty for forks: add a vendor backend there without touching the base files.",
      C("compose.extras.yaml", "# Then add your exporter config to src/otel-collector/otelcol-config-extras.yml."))])
E(BU + "/images", "artifact", "container images", BU, "One image per service, published as ghcr.io/open-telemetry/demo:<version>-<service>.",
  ["oci"], [C(".env", "IMAGE_NAME=ghcr.io/open-telemetry/demo")],
  n=[("how", "A stack run from a checkout pulls these unless make build has built local ones.", C("Makefile", "build:", nth=1))])
E(BU + "/ci", "package", "GitHub workflows", BU, "Nineteen workflows: checks, image builds, trace-based tests, releases and repository hygiene.",
  ["github actions"], [".github"], tags=["ci"],
  n=[("when", "Every pull request and every push to main.", C(".github/workflows/checks.yml", "pull_request:")),
     ("how", "The trace-based tests wait for a maintainer's approval before running on a contributor's pull request.",
      C(".github/workflows/run-telemetry-tests.yml", '"$REVIEW_STATE" == "approved"'))])
E(BU + "/tools", "package", "scripts and tools", BU, "Protobuf generation scripts, image-change detection and repository lint tooling.",
  ["shell", "python", "go"],
  ["internal", "docker-gen-proto.sh", "ide-gen-proto.sh", "package.json", ".chloggen", ".yamllint", ".yamlignore",
   ".markdownlint.yaml", ".licenserc.json", ".gitattributes", ".gitignore"], tags=["tooling"],
  n=[("how", "docker-gen-proto.sh runs protoc in containers, so nobody needs the toolchains installed.",
      C("docker-gen-proto.sh", "gen_proto_ts frontend"))])
E(BU + "/trace-tests", "package", "telemetry tests", BU, "pytest suites that start from the backends and assert each service sent the right signals.",
  ["python", "pytest"], ["test/telemetry"], tags=["tests"],
  n=[("why", "The product here is telemetry, so the tests check traces, metrics and logs in the backends, not HTTP responses.",
      C("test/telemetry/README.md", "- Sanity-check that each service sends expected telemetry to the")),
     ("how", "A warm-up probe places a real order first and waits until every backend has data.",
      C("test/telemetry/conftest.py", "def _drive_checkout(session, product_id):"))])

# ---------------------------------------------------------------- repository
repo = {"id": "shop", "kind": "repository", "name": "OpenTelemetry Demo",
        "summary": "The Astronomy Shop: a small web shop built as many services in many languages, to show OpenTelemetry at work.",
        "tech": ["docker compose", "opentelemetry", "grpc", "kafka", "postgresql"],
        "source": [S("README.md"), S("AGENTS.md")],
        "links": [{"kind": "docs", "url": "https://opentelemetry.io/docs/demo/", "label": "Demo documentation"}]}
notes.append({"id": "shop", "notes": [
    {"aspect": "why", "text": "It exists as a realistic system to demonstrate instrumentation, for vendors to build on, and for OpenTelemetry contributors to test against.",
     "evidence": [C("README.md", "- Provide a realistic example of a distributed system that can be used to")]},
    {"aspect": "rule", "text": "Avoid code comments unless one is truly needed: a regex, or a workaround tied to a tracked issue.",
     "evidence": [C("AGENTS.md", "Avoid adding comments all over the code.")]},
    {"aspect": "rule", "text": "Rules for AI agents live in AGENTS.md. CLAUDE.md only imports it.",
     "evidence": [C("CLAUDE.md", "@AGENTS.md")]},
    {"aspect": "rule", "text": "Disclose AI help in a commit with an Assisted-by trailer.",
     "evidence": [C("AGENTS.md", "should be disclosed through an Assisted-by: commit message trailer.")]},
]})

# ---------------------------------------------------------------- write
src = json.loads((WORK / "fragments" / "00-sources.json").read_text())
s = src["sources"][0]
s["name"] = "OpenTelemetry Demo"
s["ignore"] = ["*.md", "**/*.md", "LICENSE", "**/*.lock", "**/package-lock.json", "**/packages.lock.json", "**/gradle.lockfile",
               "**/go.sum", "**/requirements.txt", "**/gradle/wrapper/**", "**/gradlew", "**/gradlew.bat",
               "**/*.png", "**/*.jpg", "**/*.svg", "**/*.ico", "**/*.ttf", "src/agent/fixtures/**",
               "src/grafana/provisioning/dashboards/demo/*.json", "src/currency/build/**"]
s["depth"] = "package"
s["commands"] = [
    {"does": "run", "cmd": "make start", "note": "Full stack with Kafka, Jaeger, Prometheus, OpenSearch and Grafana. Shop at http://localhost:8080"},
    {"does": "run", "cmd": "make start-minimal", "note": "The shop and collector only."},
    {"does": "build", "cmd": "make build"},
    {"does": "test", "cmd": "make run-telemetry-tests"},
    {"does": "lint", "cmd": "make check"},
    {"does": "setup", "cmd": "make install-tools"},
]
s["needs"] = ["docker", "docker compose v2", "make"]
(WORK / "fragments" / "00-sources.json").write_text(json.dumps(src, indent=1) + "\n")

write("05-system.json", entities=[repo])
half = [e for e in ents if not e["id"].startswith(("shop/services", "shop/data"))]
rest = [e for e in ents if e["id"].startswith(("shop/services", "shop/data"))]
write("10-shop.entities.json", entities=[e for e in half if not e["id"].startswith(("shop/telemetry", "shop/build", "shop/ai", "shop/flags"))])
write("11-shop.entities-services.json", entities=rest)
write("12-shop.entities-platform.json", entities=[e for e in half if e["id"].startswith(("shop/telemetry", "shop/build", "shop/ai", "shop/flags"))])
write("40-shop.notes.json", entities=notes[: len(notes) // 2])
write("41-shop.notes.json", entities=notes[len(notes) // 2:])
done()
