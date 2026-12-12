"""A small JSON client on the standard library, for the polling adapters."""

from __future__ import annotations

import base64
import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any


class HttpError(Exception):
    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


def auth_headers(
    token: str | None = None, user: str | None = None, password: str | None = None
) -> dict[str, str]:
    if user is not None and password is not None:
        raw = base64.b64encode(f"{user}:{password}".encode()).decode()
        return {"Authorization": f"Basic {raw}"}
    if token:
        return {"Authorization": f"Bearer {token}"}
    return {}


def request(
    method: str,
    url: str,
    *,
    params: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    body: Any = None,
    timeout: float = 15.0,
) -> Any:
    if params:
        query = urllib.parse.urlencode({k: v for k, v in params.items() if v is not None})
        url = f"{url}{'&' if '?' in url else '?'}{query}"
    data = None
    sent = {"Accept": "application/json", "User-Agent": "codeatlas-live", **(headers or {})}
    if body is not None:
        data = json.dumps(body).encode()
        sent["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=sent, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:  # noqa: S310 - configured URL
            raw = response.read()
    except urllib.error.HTTPError as exc:
        detail = exc.read()[:300].decode("utf-8", "replace")
        raise HttpError(
            f"{method} {_safe(url)}: {exc.code} {exc.reason} {detail}".strip(), exc.code
        ) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise HttpError(f"{method} {_safe(url)}: {getattr(exc, 'reason', exc)}") from exc
    if not raw:
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HttpError(f"{method} {_safe(url)}: the answer is not JSON") from exc


def get(url: str, **kwargs: Any) -> Any:
    return request("GET", url, **kwargs)


def post(url: str, body: Any, **kwargs: Any) -> Any:
    return request("POST", url, body=body, **kwargs)


def _safe(url: str) -> str:
    """The URL without its query, which can hold tokens."""
    return url.split("?")[0]
