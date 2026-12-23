"""OTLP, the OpenTelemetry wire format, turned into Events.

OTLP/HTTP sends ``ExportTraceServiceRequest`` (and the logs and metrics ones)
to ``/v1/traces``, ``/v1/logs`` and ``/v1/metrics``, as JSON or protobuf. JSON
needs nothing. Protobuf needs the ``opentelemetry-proto`` package
(the ``live-otlp`` extra); without it a protobuf request is
refused with a message saying so, and SDKs can be switched to JSON with
``OTEL_EXPORTER_OTLP_PROTOCOL=http/json``.
"""

from __future__ import annotations

import base64
import binascii
import gzip
import json
import re
import zlib
from collections.abc import Iterator
from typing import Any

from .. import WHEEL_URL
from .events import Event, Frame, level_of

SPAN_KINDS = {0: None, 1: "internal", 2: "server", 3: "client", 4: "producer", 5: "consumer"}
_KIND_NAMES = {
    "SPAN_KIND_INTERNAL": 1,
    "SPAN_KIND_SERVER": 2,
    "SPAN_KIND_CLIENT": 3,
    "SPAN_KIND_PRODUCER": 4,
    "SPAN_KIND_CONSUMER": 5,
}

LIBRARY_HINTS = (
    "site-packages",
    "dist-packages",
    "node_modules",
    "/lib/python",
    "<frozen",
    "\\lib\\python",
    "/usr/lib/",
    "importlib",
)


class OtlpError(Exception):
    pass


def _g(d: dict[str, Any], camel: str, snake: str | None = None, default: Any = None) -> Any:
    if camel in d:
        return d[camel]
    if snake and snake in d:
        return d[snake]
    return default


def any_value(v: Any) -> Any:
    """An OTLP ``AnyValue`` as a plain Python value."""
    if not isinstance(v, dict):
        return v
    for key in ("stringValue", "string_value"):
        if key in v:
            return v[key]
    for key in ("intValue", "int_value"):
        if key in v:
            try:
                return int(v[key])
            except (TypeError, ValueError):
                return v[key]
    for key in ("doubleValue", "double_value"):
        if key in v:
            return float(v[key])
    for key in ("boolValue", "bool_value"):
        if key in v:
            return bool(v[key])
    for key in ("arrayValue", "array_value"):
        if key in v:
            return [any_value(x) for x in (v[key] or {}).get("values", [])]
    for key in ("kvlistValue", "kvlist_value"):
        if key in v:
            return attrs((v[key] or {}).get("values", []))
    for key in ("bytesValue", "bytes_value"):
        if key in v:
            return v[key]
    return None


def attrs(items: Any) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for item in items or []:
        if isinstance(item, dict) and "key" in item:
            out[str(item["key"])] = any_value(item.get("value"))
    return out


def ident(value: Any) -> str | None:
    """Trace and span ids: hex in OTLP/JSON, base64 from a protobuf-to-JSON mapping."""
    if not value:
        return None
    text = str(value)
    if re.fullmatch(r"[0-9a-fA-F]+", text) and len(text) in (16, 32):
        return text.lower()
    try:
        raw = base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError):
        return text.lower()
    if not raw.strip(b"\x00"):
        return None
    return raw.hex()


def nanos(value: Any) -> float:
    try:
        return int(value) / 1e9
    except (TypeError, ValueError):
        return 0.0


# -- stack traces ------------------------------------------------------------------------

_PY = re.compile(r'^\s*File "(?P<file>[^"]+)", line (?P<line>\d+), in (?P<func>\S+)')
_DOTNET = re.compile(r"^\s*at (?P<func>[^(]+)\([^)]*\)(?: in (?P<file>.+):line (?P<line>\d+))?")
_JAVA = re.compile(r"^\s*at (?P<func>[\w$.<>]+)\((?P<file>[^:)]+)(?::(?P<line>\d+))?\)")
_JS = re.compile(r"^\s*at (?:(?P<func>[^(]+) \()?(?P<file>[^()]+?):(?P<line>\d+):\d+\)?$")
_GO = re.compile(r"^\s*(?P<file>/[^:]+\.go):(?P<line>\d+)")


def in_app(path: str | None) -> bool:
    if not path:
        return False
    low = path.replace("\\", "/").lower()
    return not any(h.replace("\\", "/") in low for h in LIBRARY_HINTS)


