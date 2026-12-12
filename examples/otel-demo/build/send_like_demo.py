"""Send OTLP/JSON shaped like the demo's services to a CodeAtlas receiver, to test placement.

Not a recording: service names come from the compose files, span names from the
instrumentation each service uses (gRPC: package.Service/Method, HTTP: METHOD route).
    python send_like_demo.py http://127.0.0.1:4318
"""
import json
import os
import sys
import time
import urllib.request

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:4318"
# (service, span name, kind 2=server 3=client 4=producer 5=consumer, attributes, parent index)
TRACE = [
    ("load-generator", "POST", 3, {"http.request.method": "POST"}, None),
    ("frontend-proxy", "ingress", 2, {"http.request.method": "POST"}, 0),
    ("frontend", "POST /api/checkout", 2, {"http.route": "/api/checkout", "http.request.method": "POST"}, 1),
    ("frontend", "grpc.oteldemo.CheckoutService/PlaceOrder", 3, {"rpc.service": "oteldemo.CheckoutService"}, 2),
    ("checkout", "oteldemo.CheckoutService/PlaceOrder", 2, {"rpc.system": "grpc", "app.user.id": "u1", "app.user.email": "someone@example.com"}, 3),
    ("cart", "oteldemo.CartService/GetCart", 2, {"rpc.system": "grpc"}, 4),
    ("cart", "HGET", 3, {"db.system": "redis"}, 5),
    ("product-catalog", "oteldemo.ProductCatalogService/GetProduct", 2, {"rpc.system": "grpc"}, 4),
    ("product-catalog", "SELECT catalog.products", 3, {"db.system.name": "postgresql"}, 7),
    ("currency", "Currency/Convert", 2, {"rpc.system": "grpc"}, 4),
    ("shipping", "POST /get-quote", 2, {"http.route": "/get-quote"}, 4),
    ("quote", "POST /getquote", 2, {"http.route": "/getquote"}, 10),
    ("payment", "oteldemo.PaymentService/Charge", 2, {"rpc.system": "grpc"}, 4),
    ("payment", "charge", 1, {"app.payment.card_type": "visa", "note": "card 4432-8015-6152-0454"}, 12),
    ("shipping", "POST /ship-order", 2, {"http.route": "/ship-order"}, 4),
    ("email", "POST /send_order_confirmation", 2, {"http.route": "/send_order_confirmation"}, 4),
    ("checkout", "orders publish", 4, {"messaging.system": "kafka", "messaging.destination.name": "orders"}, 4),
    ("accounting", "orders process", 5, {"messaging.system": "kafka", "messaging.destination.name": "orders"}, 16),
    ("accounting", "INSERT accounting.order", 3, {"db.system": "postgresql"}, 17),
    ("fraud-detection", "orders process", 5, {"messaging.system": "kafka", "messaging.destination.name": "orders"}, 16),
    ("flagd", "flagd.evaluation.v1.Service/ResolveBoolean", 2, {"rpc.system": "grpc"}, 12),
    ("ad", "oteldemo.AdService/GetAds", 2, {"rpc.system": "grpc"}, 2),
    ("recommendation", "oteldemo.RecommendationService/ListRecommendations", 2, {"rpc.system": "grpc"}, 2),
    ("image-provider", "GET /images/*", 2, {}, 1),
    ("frontend-web", "documentLoad", 1, {}, None),
    ("checkout", "grpc.health.v1.Health/Check", 2, {}, None),
    ("flagd-ui", "GET /feature", 2, {"http.route": "/feature"}, 1),
    ("agent", "POST /prompt", 2, {"http.route": "/prompt"}, 1),
]

def attrs(d):
    return [{"key": k, "value": {"stringValue": str(v)}} for k, v in d.items()]

for _ in range(int(sys.argv[2]) if len(sys.argv) > 2 else 5):
    trace = os.urandom(16).hex()
    ids = [os.urandom(8).hex() for _ in TRACE]
    now = time.time_ns()
    by_service = {}
    for i, (svc, name, kind, at, parent) in enumerate(TRACE):
        span = {"traceId": trace, "spanId": ids[i], "name": name, "kind": kind,
                "startTimeUnixNano": str(now + i * 2_000_000), "endTimeUnixNano": str(now + i * 2_000_000 + 5_000_000),
                "attributes": attrs(at), "status": {}}
        if parent is not None:
            span["parentSpanId"] = ids[parent]
        by_service.setdefault(svc, []).append(span)
    body = {"resourceSpans": [{"resource": {"attributes": attrs({"service.name": svc, "service.namespace": "opentelemetry-demo"})},
                               "scopeSpans": [{"scope": {"name": "demo-shaped"}, "spans": spans}]}
                              for svc, spans in by_service.items()]}
    req = urllib.request.Request(base + "/v1/traces", json.dumps(body).encode(), {"Content-Type": "application/json"})
    urllib.request.urlopen(req).read()
    time.sleep(0.2)
print("sent")
