"""Follow log files, the way most projects start: no agent, no backend.

Options:
  paths       globs, relative to the live file (required)
  format      auto (default), json, or regex
  pattern     for regex: named groups time, level, logger, message, file, line, function
  service     the service.name to give every line (default: the file's folder name)
  from_start  read what is already in the files too (default false: only new lines)

``auto`` reads JSON lines when a line is JSON, and otherwise finds the time,
the level word and a dotted logger name in the usual orders (Python's
``%(asctime)s %(levelname)s %(name)s: %(message)s`` and its variants, Serilog's
``[time LVL] message``). Indented lines and tracebacks are joined to the line
before them, and a Python traceback becomes an error with its frames.
"""

from __future__ import annotations

import glob
import json
import os
import re
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

from ..events import Event, level_of
from ..otlp import parse_stacktrace
from .base import Adapter, AdapterError, Emit

_TIME = r"(?P<time>\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)"
_LEVEL = (
    r"(?P<level>TRACE|DEBUG|INFO|INFORMATION|WARN|WARNING|ERROR|ERR|CRITICAL|FATAL"
    r"|VRB|DBG|INF|WRN|ERR|FTL)"
)
AUTO = [
    # 2026-12-12 10:00:00,123 - INFO - app.games - message   /   2026-12-12T10:00:00 INFO app.games:
    # message
    re.compile(
        _TIME
        + r"\s*[-|]?\s*\[?"
        + _LEVEL
        + r"\]?\s*[-|]?\s*(?P<logger>[A-Za-z_][\w.]*[\w])\s*[-|:]\s+(?P<message>.*)$"
    ),
    # INFO:app.games:message (logging.basicConfig default)
    re.compile(r"^" + _LEVEL + r":(?P<logger>[\w.]+):(?P<message>.*)$"),
    # [2026-12-12 10:00:00 INF] message   (Serilog)
    re.compile(r"^\[" + _TIME + r"\s+" + _LEVEL + r"\]\s*(?P<message>.*)$"),
    # 2026-12-12 10:00:00 [INFO] message   /   time level message
    re.compile(_TIME + r"\s*[-|]?\s*\[?" + _LEVEL + r"\]?\s*[-|:]?\s*(?P<message>.*)$"),
]
_SHORT = {
    "VRB": "trace",
    "DBG": "debug",
    "INF": "info",
    "WRN": "warn",
    "FTL": "fatal",
    "INFORMATION": "info",
}

JSON_KEYS = {
    "time": ("time", "timestamp", "@timestamp", "ts", "asctime", "@t"),
    "level": ("level", "levelname", "severity", "lvl", "@l"),
    "logger": ("logger", "name", "logger_name", "SourceContext"),
    "message": ("message", "msg", "@m", "@mt", "event"),
    "file": ("pathname", "file", "filename", "code.file.path"),
    "line": ("lineno", "line", "code.line.number"),
    "function": ("funcName", "function", "func", "code.function.name"),
    "trace": ("trace_id", "otelTraceID", "traceId", "TraceId"),
    "stack": ("exc_info", "exception", "stack", "stacktrace", "@x"),
}


def parse_time(text: str | None, fallback: float) -> float:
    if not text:
        return fallback
    try:
        value = float(text)
        return value / 1000 if value > 1e11 else value
    except ValueError:
        pass
    clean = text.strip().replace(",", ".").replace("Z", "+00:00")
    if re.search(r"[+-]\d{4}$", clean):
        clean = clean[:-2] + ":" + clean[-2:]
    try:
        stamp = datetime.fromisoformat(clean.replace(" ", "T", 1))
    except ValueError:
        return fallback
    return stamp.timestamp()


def _pick(record: dict[str, Any], key: str) -> Any:
    for name in JSON_KEYS[key]:
        if name in record and record[name] not in (None, ""):
            return record[name]
    return None


@dataclass
class Record:
    time: float
    level: str
    logger: str | None
    message: str
    attrs: dict[str, Any] = field(default_factory=dict)
    extra: list[str] = field(default_factory=list)
    trace: str | None = None
    stack: str | None = None
    #: In no known shape: may be the last line of a stack trace rather than a line of its own.
    plain: bool = False