def parse_stacktrace(text: str | None) -> list[Frame]:
    """Frames from a printed stack trace, innermost last, for Python, .NET, Java, JavaScript and "
    "Go."""
    if not text:
        return []
    lines = text.splitlines()
    frames: list[Frame] = []
    if any(_PY.match(line) for line in lines):
        for line in lines:
            m = _PY.match(line)
            if m:
                frames.append(Frame(m["file"], m["func"], None, int(m["line"]), in_app(m["file"])))
        return frames
    outer_first: list[Frame] = []
    for line in lines:
        m = _JS.match(line)
        if m is None and re.search(r"\.(java|kt|scala):\d+\)", line):
            m = _JAVA.match(line)
        if m is None:
            m = _DOTNET.match(line)
        if m is None:
            go = _GO.match(line)
            if go:
                outer_first.append(
                    Frame(go["file"], None, None, int(go["line"]), in_app(go["file"]))
                )
            continue
        func = (m.group("func") or "").strip() or None
        file = m.groupdict().get("file")
        line_no = m.groupdict().get("line")
        library = bool(func and re.match(r"^(System|Microsoft|java|javax|sun|jdk|kotlin)\.", func))
        outer_first.append(
            Frame(file, func, None, int(line_no) if line_no else None, in_app(file) and not library)
        )
    # .NET, Java, JS and Go print the innermost frame first.
    return list(reversed(outer_first)) if outer_first else frames


# -- decoding ----------------------------------------------------------------------------


def decode_body(
    body: bytes, content_type: str, encoding: str | None, signal: str
) -> dict[str, Any]:
    if encoding == "gzip":
        body = gzip.decompress(body)
    elif encoding == "deflate":
        body = zlib.decompress(body)
    kind = (content_type or "").split(";")[0].strip().lower()
    if kind in ("application/json", "") or body[:1] in (b"{", b"["):
        try:
            data = json.loads(body or b"{}")
        except json.JSONDecodeError as exc:
            raise OtlpError(f"not JSON: {exc}") from exc
        if not isinstance(data, dict):
            raise OtlpError("expected a JSON object")
        return data
    if kind in ("application/x-protobuf", "application/protobuf"):
        return _from_protobuf(body, signal)
    raise OtlpError(f"unsupported content type {content_type!r}")


def _from_protobuf(body: bytes, signal: str) -> dict[str, Any]:
    try:
        from google.protobuf.json_format import MessageToDict  # pyright: ignore
        from opentelemetry.proto.collector.logs.v1 import logs_service_pb2  # pyright: ignore[reportMissingImports]
        from opentelemetry.proto.collector.metrics.v1 import metrics_service_pb2  # pyright: ignore[reportMissingImports]
        from opentelemetry.proto.collector.trace.v1 import trace_service_pb2  # pyright: ignore[reportMissingImports]
    except ImportError as exc:
        raise OtlpError(
            "protobuf OTLP needs the opentelemetry-proto package "
            f"(uv tool install 'codeatlas[live-otlp] @ {WHEEL_URL}'), "
            "or set OTEL_EXPORTER_OTLP_PROTOCOL=http/json"
        ) from exc
    message = {
        "traces": trace_service_pb2.ExportTraceServiceRequest,
        "logs": logs_service_pb2.ExportLogsServiceRequest,
        "metrics": metrics_service_pb2.ExportMetricsServiceRequest,
    }[signal]()
    message.ParseFromString(body)
    return MessageToDict(message, use_integers_for_enums=True)


def _span_kind(value: Any) -> str | None:
    if isinstance(value, str):
        value = _KIND_NAMES.get(value, 0)
    return SPAN_KINDS.get(int(value or 0))


