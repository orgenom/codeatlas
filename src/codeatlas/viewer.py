"""``codeatlas view``: serve the built viewer and one atlas on localhost.

The viewer is a static app and works without this. Serving it locally adds the
things a browser cannot do alone: saving dragged positions to the sidecar file
and opening evidence in an editor. Only the standard library is used.
"""

from __future__ import annotations

import json
import secrets
import shlex
import shutil
import subprocess
import threading
import webbrowser
from collections.abc import Iterable
from dataclasses import dataclass, field
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib import resources
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit

from .changes import ChangeError, Changes, find_roots
from .changes.changeset import summary
from .export import vocab_bundle
from .validate import Options, validate_file
from .vocab import load_registry

MAX_BODY = 2_000_000
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".map": "application/json",
}

LIVE_OFF = "live data is off: run codeatlas view --live (or --sim)"


@dataclass
class ViewOptions:
    atlas: Path
    roots: dict[str, Path] = field(default_factory=dict)
    packs: list[Path] = field(default_factory=list)
    plugins: list[Path] = field(default_factory=list)
    port: int = 0
    open_browser: bool = True
    viewer_dir: Path | None = None
    editor: str = "code -g {path}:{line}"
    #: Live data on the map: see docs/live.md.
    live: bool = False
    live_config: Path | None = None
    #: Simulated traffic (``--sim``, once ``--demo``). ``no_sim`` ignores a sim profile on disk.
    demo: bool = False
    no_sim: bool = False
    otlp_port: int | None = None
    #: False when the atlas sits in a throwaway folder (``codeatlas demo``).
    keep_layout: bool = True
    #: More names the page may be reached by (``--allow-host``), such as a forwarded port's.
    #: 127.0.0.1 and localhost are always allowed.
    allowed_hosts: list[str] = field(default_factory=list)
    #: A comparison to show on the map as it opens (``codeatlas changes --view``).
    changes: str | None = None
    #: A page of the built viewer to open instead of the map (``--page``), such as ``gallery``.
    page: str = ""


LOCAL_HOSTS = ("127.0.0.1", "localhost")


def host_allowed(header: str | None, port: int, extra: Iterable[str] = ()) -> bool:
    """Whether a request's ``Host`` header names this server.

    A web page can point a name it owns at 127.0.0.1 (DNS rebinding) and then read
    ``/api/config`` as if it were the viewer. Its requests still carry its own name in
    ``Host``, so answering only the local names keeps the token and the files to this page.
    """
    if not header:
        return True  # Only old or hand-made clients leave it out; a browser always sends it.
    host = header.strip().lower()
    names = {name.lower() for name in (*LOCAL_HOSTS, *extra)}
    if host in names:
        return True
    name, _, given = host.rpartition(":")
    return name in names and given == str(port)


def find_viewer_dir(explicit: Path | None = None) -> Path:
    """Locate the built viewer: an explicit folder, the packaged copy, then a source checkout."""
    candidates = [explicit] if explicit else []
    candidates.append(Path(str(resources.files("codeatlas") / "viewer_dist")))
    here = Path(__file__).resolve()
    candidates += [parent / "viewer" / "dist" for parent in here.parents[:4]]
    candidates.append(Path.cwd() / "viewer" / "dist")
    for candidate in candidates:
        if candidate and (candidate / "index.html").is_file():
            return candidate
    raise SystemExit(
        "The built viewer was not found. In the repository run:\n"
        "  cd viewer && npm install && npm run build\n"
        "or pass --viewer-dir <folder containing index.html>."
    )


def inside(root: Path, relative: str) -> Path | None:
    """Resolve ``relative`` under ``root``, or None if it would escape it."""
    try:
        target = (root / relative).resolve()
        target.relative_to(root.resolve())
    except (OSError, ValueError):
        return None
    return target


def sidecar_path(atlas: Path) -> Path:
    name = atlas.name
    for suffix in (".atlas.json", ".json"):
        if name.endswith(suffix):
            name = name[: -len(suffix)]
            break
    return atlas.with_name(f"{name}.layout.json")


