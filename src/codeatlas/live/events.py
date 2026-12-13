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
