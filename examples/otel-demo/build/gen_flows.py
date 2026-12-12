"""Phases 4, 6, 6b, 7b and the runtime names of phase 8: flows, groups, forks, stories, service names."""
from lib import C, done, lim, write

SV, FE, AI, TE, BU = "shop/services", "shop/edge/frontend", "shop/ai", "shop/telemetry", "shop/build"
ENVOY = "src/frontend-proxy/envoy.tmpl.yaml"
CO = "src/checkout/main.go"
PCM = "src/product-catalog/main.go"
LG = "src/load-generator/locustfile.py"
flows = []


def st(at, caption, via=None, ev=None, **kw):
    s = {"at": at, "caption": lim("caption", caption, at)}
    if via:
        s["via"] = "shop/" + via
    if ev:
        s["evidence"] = [ev] if isinstance(ev, dict) else ev
    if "carries" in kw:
        lim("carries", kw["carries"], at)
    s.update(kw)
    return s


def F(id, name, trigger, summary, steps, **kw):
    flows.append({"id": "shop/" + id, "name": lim("name", name, id), "trigger": trigger, "summary": lim("summary", summary, id), "steps": steps, **kw})


def door(caption):
    return [st("shop/edge/front-door", caption, "shopper-opens-shop"),
            st("shop/edge/proxy", "Envoy starts the trace and picks a route by path prefix.", "front-door-to-proxy", C(ENVOY, "stat_prefix: ingress_http"))]


API = FE + "/api"
GW = FE + "/rpc-gateways"

F("shop-opens", "A shopper opens the shop", "A shopper loads http://localhost:8080/.",
  "From the first request to a page of products priced in the shopper's currency.",
  door("The page request reaches Envoy on port 8080.") + [
      st(FE + "/pages", "Next.js serves the home page.", "proxy-routes-frontend", C(ENVOY, "route: { cluster: frontend }")),
      st(FE + "/ui", "The page mounts its providers and product list.", "pages-use-ui"),
      st(FE + "/client-gateway", "The browser fetches /api/products with the chosen currency.", "ui-uses-client-gateway",
         C("src/frontend/pages/index.tsx", "queryFn: () => ApiGateway.listProducts(selectedCurrency),")),
      st(API, "The products route asks for the whole catalogue.", "client-gateway-calls-api",
         C("src/frontend/pages/api/products/index.ts", "await ProductCatalogService.listProducts(currencyCode as string);")),
      st(GW, "ListProducts goes out over gRPC.", "api-uses-rpc-gateways", C("src/frontend/gateways/rpc/ProductCatalog.gateway.ts", "client.listProducts(")),
      st(SV + "/product-catalog/main", "The handler runs one query for every product.", "gateway-calls-catalog",
         C(PCM, "func (p *productCatalog) ListProducts(ctx context.Context, req *pb.Empty) (*pb.ListProductsResponse, error) {")),
      st("shop/data/postgres/products", "Rows come back from catalog.products.", "catalog-reads-products", C(PCM, "// Query all products with categories"),
         carries="the product list"),
      st(SV + "/currency", "Each price is converted, one call per product.", "gateway-calls-currency",
         C("src/frontend/services/ProductCatalog.service.ts", "? await CurrencyGateway.convert(price, currencyCode)"),
         condition="Only when the shopper's currency is not USD."),
  ])

F("product-viewed", "A product is viewed", "The browser asks GET /api/products/{id}.",
  "One product, read from the database, with a failure switch on the way.",
  [st(API, "The product route receives the id.", None, C("src/frontend/gateways/Api.gateway.ts", "url: `${basePath}/products/${productId}`,")),
   st(GW, "GetProduct goes out over gRPC.", "api-uses-rpc-gateways", C("src/frontend/gateways/rpc/ProductCatalog.gateway.ts", "client.getProduct(")),
   st(SV + "/product-catalog/main", "The handler checks the failure flag for this product id, then queries.", "gateway-calls-catalog",
      C(PCM, "// GetProduct will fail on a specific product when feature flag is enabled")),
   st("shop/data/postgres/products", "One row is read by id.", "catalog-reads-products", C(PCM, "// Query single product by ID"), carries="one product")])

F("recommendations-listed", "Recommendations are listed", "The product page asks GET /api/recommendations.",
  "Other products to show, minus the ones already on screen.",
  [st(API, "The recommendations route receives the product ids on screen.", None,
      C("src/frontend/pages/api/recommendations.ts", "await RecommendationsGateway.listRecommendations(")),
   st(GW, "ListRecommendations goes out over gRPC.", "api-uses-rpc-gateways", C("src/frontend/gateways/rpc/Recommendations.gateway.ts", "client.listRecommendations(")),
   st(SV + "/recommendation", "The service reads the cache flag, then takes product ids from cache or catalogue.", "gateway-calls-recommendation",
      C("src/recommendation/src/main/java/oteldemo/recommendation/RecommendationService.java", "public void listRecommendations(")),
   st(SV + "/product-catalog/main", "On a cache miss the whole catalogue is listed.", "recommendation-calls-catalog",
      C("src/recommendation/src/main/java/oteldemo/recommendation/RecommendationService.java", ".listProducts(Empty.getDefaultInstance()).getProductsList().stream()"),
      condition="Only on a cache miss."),
   st("shop/data/postgres/products", "The product rows are read.", "catalog-reads-products", carries="product ids")])

