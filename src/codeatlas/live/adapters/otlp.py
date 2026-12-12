"""Receive OpenTelemetry over OTLP/HTTP.

Listens on 127.0.0.1:4318 by default, the port every OpenTelemetry SDK and
collector sends to when told ``OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318``.
The same paths are also served on the viewer's own port, so a busy 4318 (a
collector already running) costs nothing: point the collector's second
exporter at the viewer instead.

Options: ``port`` (0 turns the extra listener off), ``host`` (127.0.0.1 unless
you mean to receive from other machines), ``token`` (env:NAME; then senders
must send ``Authorization: Bearer <token>``).
"""

from __future__ import annotations

import secrets
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from ..otlp import OtlpError, decode
from .base import Adapter, Emit

PATHS = {"/v1/traces": "traces", "/v1/logs": "logs", "/v1/metrics": "metrics"}
MAX_BODY = 32 * 1024 * 1024


class OtlpReceiver(Adapter):
    name = "otlp"
    signals = frozenset({"span", "log", "error", "metric"})
    mode = "push"
    can_backfill = False

    def configure(self) -> None:
        self.host = str(self.option("host", "127.0.0.1"))
        self.port = int(self.option("port", 4318))
        self.token = self.secret("token")
        self.server: ThreadingHTTPServer | None = None
        self.emit: Emit | None = None

    def authorised(self, header: str | None) -> bool:
        if not self.token:
            return True
        return secrets.compare_digest(header or "", f"Bearer {self.token}")

    def receive(
        self, path: str, body: bytes, content_type: str, encoding: str | None, auth: str | None
    ) -> tuple[int, dict[str, Any]]:
        """Handle one export request. Returns an HTTP status and the JSON answer."""
        signal = PATHS.get(path)
        if signal is None:
            return HTTPStatus.NOT_FOUND, {"error": "not an OTLP path"}
        if not self.authorised(auth):
            return HTTPStatus.UNAUTHORIZED, {"error": "missing or wrong token"}
        try:
            events = decode(signal, body, content_type, encoding, source=self.id)
        except OtlpError as exc:
            self.status, self.message = "error", str(exc)
            return HTTPStatus.BAD_REQUEST, {"error": str(exc)}
        except Exception as exc:  # noqa: BLE001 - a bad payload must not kill the receiver
            return HTTPStatus.BAD_REQUEST, {"error": f"could not read the payload: {exc}"}
        if self.emit:
            self._emit(self.emit, events)
        if self.status == "error":
            self.status, self.message = "ok", ""
        # An empty partialSuccess means everything was accepted.
        return HTTPStatus.OK, {"partialSuccess": {}}

    def run(self, emit: Emit, stop: threading.Event) -> None:
        self.emit = emit
        self.status = "ok"
        if not self.port:
            self.message = "receiving on the viewer's port only"
            stop.wait()
            return
        receiver = self

        class Handler(BaseHTTPRequestHandler):
            server_version = "codeatlas-otlp"

            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length") or 0)
                if length > MAX_BODY:
                    self._answer(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, b'{"error":"too large"}')
                    return
                body = self.rfile.read(length) if length else b""
                status, answer = receiver.receive(
                    self.path.split("?")[0],
                    body,
                    self.headers.get("Content-Type", ""),
                    self.headers.get("Content-Encoding"),
                    self.headers.get("Authorization"),
                )
                import json

                self._answer(status, json.dumps(answer).encode())

            def _answer(self, status: int, body: bytes) -> None:
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        try:
            self.server = ThreadingHTTPServer((self.host, self.port), Handler)
        except OSError as exc:
            self.message = (
                f"port {self.port} is busy ({exc.strerror}); send to the viewer's port instead"
            )
            stop.wait()
            return
        self.message = f"listening on http://{self.host}:{self.server.server_address[1]}"
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        stop.wait()
        self.server.shutdown()
        self.server.server_close()