class Parser:
    def __init__(self, fmt: str = "auto", pattern: str | None = None) -> None:
        if fmt not in ("auto", "json", "regex", "python"):
            raise AdapterError(f"unknown log format '{fmt}'")
        self.fmt = "auto" if fmt == "python" else fmt
        self.regex = re.compile(pattern) if pattern else None
        if fmt == "regex" and not self.regex:
            raise AdapterError("format 'regex' needs a 'pattern'")

    def line(self, text: str, now: float) -> Record | None:
        """A new record, or None when the line continues the one before."""
        stripped = text.strip()
        if not stripped:
            return None
        if self.fmt in ("auto", "json") and stripped.startswith("{"):
            try:
                record = json.loads(stripped)
            except json.JSONDecodeError:
                record = None
            if isinstance(record, dict):
                return self._json(record, now)
        if self.fmt == "json":
            return None
        if text[:1] in (" ", "\t") or stripped.startswith(
            ("Traceback", "File ", "at ", "---", "During handling")
        ):
            return None
        patterns = [self.regex] if self.regex else AUTO
        for regex in patterns:
            m = regex.match(stripped) if regex else None
            if m:
                g = m.groupdict()
                level = g.get("level") or "info"
                attrs: dict[str, Any] = {}
                if g.get("file"):
                    attrs["code.file.path"] = g["file"]
                if g.get("line"):
                    attrs["code.line.number"] = int(g["line"])
                if g.get("function"):
                    attrs["code.function.name"] = g["function"]
                return Record(
                    parse_time(g.get("time"), now),
                    level_of(_SHORT.get(level.upper(), level)),
                    g.get("logger"),
                    (g.get("message") or "").strip(),
                    attrs,
                )
        if self.regex:
            return None
        # A line in no known shape still counts, as info from nobody in particular.
        return Record(now, "info", None, stripped, plain=True)

    def _json(self, record: dict[str, Any], now: float) -> Record:
        attrs: dict[str, Any] = {}
        for key, target in (
            ("file", "code.file.path"),
            ("line", "code.line.number"),
            ("function", "code.function.name"),
        ):
            value = _pick(record, key)
            if value not in (None, ""):
                attrs[target] = int(value) if key == "line" and str(value).isdigit() else value
        for key, value in record.items():
            if key.startswith(("code.", "http.", "service.", "codeatlas.")) and key not in attrs:
                attrs[key] = value
        stack = _pick(record, "stack")
        return Record(
            parse_time(
                str(_pick(record, "time")) if _pick(record, "time") is not None else None, now
            ),
            level_of(str(_pick(record, "level") or "info")),
            _pick(record, "logger"),
            str(_pick(record, "message") or ""),
            attrs,
            trace=_pick(record, "trace"),
            stack=stack if isinstance(stack, str) else None,
        )


def to_events(record: Record, service: str | None, source: str) -> list[Event]:
    resource = {"service.name": service} if service else {}
    body = record.message
    stack = record.stack or ("\n".join(record.extra) if record.extra else None)
    if record.extra and not record.stack:
        body = body + "\n" + "\n".join(record.extra[-3:])
    log = Event(
        kind="log",
        time=record.time,
        name=record.logger or "",
        resource=resource,
        attrs=dict(record.attrs),
        error=record.level in ("error", "fatal"),
        trace_id=record.trace,
        body=body[:2000],
        level=record.level,
        source=source,
    )
    out = [log]
    frames = parse_stacktrace(stack) if stack else []
    if frames:
        last = (stack or "").strip().splitlines()[-1] if stack else ""
        kind, _, message = last.partition(":")
        out.append(
            Event(
                kind="error",
                time=record.time,
                name=kind.strip() if kind and " " not in kind.strip() else "Exception",
                resource=resource,
                attrs={"logger.name": record.logger} if record.logger else {},
                error=True,
                trace_id=record.trace,
                body=(message.strip() or record.message)[:300],
                frames=frames,
                source=source,
            )
        )
    return out