F("ads-shown", "Ads are shown", "The product page asks GET /api/data with the product's categories.",
  "Ads chosen by category, through a service with three switchable JVM faults.",
  [st(API, "The data route receives the context keys.", None, C("src/frontend/pages/api/data.ts", "await AdGateway.listAds(")),
   st(GW, "GetAds goes out over gRPC.", "api-uses-rpc-gateways", C("src/frontend/gateways/rpc/Ad.gateway.ts", "client.getAds(")),
   st(SV + "/ad", "Ads are picked by category, or at random with no category.", "gateway-calls-ad",
      C("src/ad/src/main/java/oteldemo/AdService.java", "public void getAds(AdRequest req, StreamObserver<AdResponse> responseObserver) {"), carries="two ads"),
   st("shop/flags/flagd", "adFailure, adHighCpu and adManualGc are evaluated for the request.", "ad-reads-flags",
      C("src/ad/src/main/java/oteldemo/AdService.java", "cpuload.execute(ffClient.getBooleanValue(AD_HIGH_CPU_FEATURE_FLAG, false, evaluationContext));"))])

F("item-added", "An item is added to the cart", "A shopper presses Add To Cart: POST /api/cart.",
  "From the button to a hash in Valkey that expires in an hour.",
  [st(API, "The cart route receives the item and the session id.", None, C("src/frontend/pages/api/cart.ts", "await CartGateway.addItem(userId, item!);")),
   st(GW, "AddItem goes out over gRPC, then GetCart for the new total.", "api-uses-rpc-gateways", C("src/frontend/gateways/rpc/Cart.gateway.ts", "client.addItem(")),
   st(SV + "/cart/service", "The handler passes the item to the store.", "gateway-calls-cart",
      C("src/cart/src/services/CartService.cs", "await _cartStore.AddItemAsync(request.UserId, request.Item.ProductId, request.Item.Quantity);")),
   st(SV + "/cart/store", "The cart is read, changed and serialised again.", "cart-service-uses-store",
      C("src/cart/src/cartstore/ValkeyCartStore.cs", "await db.HashGetAsync(userId, CartFieldName);", nth=1)),
   st("shop/data/valkey", "The cart is written back and its 60 minute expiry renewed.", "cart-writes-valkey",
      C("src/cart/src/cartstore/ValkeyCartStore.cs", "await db.HashSetAsync(userId, [new HashEntry(CartFieldName, cart.ToByteArray())]);"), carries="the cart as protobuf")])

F("shipping-previewed", "A shipping cost is previewed", "The cart page asks GET /api/shipping.",
  "A quote from Rust, priced in PHP, converted in C++.",
  [st(API, "The shipping route receives the items and address.", None, C("src/frontend/pages/api/shipping.ts", "await ShippingGateway.getShippingCost(")),
   st(GW, "The quote request is posted as JSON, not gRPC.", "api-uses-rpc-gateways",
      C("src/frontend/gateways/http/Shipping.gateway.ts", "const response = await fetch(`${SHIPPING_ADDR}/get-quote`, {")),
   st(SV + "/shipping", "The get-quote handler counts the items.", "gateway-calls-shipping", C("src/shipping/src/shipping_service.rs", '#[post("/get-quote")]')),
   st(SV + "/quote", "The quote service prices the shipment by item count.", "shipping-calls-quote", C("src/quote/app/routes.php", "$quote = round($costPerItem * $numberOfItems, 2);"),
      carries="a cost in USD"),
   st(SV + "/currency", "The cost is converted to the shopper's currency.", "gateway-calls-currency",
      C("src/frontend/pages/api/shipping.ts", "await CurrencyGateway.convert(costUsd!, currencyCode as string);"))])

