"""The one shape every adapter produces, whatever stack the data came from."""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any, Literal

Kind = Literal["span", "log", "error", "metric"]

#: Log levels in order. Adapters map their own names onto these.
LEVELS = ("trace", "debug", "info", "warn", "error", "fatal")


def level_of(text: str | int | None) -> str:
    """Normalise a level name or an OpenTelemetry severity number."""
    if isinstance(text, int):
        # OTel severity numbers: 1-4 trace, 5-8 debug, 9-12 info, 13-16 warn, 17-20 error, 21-24
        # fatal.
        return LEVELS[min(5, max(0, (text - 1) // 4))] if text > 0 else "info"
    word = (text or "info").strip().lower()
    if word.startswith("warn"):
        return "warn"
    if word in ("err", "error", "exception", "severe"):
        return "error"
    if word in ("crit", "critical", "fatal", "panic", "emergency", "alert"):
        return "fatal"
    if word in ("dbg", "debug", "verbose"):
        return "debug"
    if word in ("trace", "trc", "finest"):
        return "trace"
    return "info"


#: Attributes that say how many bytes a call carried: what was sent, then what came back.
#: Current OpenTelemetry names first, the older ones after.
SIZE_KEYS: tuple[tuple[str, ...], tuple[str, ...]] = (
    (
        "http.request.body.size",
        "http.request_content_length",
        "messaging.message.body.size",
        "messaging.message.payload_size_bytes",
        "rpc.request.body.size",
    ),
    (
        "http.response.body.size",
        "http.response_content_length",
        "rpc.response.body.size",
    ),
)


def payload_bytes(event: Event) -> int | None:
    """Bytes a span says it carried, request plus response, or None when it does not say."""
    total: float | None = None
    for keys in SIZE_KEYS:
        for key in keys:
            value = event.attrs.get(key)
            if isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0:
                total = (total or 0) + value
                break
    return None if total is None else int(total)


@dataclass
class Frame:
    """One stack frame: the most precise address an error has."""

    file: str | None = None
    function: str | None = None
    module: str | None = None
    line: int | None = None
    in_app: bool = True


@dataclass
class Event:
    """A span, a log line, an error or a metric sample.

    ``attrs`` holds the signal's own attributes and ``resource`` the attributes
    of the process that sent it (``service.name`` and friends). Both use
    OpenTelemetry names where there is one, so the resolver reads one dialect.
    """

    kind: Kind
    #: Seconds since the epoch, when it happened (a span's start).
    time: float = field(default_factory=time.time)
    #: Span name, logger name, error type or metric name.
    name: str = ""
    resource: dict[str, Any] = field(default_factory=dict)
    attrs: dict[str, Any] = field(default_factory=dict)
    #: Spans: how long it took.
    duration_ms: float | None = None
    #: Spans: whether it failed. Logs: level is at least error.
    error: bool = False
    trace_id: str | None = None
    span_id: str | None = None
    parent_id: str | None = None
    #: Logs: the message. Errors: the error's message.
    body: str | None = None
    #: Logs: trace, debug, info, warn, error or fatal.
    level: str | None = None
    #: Errors: stack frames, innermost last as Sentry and Python print them.
    frames: list[Frame] = field(default_factory=list)
    #: Metrics: the sample.
    value: float | None = None
    #: Which configured source sent it.
    source: str = ""
    #: Spans: server, client, internal, producer or consumer.
    span_kind: str | None = None

    @property
    def service(self) -> str | None:
        value = self.resource.get("service.name") or self.attrs.get("service.name")
        return str(value) if value else None

    def get(self, key: str) -> Any:
        """An attribute from the signal, else from the resource."""
        if key in self.attrs:
            return self.attrs[key]
        return self.resource.get(key)


# -- what a call was for: the part of a thing it used, and whether it changed anything -------

#: Attributes that name the way into a thing a call used, most telling first: an RPC method, an
#: AI operation, a route template. A thing's parts on the map (a header's lanes, a jack's ports)
#: light by these.
PART_KEYS = (
    "rpc.method",
    "gen_ai.operation.name",
    "http.route",
    "url.template",
    "db.collection.name",
    "messaging.destination.name",
)
#: Where a call went when no template says: the path, or the full URL.
URL_KEYS = ("url.path", "http.target", "url.full", "http.url")
#: Operation words that change what a store holds. Matched on the first word, upper case.
WRITE_OPS = frozenset({
    "INSERT", "UPDATE", "DELETE", "UPSERT", "MERGE", "REPLACE", "CREATE", "DROP", "ALTER",
    "TRUNCATE", "SET", "MSET", "HSET", "HMSET", "SETEX", "DEL", "HDEL", "INCR", "INCRBY", "DECR",
    "EXPIRE", "LPUSH", "RPUSH", "LPOP", "RPOP", "SADD", "SREM", "ZADD", "ZREM", "XADD", "PUT",
    "PUTITEM", "UPDATEITEM", "DELETEITEM", "BATCHWRITEITEM", "INSERTONE", "INSERTMANY",
    "UPDATEONE", "UPDATEMANY", "DELETEONE", "DELETEMANY", "BULKWRITE", "FINDANDMODIFY",
})  # fmt: skip
#: Messaging operations that put something on a queue or topic.
SEND_OPS = frozenset({"publish", "send", "create"})
#: Most parts kept per thing. Past it, calls count under "*" (everything else).
MAX_PARTS = 16
OTHER_PART = "*"


def _first_segment(url: str) -> str | None:
    """``https://api.x.com/v1/charges?a=1`` gives ``/v1``: the first step of the path."""
    path = url.split("?", 1)[0].split("#", 1)[0]
    if "://" in path:
        path = "/" + path.split("://", 1)[1].partition("/")[2]
    steps = [s for s in path.split("/") if s]
    return f"/{steps[0]}" if steps else None


def part_key(event: Event) -> str | None:
    """Which way into a thing a call used, as a short stable name, or None when it does not say.

    An RPC is named by its service and method, an AI call by its operation, an HTTP call by its
    route template. A client call with only a URL is named by the first step of its path, which
    keeps the number of names small: ``/v1``, not every id after it.
    """
    for key in PART_KEYS:
        value = event.get(key)
        if value:
            if key == "rpc.method" and event.get("rpc.service"):
                return f"{event.get('rpc.service')}/{value}"
            return str(value)
    if event.span_kind in ("client", "producer"):
        for key in URL_KEYS:
            value = event.get(key)
            if value:
                return _first_segment(str(value))
    return None


def is_write(event: Event) -> bool:
    """Whether a call changed what a store holds: a write, an insert, a message sent."""
    op = event.get("messaging.operation.type") or event.get("messaging.operation")
    if op and str(op).lower() in SEND_OPS:
        return True
    if event.span_kind == "producer":
        return True
    op = event.get("db.operation.name") or event.get("db.operation")
    if not op and (event.get("db.system.name") or event.get("db.system")):
        op = event.name  # Database spans are named after the operation: "INSERT shop.orders".
    if not op:
        return False
    word = str(op).strip().split(" ", 1)[0].upper()
    return word in WRITE_OPS


#: Span attributes that count the tokens an AI call used, the current names first.
TOKEN_KEYS: tuple[tuple[str, ...], tuple[str, ...]] = (
    ("gen_ai.usage.input_tokens", "gen_ai.usage.prompt_tokens"),
    ("gen_ai.usage.output_tokens", "gen_ai.usage.completion_tokens"),
)


def tokens_of(event: Event) -> tuple[float, float] | None:
    """``(input, output)`` tokens an AI call says it used, or None when it says nothing."""
    out: list[float] = []
    for keys in TOKEN_KEYS:
        found = 0.0
        for key in keys:
            value = event.attrs.get(key)
            if isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0:
                found = float(value)
                break
        out.append(found)
    return None if not any(out) else (out[0], out[1])


#: What a client call says about where it went, most precise first.
PEER_KEYS = ("server.address", "net.peer.name", "peer.service", "rpc.service")


def peer_of(event: Event) -> str | None:
    """The host (or named service) a client call went to."""
    for key in PEER_KEYS:
        value = event.get(key)
        if value:
            return str(value)
    for key in ("url.full", "http.url"):
        value = event.get(key)
        if value and "://" in str(value):
            host = str(value).split("://", 1)[1].split("/", 1)[0].rsplit("@", 1)[-1]
            return host.split(":", 1)[0] or None
    return None