def spans(data: dict[str, Any], source: str = "otlp") -> Iterator[Event]:
    for rs in _g(data, "resourceSpans", "resource_spans", []) or []:
        resource = attrs((rs.get("resource") or {}).get("attributes"))
        for ss in _g(rs, "scopeSpans", "scope_spans", []) or []:
            scope = (ss.get("scope") or {}).get("name")
            for span in ss.get("spans") or []:
                start = nanos(_g(span, "startTimeUnixNano", "start_time_unix_nano"))
                end = nanos(_g(span, "endTimeUnixNano", "end_time_unix_nano"))
                status = span.get("status") or {}
                code = status.get("code", 0)
                failed = code in (2, "STATUS_CODE_ERROR")
                a = attrs(span.get("attributes"))
                if scope:
                    a.setdefault("otel.scope.name", scope)
                trace_id = ident(_g(span, "traceId", "trace_id"))
                span_id = ident(_g(span, "spanId", "span_id"))
                event = Event(
                    kind="span",
                    time=start,
                    name=str(span.get("name") or ""),
                    resource=resource,
                    attrs=a,
                    duration_ms=round(max(0.0, end - start) * 1000, 3) if end and start else None,
                    error=failed,
                    trace_id=trace_id,
                    span_id=span_id,
                    parent_id=ident(_g(span, "parentSpanId", "parent_span_id")),
                    body=status.get("message") or None,
                    source=source,
                    span_kind=_span_kind(span.get("kind")),
                )
                yield event
                for ev in span.get("events") or []:
                    if ev.get("name") != "exception":
                        continue
                    ea = attrs(ev.get("attributes"))
                    yield Event(
                        kind="error",
                        time=nanos(_g(ev, "timeUnixNano", "time_unix_nano")) or start,
                        name=str(ea.get("exception.type") or "Exception"),
                        resource=resource,
                        attrs={
                            **a,
                            **{k: v for k, v in ea.items() if not k.startswith("exception.")},
                        },
                        error=True,
                        trace_id=trace_id,
                        span_id=span_id,
                        body=str(ea.get("exception.message") or ""),
                        frames=parse_stacktrace(ea.get("exception.stacktrace")),
                        source=source,
                    )


def logs(data: dict[str, Any], source: str = "otlp") -> Iterator[Event]:
    for rl in _g(data, "resourceLogs", "resource_logs", []) or []:
        resource = attrs((rl.get("resource") or {}).get("attributes"))
        for sl in _g(rl, "scopeLogs", "scope_logs", []) or []:
            scope = (sl.get("scope") or {}).get("name")
            for rec in _g(sl, "logRecords", "log_records", []) or []:
                a = attrs(rec.get("attributes"))
                t = nanos(_g(rec, "timeUnixNano", "time_unix_nano")) or nanos(
                    _g(rec, "observedTimeUnixNano", "observed_time_unix_nano")
                )
                number = _g(rec, "severityNumber", "severity_number")
                text = _g(rec, "severityText", "severity_text")
                level = level_of(text) if text else level_of(int(number) if number else None)
                body = any_value(rec.get("body"))
                logger = a.get("logger.name") or scope
                trace_id = ident(_g(rec, "traceId", "trace_id"))
                event = Event(
                    kind="log",
                    time=t,
                    name=str(logger or ""),
                    resource=resource,
                    attrs=a,
                    error=level in ("error", "fatal"),
                    trace_id=trace_id,
                    span_id=ident(_g(rec, "spanId", "span_id")),
                    body=body
                    if isinstance(body, str)
                    else json.dumps(body)
                    if body is not None
                    else "",
                    level=level,
                    source=source,
                )
                yield event
                if a.get("exception.type") or a.get("exception.stacktrace"):
                    yield Event(
                        kind="error",
                        time=t,
                        name=str(a.get("exception.type") or "Exception"),
                        resource=resource,
                        attrs={k: v for k, v in a.items() if not k.startswith("exception.")},
                        error=True,
                        trace_id=trace_id,
                        body=str(a.get("exception.message") or event.body or ""),
                        frames=parse_stacktrace(a.get("exception.stacktrace")),
                        source=source,
                    )


def metrics(data: dict[str, Any], source: str = "otlp") -> Iterator[Event]:
    for rm in _g(data, "resourceMetrics", "resource_metrics", []) or []:
        resource = attrs((rm.get("resource") or {}).get("attributes"))
        for sm in _g(rm, "scopeMetrics", "scope_metrics", []) or []:
            for metric in sm.get("metrics") or []:
                name = str(metric.get("name") or "")
                unit = metric.get("unit") or None
                for shape in ("gauge", "sum", "histogram"):
                    body = metric.get(shape)
                    if not body:
                        continue
                    for point in _g(body, "dataPoints", "data_points", []) or []:
                        a = attrs(point.get("attributes"))
                        if unit:
                            a["unit"] = unit
                        if shape == "histogram":
                            count = float(point.get("count") or 0)
                            value = float(point.get("sum") or 0) / count if count else 0.0
                            a["count"] = count
                        else:
                            raw = _g(point, "asDouble", "as_double")
                            if raw is None:
                                raw = _g(point, "asInt", "as_int", 0)
                            value = float(raw)
                        yield Event(
                            kind="metric",
                            time=nanos(_g(point, "timeUnixNano", "time_unix_nano")),
                            name=name,
                            resource=resource,
                            attrs=a,
                            value=value,
                            source=source,
                        )


DECODERS = {"traces": spans, "logs": logs, "metrics": metrics}