order_steps = door("POST /api/checkout reaches Envoy.") + [
    st(API, "The checkout route forwards the order.", "proxy-routes-frontend", C("src/frontend/pages/api/checkout.ts", "placeOrderResponse = await CheckoutGateway.placeOrder(orderData);")),
    st(GW, "PlaceOrder goes out over gRPC.", "api-uses-rpc-gateways", C("src/frontend/gateways/rpc/Checkout.gateway.ts", "client.placeOrder("),
       carries="address, card and session id"),
    st(SV + "/checkout/main", "PlaceOrder starts and gives the order an id.", "gateway-calls-checkout", C(CO, "orderID, err := uuid.NewUUID()")),
    st(SV + "/cart/service", "The shopper's cart is fetched.", "checkout-calls-cart", C(CO, "func (cs *checkout) getUserCart(ctx context.Context, userID string) ([]*pb.CartItem, error) {")),
    st(SV + "/product-catalog/main", "Each item's price is looked up.", "checkout-calls-catalog",
       C(CO, "func (cs *checkout) prepOrderItems(ctx context.Context, items []*pb.CartItem, userCurrency string) ([]*pb.OrderItem, error) {")),
    st(SV + "/currency", "Prices are converted to the shopper's currency.", "checkout-calls-currency",
       C(CO, "func (cs *checkout) convertCurrency(ctx context.Context, from *pb.Money, toCurrency string) (*pb.Money, error) {")),
    st(SV + "/shipping", "A shipping quote is requested.", "checkout-calls-shipping", C(CO, 'cs.shippingSvcAddr+"/get-quote"')),
    st(SV + "/quote", "The quote service prices the shipment.", "shipping-calls-quote", C("src/shipping/src/shipping_service/quote.rs", '"/getquote"')),
    st(SV + "/payment/charge", "The card is validated and a transaction id returned.", "checkout-calls-payment",
       C(CO, "txID, err := cs.chargeCard(ctx, total, req.CreditCard)"), carries="card details and the total"),
    st(SV + "/shipping", "The order is shipped and gets a tracking id.", "checkout-calls-shipping", C(CO, 'cs.shippingSvcAddr+"/ship-order"'), carries="a tracking id"),
    st(SV + "/cart/service", "The cart is emptied. A failure here is ignored.", "checkout-calls-cart", C(CO, "_ = cs.emptyUserCart(ctx, req.UserId)")),
    st(SV + "/email", "A confirmation email is rendered and logged.", "checkout-calls-email", C(CO, 'cs.emailSvcAddr+"/send_order_confirmation"')),
    st(SV + "/checkout/kafka", "The order result is handed to the Kafka producer.", "checkout-uses-kafka", C(CO, "cs.sendToPostProcessor(ctx, orderResult)"),
       condition="Only when KAFKA_ADDR is set: the full stack."),
    st("shop/data/kafka/orders", "The order lands on the orders topic and the request returns.", "checkout-publishes-order",
       C(CO, "case cs.KafkaProducerClient.Input() <- &msg:"), carries="OrderResult protobuf"),
]
F("order-placed", "An order is placed", "A shopper submits the checkout form.",
  "The longest path in the shop: one request through nine services and onto Kafka.", order_steps)
charge_step = next(i for i, s in enumerate(order_steps) if s["at"].endswith("/payment/charge")) + 1

F("payment-declined", "A payment is declined", "The payment service refuses the charge.",
  "What the shopper sees when paymentFailure is on or the card is bad.",
  [st(SV + "/checkout/main", "The charge error stops the order before anything ships.", "checkout-calls-payment",
      C(CO, 'return nil, status.Errorf(codes.Internal, "failed to charge card: %+v", err)')),
   st(GW, "The gRPC error travels back to the frontend.", "gateway-calls-checkout"),
   st(API, "The route recognises a declined card and answers 422 PAYMENT_FAILED.", "api-uses-rpc-gateways",
      C("src/frontend/pages/api/checkout.ts", "code: 'PAYMENT_FAILED',"))],
  forks={"flow": "shop/order-placed", "after": charge_step, "when": "The charge fails."})

F("order-accounted", "An order is recorded", "A new message appears on the orders topic.",
  "The only place an order is stored for good.",
  [st(SV + "/accounting/consumer", "The background consumer polls Kafka.", None, C("src/accounting/Consumer.cs", "var consumeResult = _consumer.Consume(stoppingToken);")),
   st("shop/data/kafka/orders", "The next order message is taken from the topic.", "accounting-reads-orders", C("src/accounting/Consumer.cs", "_consumer.Subscribe(TopicName);"),
      carries="OrderResult protobuf"),
   st("shop/data/postgres/order", "The order row is added.", "accounting-writes-order", C("src/accounting/Consumer.cs", "dbContext.Add(orderEntity);")),
   st("shop/data/postgres/orderitem", "One row per order line is added.", "accounting-writes-orderitem", C("src/accounting/Consumer.cs", "dbContext.Add(orderItem);")),
   st("shop/data/postgres/shipping", "The shipping row is added and all three are saved together.", "accounting-writes-shipping", C("src/accounting/Consumer.cs", "dbContext.SaveChanges();"))])

FM = "src/fraud-detection/src/main/kotlin/frauddetection/main.kt"
F("order-screened", "An order is screened", "A new message appears on the orders topic.",
  "The second consumer: metrics per order, and two ways to fall behind.",
  [st(SV + "/fraud-detection/main", "The consumer polls the orders topic.", None, C(FM, "subscribe(listOf(topic))", nth=1)),
   st("shop/data/kafka/orders", "A batch of order messages is taken.", "fraud-reads-orders", C(FM, "val orders = OrderResult.parseFrom(record.value())"), carries="OrderResult protobuf"),
   st("shop/flags/flagd", "kafkaQueueProblems and kafkaConsumerDead decide whether it sleeps or leaves the group.", "fraud-reads-flags",
      C(FM, "val intValue = client.getIntegerValue(ff, 0)")),
   st(TE + "/collector/otlp", "Order and sales metrics leave for the collector.", "services-export-otlp",
      C(FM, "val orderMetrics = OrderMetrics(GlobalOpenTelemetry.get())"), carries="demo.business.orders")])