#: How long the page's config waits for the validator before going without its findings.
CHECK_WAIT_SECONDS = 1.5


class App:
    """State shared by every request."""

    def __init__(self, options: ViewOptions) -> None:
        self.options = options
        self.atlas = options.atlas.resolve()
        if not self.atlas.is_file():
            raise SystemExit(f"{options.atlas}: no such file")
        self.viewer_dir = find_viewer_dir(options.viewer_dir)
        self.registry = load_registry(options.packs)
        self.token = secrets.token_urlsafe(24)
        #: The port the server listens on, once make_server has bound it.
        self.port = options.port
        self.sidecar = sidecar_path(self.atlas)
        self.plugins = {f"{i}-{p.name}": p.resolve() for i, p in enumerate(options.plugins)}
        for plugin in self.plugins.values():
            if not plugin.is_file():
                raise SystemExit(f"{plugin}: plugin file not found")
        self._write_lock = threading.Lock()
        self._changes_lock = threading.Lock()
        self._changes: tuple[int, Changes] | None = None
        #: Each source's folder: as given, else the checkout this was started in.
        self.roots = self._find_roots()
        self._check_lock = threading.Lock()
        self._check: tuple[int, threading.Event, dict[str, Any]] | None = None
        self.hub: Any = None
        from .live.serve import wants_hub

        if wants_hub(
            self.atlas,
            live=options.live,
            sim=options.demo and not options.no_sim,
            config=options.live_config,
            profile=not options.no_sim,
        ):
            from .live.config import ConfigError
            from .live.serve import make_hub

            try:
                self.hub = make_hub(
                    self.atlas,
                    config=options.live_config,
                    sim=options.demo and not options.no_sim,
                    live=options.live,
                    use_profile=not options.no_sim,
                    otlp_port=options.otlp_port,
                )
            except ConfigError as exc:
                raise SystemExit(str(exc)) from exc

    def _find_roots(self) -> dict[str, Path]:
        try:
            doc = json.loads(self.atlas.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return dict(self.options.roots)  # The page says what is wrong with the file.
        return find_roots(doc, self.atlas, self.options.roots)

    def diagnostics(self) -> dict[str, Any]:
        """The validator's findings, without making the page wait for them.

        Checking a very large atlas takes many seconds, and the page cannot
        start until it has its config. So the check runs once per version of
        the file on a thread of its own; the config waits a moment for it and,
        if it is still running, goes without and says so in one finding.
        """
        stamp = self.atlas.stat().st_mtime_ns
        with self._check_lock:
            if self._check is None or self._check[0] != stamp:
                done = threading.Event()
                box: dict[str, Any] = {}

                def run() -> None:
                    try:
                        report = validate_file(
                            self.atlas,
                            registry=self.registry,
                            options=Options(roots=self.roots),
                        )
                        box["report"] = report.to_dict()
                    finally:
                        done.set()

                threading.Thread(target=run, daemon=True).start()
                self._check = (stamp, done, box)
            _, done, box = self._check
        if done.wait(CHECK_WAIT_SECONDS) and "report" in box:
            return box["report"]
        return {
            "diagnostics": [
                {
                    "severity": "info",
                    "code": "I900",
                    "pointer": "/",
                    "message": "This atlas is large, so the map opened before its full check "
                    "finished. Run `codeatlas validate` on it for the findings.",
                }
            ]
        }

    def config(self) -> dict[str, Any]:
        return {
            "atlas": f"/atlas/{self.atlas.name}",
            "vocab": "/api/vocab",
            "layout": "/api/layout",
            "open": "/api/open",
            "source": "/api/source",
            "token": self.token,
            "roots": sorted(self.roots),
            "plugins": [f"/plugins/{name}" for name in self.plugins],
            "diagnostics": self.diagnostics(),
            "overlays": self.overlay_kinds(),
            "runtime": self.snapshot_path().is_file(),
            "changes": "/api/changes",
            **({"change": self.options.changes} if self.options.changes else {}),
            **({"live": self._live_endpoints()} if self.hub else {}),
        }

    def snapshot_path(self) -> Path:
        """``<name>.runtime.json``: a live snapshot, drawn when the server is not live."""
        from .live.snapshot import snapshot_path

        return snapshot_path(self.atlas)

    def overlay_kinds(self) -> list[str]:
        """Overlay files beside the atlas, as kinds: ``overlay``, ``metrics.overlay``...

        ``<name>.overlay.json`` first (git history), then the rest by name.
        """
        name = self.atlas.name
        stem = name[: -len(".atlas.json")] if name.endswith(".atlas.json") else self.atlas.stem
        found = sorted(
            p.name[len(stem) + 1 : -len(".json")]
            for p in self.atlas.parent.glob(f"{stem}.*overlay.json")
            if p.is_file()
        )
        return sorted(found, key=lambda kind: kind != "overlay")

    def _live_endpoints(self) -> dict[str, str]:
        from .live.serve import endpoints

        return endpoints(self.token)

    def changes(self, spec: str | None) -> dict[str, Any]:
        """What changed in the code: one comparison, or without ``spec`` what there is to show.

        See :mod:`codeatlas.changes`. The code is read on every call, so a page that asks again
        after a commit sees it.
        """
        with self._changes_lock:  # One at a time: each call runs git a few times.
            stamp = self.atlas.stat().st_mtime_ns
            if self._changes is None or self._changes[0] != stamp:
                doc = json.loads(self.atlas.read_text(encoding="utf-8"))
                self._changes = (stamp, Changes(doc, self.roots, self.atlas))
            changes = self._changes[1]
            try:
                if spec:
                    return changes.of(spec).to_dict()
                offers = [
                    {"spec": c.spec, "title": c.title, "summary": summary(c)}
                    for c in changes.offers()
                ]
                fresh = [{**f.__dict__, "words": f.words()} for f in changes.fresh()]
                return {"offers": offers, "fresh": fresh, "found": sorted(changes.checkouts)}
            except ChangeError as exc:
                return {"error": str(exc)}

    def read_layout(self) -> dict[str, Any]:
        try:
            data = json.loads(self.sidecar.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}
        return data if isinstance(data, dict) else {}

    def write_layout(self, data: dict[str, Any]) -> None:
        with self._write_lock:
            self.sidecar.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")

    def read_lines(self, source: str, path: str, start: int, end: int) -> dict[str, Any]:
        """A few lines of a file under a known root.

        Evidence can then be read without leaving the map.
        """
        root = self.roots.get(source)
        if root is None:
            return {"error": f"No local folder was given for source '{source}'."}
        target = inside(root, path)
        if target is None or not target.is_file():
            return {"error": "That path is not a file inside the source folder."}
        start = max(1, start)
        end = min(max(start, end), start + 79)
        try:
            with target.open(encoding="utf-8", errors="replace") as handle:
                lines = [
                    line.rstrip("\n") for i, line in enumerate(handle, start=1) if start <= i <= end
                ]
        except OSError as exc:
            return {"error": str(exc)}
        return {"start": start, "lines": lines}

    def open_in_editor(self, source: str, path: str, line: int) -> str | None:
        """Open a file under a known root. Returns an error message, or None when started."""
        root = self.roots.get(source)
        if root is None:
            return f"No local folder was given for source '{source}'."
        target = inside(root, path)
        if target is None or not target.exists():
            return "That path is not inside the source folder."
        command = [
            part.format(path=str(target), line=max(1, line))
            for part in shlex.split(self.options.editor, posix=False)
        ]
        program = shutil.which(command[0])
        if program is None:
            return f"Editor command '{command[0]}' was not found. Pass --editor."
        try:
            subprocess.Popen([program, *command[1:]])  # noqa: S603 - fixed program, checked path
        except OSError as exc:
            return str(exc)
        return None


def make_handler(app: App) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        server_version = "codeatlas"

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        # -- helpers ----------------------------------------------------------------

        def _send(self, status: int, body: bytes, content_type: str) -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def _json(self, data: Any, status: int = 200) -> None:
            self._send(status, json.dumps(data).encode(), TYPES[".json"])

        def _file(self, path: Path | None) -> None:
            if path is None or not path.is_file():
                self._json({"error": "not found"}, HTTPStatus.NOT_FOUND)
                return
            kind = TYPES.get(path.suffix.lower(), "application/octet-stream")
            self._send(200, path.read_bytes(), kind)

        def _host_ok(self) -> bool:
            if host_allowed(self.headers.get("Host"), app.port, app.options.allowed_hosts):
                return True
            refusal = {"error": "unknown host; see codeatlas view --allow-host"}
            self._json(refusal, HTTPStatus.FORBIDDEN)
            return False

        def _authorised(self) -> bool:
            """Writes need the token from /api/config, which only this page can read."""
            return secrets.compare_digest(self.headers.get("X-CodeAtlas-Token", ""), app.token)

        def _body(self) -> Any:
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY:
                return None
            try:
                return json.loads(self.rfile.read(length))
            except json.JSONDecodeError:
                return None

        # -- routes -----------------------------------------------------------------

        def do_GET(self) -> None:  # noqa: N802
            if not self._host_ok():
                return
            path = unquote(urlsplit(self.path).path)
            if path.startswith("/api/live/"):
                self._live(path[len("/api/live/") :])
            elif path == "/api/config":
                self._json(app.config())
            elif path == "/api/vocab":
                self._json(vocab_bundle(app.registry))
            elif path == "/api/layout":
                self._json(app.read_layout())
            elif path == "/api/source":
                query = parse_qs(urlsplit(self.path).query)

                def one(key: str, default: str = "") -> str:
                    return query.get(key, [default])[0]

                try:
                    start, end = int(one("start", "1")), int(one("end", "1"))
                except ValueError:
                    start = end = 1
                # Reading source needs the page's token,
                # like the other calls that touch local files.
                if not secrets.compare_digest(one("token"), app.token):
                    self._json({"error": "forbidden"}, HTTPStatus.FORBIDDEN)
                else:
                    self._json(app.read_lines(one("source"), one("path"), start, end))
            elif path == "/api/changes":
                # Like the source: it reads local files, and a pull request is fetched.
                if not self._authorised():
                    self._json({"error": "forbidden"}, HTTPStatus.FORBIDDEN)
                else:
                    query = parse_qs(urlsplit(self.path).query)
                    self._json(app.changes(query.get("of", [""])[0] or None))
            elif path.startswith("/atlas/"):
                # The atlas folder is served so child atlases resolve. JSON only.
                target = inside(app.atlas.parent, path[len("/atlas/") :])
                self._file(target if target and target.suffix == ".json" else None)
            elif path.startswith("/plugins/"):
                self._file(app.plugins.get(path[len("/plugins/") :]))
            else:
                relative = path.lstrip("/") or "index.html"
                self._file(inside(app.viewer_dir, relative))

        def _live(self, route: str) -> None:
            from .live.serve import answer, stream

            query = urlsplit(self.path).query
            token = parse_qs(query).get("token", [""])[0]
            token = token or self.headers.get("X-CodeAtlas-Token", "")
            if app.hub is None:
                self._json({"error": LIVE_OFF}, HTTPStatus.NOT_FOUND)
            elif not secrets.compare_digest(token, app.token):
                self._json({"error": "forbidden"}, HTTPStatus.FORBIDDEN)
            elif route == "stream":
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Accel-Buffering", "no")
                self.end_headers()

                def write(chunk: bytes) -> None:
                    self.wfile.write(chunk)
                    self.wfile.flush()

                stream(app.hub, write)
                self.close_connection = True
            else:
                status, data = answer(app.hub, route, query)
                self._json(data, status)

        def _otlp(self, path: str) -> None:
            """OTLP sent to the viewer's port.

            JSON or protobuf only, so a web page cannot send it without asking (CORS preflight).
            """
            kind = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            if app.hub is None:
                self._json({"error": LIVE_OFF}, HTTPStatus.NOT_FOUND)
                return
            if kind not in ("application/json", "application/x-protobuf", "application/protobuf"):
                self._json(
                    {"error": "send application/json or application/x-protobuf"},
                    HTTPStatus.UNSUPPORTED_MEDIA_TYPE,
                )
                return
            length = int(self.headers.get("Content-Length") or 0)
            if length > 32 * MAX_BODY:
                self._json({"error": "too large"}, HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
                return
            body = self.rfile.read(length) if length else b""
            status, data = app.hub.receive_otlp(
                path,
                body,
                kind,
                self.headers.get("Content-Encoding"),
                self.headers.get("Authorization"),
            )
            self._json(data, status)

        def do_PUT(self) -> None:  # noqa: N802
            if not self._host_ok():
                return
            if urlsplit(self.path).path != "/api/layout" or not self._authorised():
                self._json({"error": "forbidden"}, HTTPStatus.FORBIDDEN)
                return
            data = self._body()
            if not isinstance(data, dict):
                self._json({"error": "expected a JSON object"}, HTTPStatus.BAD_REQUEST)
                return
            app.write_layout(data)
            self._json({"saved": app.sidecar.name})

        def do_POST(self) -> None:  # noqa: N802
            if urlsplit(self.path).path.startswith("/v1/"):
                # OTLP comes from programs, often in containers that name this machine their
                # own way (host.docker.internal), so it is not held to the local names.
                self._otlp(urlsplit(self.path).path)
                return
            if not self._host_ok():
                return
            if urlsplit(self.path).path.startswith("/api/live/"):
                from .live.serve import change

                if not self._authorised():
                    self._json({"error": "forbidden"}, HTTPStatus.FORBIDDEN)
                elif app.hub is None:
                    self._json({"error": LIVE_OFF}, HTTPStatus.NOT_FOUND)
                else:
                    route = urlsplit(self.path).path[len("/api/live/") :]
                    status, data = change(app.hub, route, self._body())
                    self._json(data, status)
                return
            if urlsplit(self.path).path != "/api/open" or not self._authorised():
                self._json({"error": "forbidden"}, HTTPStatus.FORBIDDEN)
                return
            data = self._body()
            if not isinstance(data, dict):
                self._json({"error": "expected a JSON object"}, HTTPStatus.BAD_REQUEST)
                return
            try:
                line = int(data.get("line") or 1)
            except (TypeError, ValueError):
                line = 1
            error = app.open_in_editor(str(data.get("source", "")), str(data.get("path", "")), line)
            if error:
                self._json({"error": error}, HTTPStatus.BAD_REQUEST)
            else:
                self._json({"opened": True})

    return Handler


def make_server(options: ViewOptions) -> tuple[ThreadingHTTPServer, App]:
    app = App(options)
    server = ThreadingHTTPServer(("127.0.0.1", options.port), make_handler(app))
    server.daemon_threads = True
    app.port = int(server.server_address[1])
    if app.hub is not None:
        app.hub.start()
    return server, app


def serve(options: ViewOptions) -> int:
    server, app = make_server(options)
    page = options.page.removesuffix(".html")
    if page and not (app.viewer_dir / f"{page}.html").is_file():
        if app.hub is not None:
            app.hub.stop()
        server.server_close()
        raise SystemExit(
            f"Page '{page}' is not in {app.viewer_dir}. Development pages (gallery) "
            "are left out of the release wheel; run from a source checkout with "
            "`cd viewer && npm run build`."
        )
    url = f"http://127.0.0.1:{server.server_address[1]}/"
    print(f"Serving {app.atlas.name} at {url}")
    if options.keep_layout:
        print(f"Dragged positions are saved to {app.sidecar.name}. Press Ctrl+C to stop.")
    else:
        print("Press Ctrl+C or close this window to stop.")
    if app.hub is not None:
        for source in app.hub.sources():
            line = f"  live source {source['id']} ({source['adapter']}): {source['status']}"
            print(f"{line} {source['message']}".rstrip())
        print(
            f"  OpenTelemetry can also be sent to {url}v1/traces, /v1/logs and /v1/metrics"
            " (http/json or http/protobuf)."
        )
    if page:
        print(f"  {page} page: {url}{page}.html")
    if options.open_browser:
        webbrowser.open(f"{url}{page}.html" if page else url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()
    finally:
        if app.hub is not None:
            app.hub.stop()
        server.server_close()
    return 0