def decode(
    signal: str, body: bytes, content_type: str, encoding: str | None = None, source: str = "otlp"
) -> list[Event]:
    if signal not in DECODERS:
        raise OtlpError(f"unknown signal {signal}")
    return list(DECODERS[signal](decode_body(body, content_type, encoding, signal), source))


# -- encoding, for the demo and tests ------------------------------------------------------


def kv(values: dict[str, Any]) -> list[dict[str, Any]]:
    out = []
    for key, value in values.items():
        if isinstance(value, bool):
            v: dict[str, Any] = {"boolValue": value}
        elif isinstance(value, int):
            v = {"intValue": str(value)}
        elif isinstance(value, float):
            v = {"doubleValue": value}
        else:
            v = {"stringValue": str(value)}
        out.append({"key": key, "value": v})
    return out


def encode(events: list[Event]) -> dict[str, dict[str, Any]]:
    """Events as OTLP/JSON requests, one per signal. Used by ``codeatlas live demo --send``."""
    kinds = {v: k for k, v in SPAN_KINDS.items() if v}
    by_service: dict[str, dict[str, list[dict[str, Any]]]] = {}
    for e in events:
        group = by_service.setdefault(
            e.service or "unknown", {"spans": [], "logs": [], "metrics": []}
        )
        ns = str(int(e.time * 1e9))
        if e.kind == "span":
            group["spans"].append(
                {
                    "traceId": e.trace_id or "0" * 32,
                    "spanId": e.span_id or "0" * 16,
                    **({"parentSpanId": e.parent_id} if e.parent_id else {}),
                    "name": e.name,
                    "kind": kinds.get(e.span_kind or "", 1),
                    "startTimeUnixNano": ns,
                    "endTimeUnixNano": str(int((e.time + (e.duration_ms or 0) / 1000) * 1e9)),
                    "attributes": kv(e.attrs),
                    "status": {
                        "code": 2 if e.error else 1,
                        **({"message": e.body} if e.body else {}),
                    },
                }
            )
        elif e.kind == "error":
            stack = (
                "Traceback (most recent call last):\n"
                + "".join(
                    f'  File "{f.file}", line {f.line or 0}, in {f.function or "?"}\n'
                    for f in e.frames
                )
                + f"{e.name}: {e.body or ''}"
            )
            group["logs"].append(
                {
                    "timeUnixNano": ns,
                    "severityNumber": 17,
                    "severityText": "ERROR",
                    "body": {"stringValue": e.body or e.name},
                    "attributes": kv(
                        {
                            **e.attrs,
                            "exception.type": e.name,
                            "exception.message": e.body or "",
                            "exception.stacktrace": stack,
                        }
                    ),
                    **({"traceId": e.trace_id} if e.trace_id else {}),
                }
            )
        elif e.kind == "log":
            group["logs"].append(
                {
                    "timeUnixNano": ns,
                    "severityText": (e.level or "info").upper(),
                    "body": {"stringValue": e.body or ""},
                    "attributes": kv({**e.attrs, **({"logger.name": e.name} if e.name else {})}),
                    **({"traceId": e.trace_id} if e.trace_id else {}),
                }
            )
        elif e.kind == "metric":
            group["metrics"].append(
                {
                    "name": e.name,
                    "gauge": {
                        "dataPoints": [
                            {
                                "timeUnixNano": ns,
                                "asDouble": float(e.value or 0),
                                "attributes": kv({k: v for k, v in e.attrs.items() if k != "unit"}),
                            }
                        ]
                    },
                    **({"unit": e.attrs["unit"]} if e.attrs.get("unit") else {}),
                }
            )
    out: dict[str, dict[str, Any]] = {
        "traces": {"resourceSpans": []},
        "logs": {"resourceLogs": []},
        "metrics": {"resourceMetrics": []},
    }
    for service, group in by_service.items():
        resource = {"attributes": kv({"service.name": service})}
        if group["spans"]:
            out["traces"]["resourceSpans"].append(
                {
                    "resource": resource,
                    "scopeSpans": [{"scope": {"name": "codeatlas.demo"}, "spans": group["spans"]}],
                }
            )
        if group["logs"]:
            out["logs"]["resourceLogs"].append(
                {
                    "resource": resource,
                    "scopeLogs": [
                        {"scope": {"name": "codeatlas.demo"}, "logRecords": group["logs"]}
                    ],
                }
            )
        if group["metrics"]:
            out["metrics"]["resourceMetrics"].append(
                {"resource": resource, "scopeMetrics": [{"metrics": group["metrics"]}]}
            )
    return out