F("flag-switched", "A failure flag is switched on", "An operator picks a variant on the /feature dashboard.",
  "From a click in the UI to a service that starts failing.",
  [st("shop/flags/flagd-ui/web", "The dashboard receives the flag and the chosen variant.", "operator-opens-flag-ui",
      C("src/flagd-ui/lib/flagd_ui_web/live/dashboard.ex", "GenServer.cast(Storage, {:write, target, variant})")),
   st("shop/flags/flagd-ui/storage", "Storage changes the flag's default variant in memory.", "flag-ui-uses-storage",
      C("src/flagd-ui/lib/flagd_ui/storage.ex", "def handle_cast({:write, flag_name, flag_value}, state) do")),
   st("shop/flags/flag-file", "The whole file is rewritten through a temporary file and a rename.", "storage-writes-file",
      C("src/flagd-ui/lib/flagd_ui/storage.ex", "File.rename!(tmp_path, @file_path)"), carries="the flag file"),
   st("shop/flags/flagd", "flagd sees the file change and reloads its flags.", "flagd-reads-file", C("compose.yaml", '"file:./etc/flagd/demo.flagd.json"')),
   st(SV + "/payment/charge", "The next charge evaluates paymentFailure and may now fail.", "payment-reads-flags",
      C("src/payment/charge.js", 'await OpenFeature.getClient().getNumberValue("paymentFailure", 0);'))])

SC = "src/flagd-ui/lib/flagd_ui/scheduler.ex"
F("flags-scheduled", "Flags flip on a schedule", "A schedule started on /feature/scheduler reaches its next interval.",
  "Faults that come and go by themselves, for unattended demos.",
  [st("shop/flags/flagd-ui/scheduler", "The interval timer fires and the scheduler picks its flags.", None,
      C(SC, "def handle_info({:begin_interval, epoch}, %{running: true, epoch: epoch} = state) do")),
   st("shop/flags/flagd-ui/storage", "Each chosen flag is switched on, and a revert timer is set.", "scheduler-uses-storage",
      C(SC, "revert_timer = Process.send_after(self(), {:revert, epoch, flag}, duration_ms)")),
   st("shop/flags/flag-file", "The file is rewritten with the flag on.", "storage-writes-file"),
   st("shop/flags/flagd", "flagd reloads. Services see the fault until the revert timer turns it off.", "flagd-reads-file")])

F("load-generated", "Simulated shoppers shop", "The load generator starts with the stack and never stops.",
  "Where the demo's background traffic comes from.",
  [st("shop/edge/load-generator", "Each Locust user waits 1 to 10 seconds, then picks a weighted task.", None, C(LG, "wait_time = between(1, 10)")),
   st("shop/edge/front-door", "The task calls the shop through the proxy, like a browser would.", "loadgen-calls-shop", C(LG, 'self.client.get("/api/cart")'),
      carries="baggage synthetic_request=true"),
   st("shop/edge/proxy", "Envoy routes it to the frontend.", "front-door-to-proxy"),
   st(API, "The same /api routes a real shopper uses do the work.", "proxy-routes-frontend"),
   st(AI + "/agent", "One task posts a question straight to the agent.", "loadgen-calls-agent", C(LG, 'f"http://{agent_endpoint}:{agent_port}/prompt",'),
      condition="Only in the agentic stack.")])

AG = "src/agent/src/agents/agents.py"
F("assistant-asked", "The assistant is asked", "A shopper types a question into the chat at /chatbot.",
  "A question becomes model calls and tool calls, and the tools use the public API.",
  door("The chat request reaches Envoy.") + [
      st(AI + "/chatbot", "The Gradio page takes the message and history.", "proxy-routes-chatbot",
         C("src/chatbot/src/chat_interface/chat_interface.py", "def chat_with_agent(self, message, history, request: gr.Request):")),
      st(AI + "/agent", "The message is posted to /prompt and a ReAct agent is built for it.", "chatbot-calls-agent", C(AG, 'self.app.post("/prompt")(self.handle_prompt)')),
      st(AI + "/llm", "The model decides whether to answer or call a tool.", "agent-calls-llm", C(AG, "result = await agent.ainvoke(")),
      st(AI + "/mcp", "The chosen tool is invoked over MCP.", "agent-calls-mcp", C(AG, "return await self.mcp_server.list_tools()"),
         condition="Only when MCP_ENABLED is True. Otherwise the tool runs inside the agent."),
      st(AI + "/tools", "The tool function builds an HTTP request.", "mcp-uses-tools", C("src/mcp/src/mcp_server/astronomy_shop_mcp_server.py", 'self.mcp.tool("add_to_cart")(tools.add_to_cart)')),
      st(API, "The shop API is called exactly as a browser would call it.", "tools-call-api", C("src/shared/tools.py", 'url = f"http://{BASE_URL}/api/checkout"')),
  ])