def _in_trace(extra: list[str]) -> bool:
    """Is a stack trace being read?

    Then a line in no known shape is its last line, the exception.
    """
    if not extra:
        return False
    first = extra[0].lstrip()
    last = extra[-1].lstrip()
    return (
        first.startswith(("Traceback", "at ", "Exception", "Caused by"))
        and not last.startswith(("ValueError", "During handling"))
        or last.startswith(("File ", "at "))
    )


class _File:
    def __init__(self, path: Path, start_at_end: bool) -> None:
        self.path = path
        self.offset = path.stat().st_size if start_at_end and path.exists() else 0
        self.buffer = ""
        self.ident = self._ident()

    def _ident(self) -> tuple[int, int] | None:
        try:
            st = self.path.stat()
        except OSError:
            return None
        return (st.st_dev, st.st_ino)

    def read(self) -> list[str]:
        try:
            st = self.path.stat()
        except OSError:
            return []
        if (st.st_dev, st.st_ino) != self.ident or st.st_size < self.offset:
            # Rotated or truncated: start again from the top.
            self.ident = (st.st_dev, st.st_ino)
            self.offset = 0
            self.buffer = ""
        if st.st_size == self.offset:
            return []
        with self.path.open("rb") as handle:
            handle.seek(self.offset)
            chunk = handle.read(4 * 1024 * 1024)
        self.offset += len(chunk)
        text = self.buffer + chunk.decode("utf-8", "replace")
        lines = text.split("\n")
        self.buffer = lines.pop()
        return [line.rstrip("\r") for line in lines]


class LogTail(Adapter):
    name = "tail"
    signals = frozenset({"log", "error"})
    mode = "push"
    interval = 0.5

    def configure(self) -> None:
        paths = self.option("paths", required=True)
        self.patterns = [paths] if isinstance(paths, str) else list(paths)
        base = self.context.get("base")
        self.base = Path(base) if base else Path.cwd()
        self.parser = Parser(str(self.option("format", "auto")), self.option("pattern"))
        self.service = self.option("service")
        self.from_start = bool(self.option("from_start", False))

    def files(self) -> list[Path]:
        found: list[Path] = []
        for pattern in self.patterns:
            full = pattern if os.path.isabs(pattern) else str(self.base / pattern)
            found += [Path(p) for p in glob.glob(full, recursive=True) if os.path.isfile(p)]
        return sorted(set(found))

    def service_of(self, path: Path) -> str | None:
        if self.service:
            return str(self.service)
        parent = path.parent.name
        return path.parent.parent.name if parent in ("logs", "log") else parent

    def parse_lines(self, lines: list[str], path: Path, now: float) -> list[Event]:
        events: list[Event] = []
        current: Record | None = None
        service = self.service_of(path)
        for line in lines:
            record = self.parser.line(line, now)
            if (
                record is not None
                and record.plain
                and current is not None
                and _in_trace(current.extra)
            ):
                record = None
            if record is None:
                if current is not None and line.strip():
                    current.extra.append(line.rstrip())
                continue
            if current is not None:
                events += to_events(current, service, self.id)
            current = record
        if current is not None:
            events += to_events(current, service, self.id)
        return events

    def run(self, emit: Emit, stop: threading.Event) -> None:
        tracked: dict[Path, _File] = {}
        first = True
        while not stop.is_set():
            for path in self.files():
                if path not in tracked:
                    tracked[path] = _File(path, start_at_end=first and not self.from_start)
            first = False
            batch: list[Event] = []
            for path, handle in tracked.items():
                lines = handle.read()
                if lines:
                    batch += self.parse_lines(lines, path, time.time())
            if tracked:
                self.status = "ok"
                self.message = f"following {len(tracked)} file{'s' if len(tracked) != 1 else ''}"
            else:
                self.status, self.message = "idle", "no file matches yet"
            self._emit(emit, batch)
            stop.wait(self.every)

    def poll(self, start: float, end: float) -> list[Event]:
        """Read whole files and keep what falls in the window. For snapshots and scrubbing."""
        out: list[Event] = []
        for path in self.files():
            try:
                lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
            except OSError:
                continue
            out += [e for e in self.parse_lines(lines, path, end) if start <= e.time <= end]
        return out
