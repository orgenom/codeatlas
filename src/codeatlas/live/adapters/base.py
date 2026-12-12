"""The adapter contract.

An adapter is made from one entry of the live file's ``sources``. A push
adapter overrides ``run`` and calls ``emit`` as data arrives. A poll adapter
overrides ``poll(start, end)``, and the base class calls it every ``interval``
seconds with a window that starts where the last one ended. ``backfill`` reads
a past window, for snapshots and for scrubbing back; it is ``poll`` unless an
adapter knows better.

Adapters run in their own threads and never touch the page. Secrets come from
``secret(...)``, never from the file.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from typing import Any, ClassVar

from ..config import ConfigError, SourceConfig, secret
from ..events import Event

Emit = Callable[[list[Event]], None]


class AdapterError(Exception):
    pass


class Adapter:
    #: The name used in the live file.
    name: ClassVar[str] = ""
    #: What it can bring: span, log, error, metric.
    signals: ClassVar[frozenset[str]] = frozenset()
    mode: ClassVar[str] = "poll"
    #: Seconds between polls, unless the source sets ``interval``.
    interval: ClassVar[float] = 10.0
    #: Can it read a past window?
    can_backfill: ClassVar[bool] = True

    def __init__(self, source: SourceConfig, **context: Any) -> None:
        self.id = source.id
        self.options = source.options
        self.context = context
        self.status = "starting"
        self.message = ""
        self.events = 0
        self.last: float | None = None
        self.every = float(self.options.get("interval", self.interval))
        self.configure()

    # -- what an adapter writes ---------------------------------------------------------

    def configure(self) -> None:
        """Read options. Raise AdapterError for anything missing."""

    def poll(self, start: float, end: float) -> list[Event]:
        raise NotImplementedError

    def backfill(self, start: float, end: float) -> list[Event]:
        return self.poll(start, end)

    # -- helpers ------------------------------------------------------------------------

    def option(self, key: str, default: Any = None, *, required: bool = False) -> Any:
        value = self.options.get(key, default)
        if required and value in (None, ""):
            raise AdapterError(f"source '{self.id}' ({self.name}) needs '{key}'")
        return value

    def secret(self, key: str) -> str | None:
        try:
            return secret(self.options.get(key))
        except ConfigError as exc:
            raise AdapterError(f"source '{self.id}': {key}: {exc}") from exc

    def connection(self, default_url: str | None = None) -> tuple[str, dict[str, str]]:
        """``url`` plus auth headers from ``token`` (Bearer), or ``user`` and ``password`` (Basic),
        and ``org`` (sent as X-Scope-OrgID, for multi-tenant Tempo, Loki and Mimir)."""
        from ..http import auth_headers

        url = str(self.option("url", default_url, required=default_url is None)).rstrip("/")
        password = self.secret("password")
        headers = auth_headers(self.secret("token"), self.option("user"), password)
        if self.option("org"):
            headers["X-Scope-OrgID"] = str(self.option("org"))
        headers.update(
            {
                str(k): str(v)
                for k, v in (self.option("headers") or {}).items()
                if not str(v).startswith(("env:", "keyring:"))
            }
        )
        for key, value in (self.option("headers") or {}).items():
            if str(value).startswith(("env:", "keyring:")):
                found = secret(value)
                if found:
                    headers[str(key)] = found
        return url, headers

    def describe(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "adapter": self.name,
            "mode": self.mode,
            "signals": sorted(self.signals),
            "status": self.status,
            "message": self.message,
            "events": self.events,
            "last": self.last,
            "simulated": bool(getattr(self, "simulated", False)),
        }

    def _emit(self, emit: Emit, events: list[Event]) -> None:
        if not events:
            return
        for event in events:
            event.source = event.source or self.id
        self.events += len(events)
        self.last = time.time()
        emit(events)

    # -- running ------------------------------------------------------------------------

    def run(self, emit: Emit, stop: threading.Event) -> None:
        """Poll until stopped. Push adapters override this."""
        lookback = float(self.options.get("lookback", 60))
        start = time.time() - lookback
        while not stop.is_set():
            end = time.time()
            try:
                events = self.poll(start, end)
                self.status, self.message = "ok", ""
                self._emit(emit, events)
                start = end
            except Exception as exc:  # noqa: BLE001 - a failing source reports and retries
                self.status, self.message = "error", str(exc)[:300]
            stop.wait(self.every)