OCC = "src/otel-collector/otelcol-config.yml"
OBS = "src/otel-collector/otelcol-config-observability.yml"
F("telemetry-exported", "Telemetry reaches the backends", "A service's SDK exports a batch of spans, metrics or logs.",
  "The path every signal takes, and where sensitive data is removed.",
  [st(TE + "/collector/otlp", "The batch arrives over OTLP.", "services-export-otlp", C(OCC, "endpoint: ${env:OTEL_COLLECTOR_HOST}:${env:OTEL_COLLECTOR_PORT_HTTP}")),
   st(TE + "/collector", "Spans are sanitised and redacted, and span metrics are derived from them.", "otlp-feeds-collector",
      C(OCC, "processors: [resource_detection, memory_limiter, transform/sanitize_spans, gen_ai_normalizer, transform/redact_sensitive_data, redaction]")),
   st(TE + "/jaeger", "Traces are sent to Jaeger.", "collector-writes-jaeger", C(OBS, 'endpoint: "jaeger:4317"'), carries="traces",
      condition="Only with the observability stack."),
   st(TE + "/prometheus", "Metrics are pushed to Prometheus.", "collector-writes-prometheus", C(OBS, 'endpoint: "http://prometheus:9090/api/v1/otlp"'), carries="metrics"),
   st(TE + "/opensearch", "Logs are indexed in OpenSearch.", "collector-writes-opensearch", C(OBS, 'endpoint: "http://opensearch:9200"'), carries="logs"),
   st(TE + "/grafana", "Dashboards query all three and link them to each other.", "grafana-reads-prometheus",
      C("src/grafana/provisioning/datasources/default.yaml", "url: http://prometheus:9090"))])

VP = "src/cart/src/cartstore/ValkeyMemoryPressure.cs"
F("valkey-pressured", "Valkey is pushed out of memory", "The cart's background loop finds valkeyMemoryPressure switched on.",
  "A fault applied to the datastore itself, then lifted when the flag goes off.",
  [st(SV + "/cart/pressure", "The loop wakes and asks the store to reconcile.", None,
      C("src/cart/src/services/ValkeyMemoryPressureService.cs", "protected override async Task ExecuteAsync(CancellationToken stoppingToken)")),
   st(SV + "/cart/store", "The store reads the flag and compares it with what it last applied.", "cart-pressure-uses-store",
      C("src/cart/src/cartstore/ValkeyCartStore.cs", "await ValkeyMemoryPressure.ReconcileAsync(")),
   st("shop/flags/flagd", "valkeyMemoryPressure is evaluated.", "cart-store-reads-flags"),
   st("shop/data/valkey", "maxmemory is set just under current use with no eviction, so cart writes fail.", "cart-writes-valkey",
      C(VP, 'var setPolicy = transaction.ExecuteAsync("CONFIG", "SET", "maxmemory-policy", "noeviction");'))])

F("mobile-shops", "A mobile shopper browses", "Someone opens the React Native app.",
  "The app is a second client of the same API.",
  [st("shop/edge/mobile", "The products tab loads.", "mobile-shopper-uses-app", C("src/react-native-app/gateways/Api.gateway.ts", "url: `${basePath}/products`,")),
   st("shop/edge/front-door", "The request goes to the proxy on the developer's machine.", "mobile-calls-api",
      C("src/react-native-app/utils/Localhost.ts", "// The Android emulator has a special loopback for localhost")),
   st("shop/edge/proxy", "Envoy routes it to the frontend.", "front-door-to-proxy"),
   st(API, "The same /api routes answer.", "proxy-routes-frontend")])

F("stack-started", "The stack is started", "An operator runs make start.",
  "From one command to a shop on port 8080.",
  [st(BU + "/make", "The start target picks its compose files.", "operator-runs-make", C("Makefile", "DOCKER_COMPOSE_FILES_FULL=$(DOCKER_COMPOSE_FILES_CORE) -f compose.full.yaml")),
   st(BU + "/compose", "docker compose merges the files into one stack.", "make-runs-compose", C("compose.full.yaml", "# Patch checkout to add Kafka dependency in full mode")),
   st(BU + "/images", "Images are pulled from ghcr.io, or built locally first.", "compose-consumes-images", C(".env", "IMAGE_NAME=ghcr.io/open-telemetry/demo")),
   st("shop/edge/front-door", "Envoy starts last, once the frontend and the tools it routes to are healthy.", "compose-starts-front-door",
      C("compose.yaml", "# Frontend Proxy (Envoy)"))])

