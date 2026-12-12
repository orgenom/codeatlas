"""Sentry: issues, each placed by the frames of its latest event.

Options:
  token       an auth token with event:read, as env:NAME (required)
  org         the organization slug (required)
  url         default https://sentry.io (or your self-hosted address)
  projects    project slugs or ids to read (default: all you can see)
  environment only issues seen in this environment
  query       issue search (default "is:unresolved")
  interval    seconds between polls (default 30; Sentry limits how often you may ask)

Each issue whose count grew since the last poll is counted again, and its
latest event is read (once per new sighting) for the stack frames that place
it. The issue's link goes with it, so the panel can open it in Sentry.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from ..events import Event, Frame
from ..http import HttpError, get
from .base import Adapter

#: Latest events read per poll, at most: each is one request.
MAX_READS = 15


def parse_iso(text: str | None) -> float:
    if not text:
        return 0.0
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


def frames_of(event: dict[str, Any]) -> tuple[list[Frame], str | None, str | None]:
    """Frames (innermost last), type and message of the last exception in a Sentry event."""
    for entry in event.get("entries") or []:
        if entry.get("type") != "exception":
            continue
        values = (entry.get("data") or {}).get("values") or []
        if not values:
            continue
        exc = values[-1]
        frames = [
            Frame(
                f.get("absPath") or f.get("filename"),
                f.get("function"),
                f.get("module"),
                f.get("lineNo") or f.get("lineno"),
                bool(f.get("inApp", f.get("in_app", True))),
            )
            for f in ((exc.get("stacktrace") or {}).get("frames") or [])
        ]
        return frames, exc.get("type"), exc.get("value")
    return [], None, None


class Sentry(Adapter):
    name = "sentry"
    signals = frozenset({"error"})
    interval = 30.0

    def configure(self) -> None:
        self.url, self.headers = self.connection("https://sentry.io")
        if "Authorization" not in self.headers:
            self.secret("token")  # say plainly that it is missing
            from .base import AdapterError

            raise AdapterError(f"source '{self.id}' (sentry) needs 'token' (env:NAME)")
        self.org = str(self.option("org", required=True))
        projects = self.option("projects") or []
        self.projects = [projects] if isinstance(projects, (str, int)) else list(projects)
        self.environment = self.option("environment")
        self.query = str(self.option("query", "is:unresolved"))
        self.counts: dict[str, int] = {}
        self.latest: dict[str, tuple[str, list[Frame], dict[str, Any]]] = {}

    def issues(self, period: str = "24h") -> list[dict[str, Any]]:
        params: list[tuple[str, Any]] = [
            ("query", self.query),
            ("statsPeriod", period),
            ("sort", "date"),
            ("limit", 100),
        ]
        params += [("project", p) for p in self.projects]
        if self.environment:
            params.append(("environment", self.environment))
        import urllib.parse

        url = f"{self.url}/api/0/organizations/{self.org}/issues/?{urllib.parse.urlencode(params)}"
        return list(get(url, headers=self.headers) or [])

    def latest_event(self, issue_id: str) -> dict[str, Any]:
        try:
            return dict(
                get(
                    f"{self.url}/api/0/organizations/{self.org}/issues/{issue_id}/events/latest/",
                    headers=self.headers,
                )
                or {}
            )
        except HttpError as exc:
            if exc.status != 404:
                raise
            return dict(
                get(f"{self.url}/api/0/issues/{issue_id}/events/latest/", headers=self.headers)
                or {}
            )

    def to_event(self, issue: dict[str, Any], count: int, at: float) -> Event:
        ident = str(issue["id"])
        frames: list[Frame] = []
        tags: dict[str, Any] = {}
        kind = message = None
        if ident in self.latest:
            _, frames, tags = self.latest[ident]
        meta = issue.get("metadata") or {}
        kind = meta.get("type") or kind
        message = meta.get("value") or issue.get("title")
        project = (issue.get("project") or {}).get("slug")
        resource = (
            {"service.name": tags.get("service.name") or tags.get("service") or project}
            if (tags or project)
            else {}
        )
        attrs = {
            "issue.id": f"sentry:{ident}",
            "issue.url": issue.get("permalink"),
            "transaction": issue.get("culprit"),
            **({"logger.name": issue["logger"]} if issue.get("logger") else {}),
            **{
                k: v
                for k, v in tags.items()
                if k in ("http.route", "transaction", "server_name", "codeatlas.entity")
            },
        }
        return Event(
            "error",
            at,
            str(kind or issue.get("title") or "Error"),
            resource,
            attrs,
            error=True,
            body=str(message or ""),
            frames=frames,
            value=count,
            source=self.id,
            level="error",
        )

    def poll(self, start: float, end: float) -> list[Event]:
        events: list[Event] = []
        reads = 0
        for issue in self.issues():
            ident = str(issue["id"])
            count = int(issue.get("count") or 0)
            seen = parse_iso(issue.get("lastSeen"))
            before = self.counts.get(ident)
            self.counts[ident] = count
            grew = count - before if before is not None else (1 if seen >= start else 0)
            if grew <= 0:
                continue
            if (
                ident not in self.latest or self.latest[ident][0] != issue.get("lastSeen")
            ) and reads < MAX_READS:
                reads += 1
                latest = self.latest_event(ident)
                frames, _, _ = frames_of(latest)
                tags: dict[str, Any] = {
                    str(t.get("key")): t.get("value")
                    for t in latest.get("tags") or []
                    if isinstance(t, dict)
                }
                self.latest[ident] = (str(issue.get("lastSeen")), frames, tags)
            events.append(self.to_event(issue, grew, min(end, seen or end)))
        return events

    def backfill(self, start: float, end: float) -> list[Event]:
        hours = max(1, int((end - start) / 3600) + 1)
        out = []
        for issue in self.issues(f"{min(hours, 24 * 14)}h"):
            seen = parse_iso(issue.get("lastSeen"))
            if start <= seen <= end + 60:
                out.append(self.to_event(issue, 1, min(seen, end)))
        return out
