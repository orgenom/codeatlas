"""Express: which files hold routes, where routers are mounted, and where the app listens.

What ``pack.toml`` cannot say. A route row needs a receiver the file bound to ``express()``
or ``Router()``, or one named ``app`` or ``router`` (how an app arrives when a file exports
``(app) => {...}``). That leaves out ``axios.get("/x")`` and every other ``.get(``.
These rows run only in the packages whose ``package.json`` depends on ``express``, tests
aside, so a browser package beside the server is not read as one.
"""

from __future__ import annotations

import re

from ...survey import Findings, SourceFiles
from ..shared.node_packages import Row, bound_names, code_using, entries, literals

DEPENDENCIES = ("express",)
#: ``const app = express()``, ``const router = express.Router()``, ``const r = Router()``.
BINDING = re.compile(r"\b(\w+)\s*=\s*(?:express\(\)|(?:express\.)?Router\()")
USUAL = ("app", "router")
_VERBS = "get|post|put|patch|delete|all|head|options"

ENTRIES: list[Row] = [
    # `.route("/x")` opens a chain of verbs for one path: counted once, as the path.
    (rf"\b(?:{{names}})\.(?:{_VERBS}|route)\(\s*['\"`]", "http-routes", "A client sends a request.", "request"),
    # The same chain as Prettier writes it: `router` alone, then `.route("/x")` on the next line.
    (r"^\s*\.route\(\s*['\"`]", "http-routes", "A client sends a request.", "request"),
    # Any receiver: the listener is often `http.createServer(app)` or `server`.
    (r"\.listen\(", "http-start", "The server process starts listening on its port.", "lifecycle"),
]  # fmt: skip

LITERALS = [
    # `method` goes to the literal's detail: `get`, or `route` for a chain of verbs on one path.
    (rf"\b(?:{{names}})\.(?P<method>{_VERBS}|route)\(\s*['\"`](?P<value>[^'\"`]+)['\"`]", "route"),
    (r"^\s*\.(?P<method>route)\(\s*['\"`](?P<value>[^'\"`]+)['\"`]", "route"),
    # The path a router is mounted under. A route's full path is this plus its own.
    (r"\b(?:{names})\.use\(\s*['\"`](/[^'\"`]*)['\"`]", "route-prefix"),
]


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in code_using(files, DEPENDENCIES):
        names = bound_names(files.lines(path), BINDING, USUAL)
        found.entry_points.extend(entries(files, path, ENTRIES, names))
        found.literals.extend(literals(files, path, LITERALS, names))
    return found