CK = ".github/workflows/checks.yml"
F("pr-checked", "A pull request is checked", "A contributor opens or updates a pull request.",
  "Lint, schema check, image builds, then tests that read real telemetry.",
  [st(BU + "/ci", "The checks workflow starts.", "contributor-opens-pr", C(CK, "pull_request:")),
   st(TE + "/schema", "Weaver checks the telemetry registry.", "ci-checks-schema", C(CK, "weaver-check:", nth=1)),
   st(BU + "/images", "Images are built for the services the change touches.", "ci-builds-images", C(".github/workflows/build-images.yml", "/.github/workflows/component-build-images.yml")),
   st(BU + "/make", "Once a maintainer approves, CI starts the full stack.", "ci-runs-make", C(".github/workflows/run-telemetry-tests.yml", '"$REVIEW_STATE" == "approved"')),
   st(BU + "/trace-tests", "The pytest container runs against the live stack.", "make-runs-trace-tests", C("Makefile", "run-telemetry-tests: start")),
   st(TE + "/jaeger", "Tests read back traces and assert each service sent what it should.", "trace-tests-read-jaeger",
      C("test/telemetry/conftest.py", 'f"{jaeger_url}/jaeger/ui/api/v3/traces",'))])

F("contract-changed", "The contract is changed", "A contributor edits pb/demo.proto.",
  "One file changes and generated code in three places has to follow.",
  [st("shop/proto", "A message or RPC is added to demo.proto.", "contributor-edits-proto"),
   st(BU + "/tools", "make docker-generate-protobuf runs protoc in containers.", "tools-consume-proto", C("docker-gen-proto.sh", "gen_proto_go checkout")),
   st(SV + "/checkout/genproto", "Go stubs for checkout are rewritten.", "tools-generate-checkout-stubs"),
   st(SV + "/product-catalog/generated", "Go stubs for the catalogue are rewritten.", "tools-generate-catalog-stubs", C("docker-gen-proto.sh", "gen_proto_go product-catalog")),
   st(FE + "/protos", "TypeScript types for the frontend are rewritten.", "tools-generate-frontend-stubs", C("docker-gen-proto.sh", "gen_proto_ts frontend"))])

write("30-shop.flows-shopping.json", flows=flows[:8])
write("31-shop.flows-platform.json", flows=flows[8:])

# entry points
tags = [{"id": i, "tags": ["entry-point"]} for i in [
    "shop/edge/mobile", "shop/edge/load-generator", SV + "/accounting/consumer", SV + "/fraud-detection/main", SV + "/cart/pressure",
    "shop/flags/flagd-ui/scheduler", BU + "/make", BU + "/ci", "shop/proto"]]
write("32-shop.entry-points.json", entities=tags)

# ---------------------------------------------------------------- groups (phase 6)
groups = []


def G(id, kind, name, members, summary, **kw):
    groups.append({"id": id, "kind": kind, "name": name, "members": members, "summary": summary, **kw})


for name, members in {
    "ad": [SV + "/ad"], "cart": [SV + "/cart"], "checkout": [SV + "/checkout"], "currency": [SV + "/currency"], "email": [SV + "/email"],
    "payment": [SV + "/payment"], "product-catalog": [SV + "/product-catalog"], "quote": [SV + "/quote"], "recommendation": [SV + "/recommendation"],
    "shipping": [SV + "/shipping"], "accounting": [SV + "/accounting"], "fraud-detection": [SV + "/fraud-detection"],
    "frontend": [FE + "/api", FE + "/rpc-gateways"], "frontend-proxy": ["shop/edge/proxy", "shop/edge/front-door"],
    "image-provider": ["shop/edge/image-provider"], "load-generator": ["shop/edge/load-generator"],
    "flagd": ["shop/flags/flagd"], "flagd-ui": ["shop/flags/flagd-ui"], "astronomy-db": ["shop/data/postgres"], "valkey-cart": ["shop/data/valkey"],
    "kafka": ["shop/data/kafka"], "otel-collector": [TE + "/collector"], "jaeger": [TE + "/jaeger"], "prometheus": [TE + "/prometheus"],
    "opensearch": [TE + "/opensearch"], "grafana": [TE + "/grafana"], "opamp-server": [TE + "/opamp"], "telemetry-docs": [TE + "/docs"],
    "agent": [AI + "/agent"], "mcp": [AI + "/mcp"], "chatbot": [AI + "/chatbot"],
}.items():
    G(f"container/shop-{name}", "container", name, members, f"The {name} compose service.")
G("process/shop-browser", "process", "the shopper's browser", [FE + "/pages", FE + "/ui", FE + "/client-gateway"],
  "Frontend code that runs in the browser and reports as frontend-web.")
G("network/shop-default", "network", "opentelemetry-demo network", ["shop/edge", SV, "shop/data", "shop/flags", AI, TE],
  "One compose network: every container reaches every other by service name.",
  notes=[{"aspect": "rule", "text": "Only the proxy publishes a port to the host by default. Everything else is reached through it.",
          "evidence": [C("compose.yaml", "# Frontend Proxy (Envoy)")]}])
G("domain/shop-minimal", "domain", "Stack: minimal", ["shop/edge", SV + "/ad", SV + "/cart", SV + "/checkout", SV + "/currency", SV + "/email", SV + "/payment",
  SV + "/product-catalog", SV + "/quote", SV + "/recommendation", SV + "/shipping", "shop/data/postgres", "shop/data/valkey", "shop/flags", TE + "/collector", TE + "/docs"],
  "What compose.yaml alone runs: the shop, flags and a collector that only prints.",
  notes=[{"aspect": "how", "text": "make start-minimal runs only this.", "evidence": [C("Makefile", "start-minimal:")]}])
G("domain/shop-full", "domain", "Stack: full adds", [SV + "/accounting", SV + "/fraud-detection", "shop/data/kafka"],
  "compose.full.yaml adds Kafka and the two services that consume orders from it.",
  notes=[{"aspect": "how", "text": "The same file also patches checkout with KAFKA_ADDR, which is what makes it publish.",
          "evidence": [C("compose.full.yaml", "# Patch checkout to add Kafka dependency in full mode")]}])
G("domain/shop-observability", "domain", "Stack: observability adds", [TE + "/jaeger", TE + "/prometheus", TE + "/opensearch", TE + "/grafana", TE + "/opamp"],
  "compose.observability.yaml adds the backends and patches the collector to export to them.")
G("domain/shop-agentic", "domain", "Stack: agentic adds", [AI + "/agent", AI + "/mcp", AI + "/chatbot"],
  "compose.agent.yaml adds the assistant and tells the load generator to use it.")
G("domain/shop-ordering", "domain", "Ordering", [SV + "/checkout", SV + "/payment", SV + "/shipping", SV + "/quote", SV + "/email", SV + "/cart",
  "shop/data/kafka", SV + "/accounting", SV + "/fraud-detection", "shop/data/postgres/order", "shop/data/postgres/orderitem", "shop/data/postgres/shipping"],
  "Everything an order touches from the cart to the ledger.")
G("domain/shop-catalogue", "domain", "Catalogue", [SV + "/product-catalog", SV + "/recommendation", SV + "/ad", SV + "/currency", "shop/edge/image-provider",
  "shop/data/postgres/products"], "What is for sale and how it is shown.")
G("domain/shop-failure-injection", "domain", "Failure injection", ["shop/flags", SV + "/ad/problems", SV + "/cart/pressure", "shop/edge/load-generator"],
  "The code and data that exist only to break things on demand.")
write("50-shop.groups.json", groups=groups)

# ---------------------------------------------------------------- stories (phase 7b)
def fl(id, caption=None, **kw):
    b = {"kind": "flow", "flow": "shop/" + id}
    if caption:
        b["caption"] = lim("caption", caption, id)
    b.update(kw)
    return b


def mo(caption, at=None):
    b = {"kind": "moment", "caption": lim("caption", caption, "moment")}
    if at:
        b["at"] = at
    return b


after_order = {"kind": "choice", "branches": [
    {"when": "the charge goes through, in the full stack", "beats": [{"kind": "together", "tracks": [
        {"label": "accounting", "beats": [fl("order-accounted")]},
        {"label": "fraud detection", "beats": [fl("order-screened")]}]}]},
    {"when": "the card is declined", "beats": [fl("payment-declined"), mo("The shopper sees a card error and can try again.", FE + "/pages")]},
], "notes": [{"aspect": "when", "text": "Both consumers only exist in the full stack. In the minimal stack an order ends when PlaceOrder returns.",
              "evidence": [C("compose.full.yaml", "# Kafka used by Checkout, Accounting, and Fraud Detection services")]}]}

stories = [
    {"id": "shop/shopper-buys", "name": "A shopper buys a telescope", "actor": "A shopper",
     "summary": "From the home page to an order in the ledger, or a declined card.",
     "beats": [
         fl("shop-opens"),
         {"kind": "repeat", "label": "per product looked at", "times": 3, "beats": [
             mo("The shopper clicks a product card.", FE + "/pages"),
             fl("product-viewed"),
             {"kind": "together", "tracks": [
                 {"label": "recommendations", "beats": [fl("recommendations-listed")]},
                 {"label": "ads", "beats": [fl("ads-shown")]}]},
             {"kind": "choice", "branches": [
                 {"when": "they want it", "beats": [fl("item-added")]},
                 {"when": "otherwise", "beats": []}]}]},
         fl("shipping-previewed", "The cart page shows what shipping will cost."),
         mo("The shopper fills in an address and a card number."),
         fl("order-placed"),
         after_order]},
    {"id": "shop/shopper-asks-assistant", "name": "A shopper lets the assistant shop", "actor": "A shopper",
     "summary": "A chat message turns into the same API calls a browser makes.",
     "beats": [
         mo("The shopper opens /chatbot and asks for a telescope under 100 dollars.", AI + "/chatbot"),
         fl("assistant-asked"),
         {"kind": "repeat", "label": "per tool the model calls", "beats": [
             {"kind": "choice", "branches": [
                 {"when": "it looks a product up", "beats": [fl("product-viewed")]},
                 {"when": "it adds to the cart", "beats": [fl("item-added")]},
                 {"when": "it checks out", "beats": [fl("order-placed")]}]}],
          "notes": [{"aspect": "how", "text": "The agent loops until the model stops asking for tools, or the recursion limit is reached.",
                     "evidence": [C("src/agent/src/agents/agents.py", 'runaway_iterations = get_int_feature_flag("aiRunawayAgent")')]}]},
         mo("The answer appears in the chat.", AI + "/chatbot")]},
    {"id": "shop/mobile-shopper-orders", "name": "A mobile shopper orders from the app", "actor": "A mobile shopper",
     "summary": "The same shop from a phone.",
     "beats": [fl("mobile-shops"), fl("item-added", "A product is added from the app."), mo("The shopper opens the cart tab and fills in the form."),
               fl("order-placed")]},
    {"id": "shop/operator-runs-drill", "name": "An operator runs a failure drill", "actor": "A demo operator",
     "summary": "Start the stack, let traffic flow, break something, and find it in the telemetry.",
     "beats": [
         fl("stack-started"),
         {"kind": "together", "tracks": [
             {"label": "simulated shoppers", "beats": [{"kind": "repeat", "label": "every few seconds, for ever", "beats": [fl("load-generated")]}]},
             {"label": "every service", "beats": [{"kind": "repeat", "label": "every export interval", "beats": [fl("telemetry-exported")]}]}]},
         mo("The operator opens /feature to choose a fault.", "shop/flags/flagd-ui/web"),
         {"kind": "choice", "branches": [
             {"when": "they switch a flag by hand", "beats": [fl("flag-switched")]},
             {"when": "they start a schedule", "beats": [fl("flags-scheduled")]}]},
         {"kind": "choice", "branches": [
             {"when": "the flag is paymentFailure", "beats": [fl("payment-declined", "Checkouts start failing.")]},
             {"when": "the flag is valkeyMemoryPressure", "beats": [fl("valkey-pressured")]},
             {"when": "another flag", "beats": []}]},
         mo("The operator watches the error rate rise in Grafana and opens a failing trace in Jaeger.", TE + "/grafana")]},
    {"id": "shop/contributor-changes-contract", "name": "A contributor changes the contract", "actor": "A contributor",
     "summary": "A change to demo.proto, from the edit to green checks.",
     "beats": [fl("contract-changed"), mo("The contributor commits the regenerated code and opens a pull request."), fl("pr-checked")]},
]
write("85-shop.stories.json", stories=stories)

# ---------------------------------------------------------------- runtime names (phase 8)
svc = {
    SV + "/ad": "ad", SV + "/cart": "cart", SV + "/checkout": "checkout", SV + "/currency": "currency", SV + "/email": "email", SV + "/payment": "payment",
    SV + "/product-catalog": "product-catalog", SV + "/quote": "quote", SV + "/recommendation": "recommendation", SV + "/shipping": "shipping",
    SV + "/accounting": "accounting", SV + "/fraud-detection": "fraud-detection", FE: "frontend", FE + "/pages": "frontend-web", "shop/edge/proxy": "frontend-proxy",
    "shop/edge/image-provider": "image-provider", "shop/edge/load-generator": "load-generator", "shop/flags/flagd": "flagd", "shop/flags/flagd-ui": "flagd-ui",
    "shop/data/kafka": "kafka", TE + "/docs": "telemetry-docs", AI + "/agent": "agent", AI + "/mcp": "mcp", AI + "/chatbot": "chatbot",
}
rt = {k: {"service": v} for k, v in svc.items()}
# gRPC span names are <proto package>.<Service>/<Method>: pb/demo.proto declares package oteldemo and these services.
for ent, service in {SV + "/cart/service": "CartService", SV + "/checkout/main": "CheckoutService", SV + "/product-catalog/main": "ProductCatalogService",
                     SV + "/payment/charge": "PaymentService", SV + "/currency": "CurrencyService", SV + "/ad": "AdService",
                     SV + "/recommendation": "RecommendationService"}.items():
    C("pb/demo.proto", "service " + service + " {")
    rt.setdefault(ent, {})["spans"] = ["oteldemo." + service + "/*"]
rt[SV + "/currency"]["spans"].append("Currency/*")  # src/currency/src/server.cpp names its spans by hand
C("src/currency/src/server.cpp", 'std::string span_name = "Currency/GetSupportedCurrencies";')
# HTTP routes read in the code (see the links and flows that cite them)
rt[FE + "/api"] = {"routes": ["GET /api/cart", "POST /api/cart", "DELETE /api/cart", "POST /api/checkout", "GET /api/currency", "GET /api/data",
                               "GET /api/products", "GET /api/products/{productId}", "GET /api/recommendations", "GET /api/shipping"]}
rt[SV + "/shipping"]["routes"] = ["POST /get-quote", "POST /ship-order"]
rt[SV + "/quote"]["routes"] = ["POST /getquote"]
rt[SV + "/email"]["routes"] = ["POST /send_order_confirmation"]
rt[AI + "/agent"]["routes"] = ["POST /prompt"]
write("91-shop.runtime-services.json", entities=[{"id": k, "runtime": v} for k, v in rt.items()])
done()
