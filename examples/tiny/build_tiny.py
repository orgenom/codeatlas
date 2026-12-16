"""Writes tiny.atlas.json and mailer.atlas.json.

The tiny atlas is the conformance fixture: it uses every feature of the format
at least once. It is kept as a script so the two files stay consistent. Run it
from the repository root after changing it:

    uv run python examples/tiny/build_tiny.py

Teams, owners, links and run commands are not written here: they come from the
project's ``.github/CODEOWNERS`` and ``.codeatlas/team.toml``, folded in the same
way ``codeatlas assemble`` and ``codeatlas team apply`` do it.
"""

from __future__ import annotations

import json
from pathlib import Path

from codeatlas.coverage import source_files
from codeatlas.explore.propose import enrich_atlas
from codeatlas.team import apply as apply_team
from codeatlas.team.assets import apply_metrics

HERE = Path(__file__).parent
S = "tinytodo"
SCHEMA = "https://codeatlas.dev/schema/atlas/v0.2/atlas.schema.json"


def ref(path: str, lines: tuple[int, int] | None = None, note: str | None = None) -> dict:
    out: dict = {"source": S, "path": path}
    if lines:
        out["lines"] = list(lines)
    if note:
        out["note"] = note
    return out


def note(aspect: str, text: str, *evidence: dict) -> dict:
    out: dict = {"aspect": aspect, "text": text}
    if evidence:
        out["evidence"] = list(evidence)
    return out


SOURCE = {
    "id": S,
    "kind": "dir",
    "name": "tinytodo",
    "url": "https://example.invalid/tinytodo",
    "revision": "0000000",
    "url_template": "{url}/blob/{revision}/{path}#L{start}-L{end}",
    "ignore": ["*.md", ".github", ".tours"],
    "depth": "symbol",
}

entities = [
    {
        "id": "todo",
        "kind": "system",
        "name": "tinytodo",
        "summary": "A made-up to-do service with reminders.",
        "notes": [
            note(
                "why", "Exists so the atlas format has a small, complete example.", ref("README.md")
            )
        ],
        "source": [ref(".")],
        "layout": {"arrangement": "ring"},
    },
    {
        "id": "todo/server",
        "kind": "repository",
        "name": "server",
        "parent": "todo",
        "summary": "The one repository: an HTTP service over SQLite.",
        "tech": ["python"],
        "notes": [
            note(
                "how",
                "Three layers: routes call the service, the service calls the store.",
                ref("app"),
            )
        ],
        "source": [ref("app"), ref("tools"), ref("contract")],
        "layout": {"importance": 1.0},
        "visual": {"expanded": {"shape": "plate", "params": {"padding": 1}}},
    },
    {
        "id": "todo/server/app",
        "kind": "package",
        "name": "app",
        "parent": "todo/server",
        "summary": "The running service: routes, rules, storage and mail.",
        "tech": ["python"],
        "notes": [
            note(
                "rule",
                "Imports only point downward: api, then service, then store.",
                ref("app/service.py", (3, 5)),
            )
        ],
        "source": [ref("app")],
        "layout": {"arrangement": "layers", "order": 1},
    },
    {
        "id": "todo/server/tools",
        "kind": "package",
        "name": "tools",
        "parent": "todo/server",
        "summary": "Developer scripts that are not part of the running service.",
        "tech": ["python"],
        "tags": ["tooling"],
        "notes": [
            note(
                "why",
                "Keeps code generation out of the request path.",
                ref("tools/gen_models.py", (1, 1)),
            )
        ],
        "source": [ref("tools")],
        "layout": {"order": 2},
    },
    {
        "id": "todo/server/http",
        "kind": "interface",
        "name": "REST API",
        "parent": "todo/server",
        "summary": "POST /todos and GET /todos.",
        "tags": ["entry-point"],
        "notes": [note("when", "Every request enters here.", ref("contract/todo.openapi.json"))],
        "source": [ref("contract/todo.openapi.json")],
        "visual": {"params": {"lanes": 2}},
        "layout": {"order": 0},
    },
    {
        "id": "todo/server/api",
        "kind": "module",
        "name": "api.py",
        "parent": "todo/server/app",
        "summary": "HTTP routes. Decodes requests and hands them to the service.",
        "tech": ["python"],
        "metrics": {"loc": 16},
        "notes": [
            note(
                "rule",
                "Routes hold no decisions. All rules live in the service.",
                ref("app/api.py", (1, 1)),
            )
        ],
        "source": [ref("app/api.py")],
        "layout": {"order": 1, "near": ["todo/server/http"]},
    },
    {
        "id": "todo/server/service",
        "kind": "module",
        "name": "service.py",
        "parent": "todo/server/app",
        "summary": "Business rules: validates a to-do, saves it, schedules a reminder.",
        "tech": ["python"],
        "metrics": {"loc": 21},
        "notes": [
            note(
                "why",
                "One place decides what a valid to-do is, whoever is asking.",
                ref("app/service.py", (12, 20)),
            ),
            note(
                "risk",
                "The reminder is sent inline, so a slow mail provider slows every save.",
                ref("app/service.py", (16, 17)),
            ),
        ],
        "source": [ref("app/service.py")],
        "lifecycle": {
            "of": "a to-do",
            "states": [
                {
                    "id": "received",
                    "name": "Received",
                    "initial": True,
                    "summary": "Decoded from the request, not yet checked.",
                },
                {
                    "id": "rejected",
                    "name": "Rejected",
                    "final": True,
                    "summary": "Refused. Nothing was stored.",
                },
                {"id": "saved", "name": "Saved", "summary": "A row exists."},
                {
                    "id": "reminded",
                    "name": "Reminded",
                    "final": True,
                    "summary": "Saved, and a reminder went to the mail provider.",
                },
            ],
            "transitions": [
                {
                    "from": "received",
                    "to": "rejected",
                    "trigger": "The title is blank.",
                    "evidence": [ref("app/service.py", (13, 14))],
                },
                {
                    "from": "received",
                    "to": "saved",
                    "trigger": "The store commits the insert.",
                    "evidence": [ref("app/service.py", (15, 15))],
                },
                {
                    "from": "saved",
                    "to": "reminded",
                    "trigger": "The reminder is sent.",
                    "guard": "The to-do has a due date.",
                    "evidence": [ref("app/service.py", (16, 17))],
                },
            ],
        },
        "visual": {"shape": "hub", "params": {"spokes": 4, "speed": 0.5, "emphasis": 0.6}},
        "layout": {"order": 2, "importance": 0.9},
    },
    {
        "id": "todo/server/service/add",
        "kind": "symbol",
        "name": "TodoService.add",
        "parent": "todo/server/service",
        "summary": "Validates, saves, then sends a reminder if there is a due date.",
        "notes": [note("when", "Runs once per POST /todos.", ref("app/api.py", (9, 11)))],
        "source": [ref("app/service.py", (12, 20))],
        "visual": {"params": {"symbol": "function", "public": True}},
    },
    {
        "id": "todo/server/store",
        "kind": "module",
        "name": "store.py",
        "parent": "todo/server/app",
        "summary": "Persistence. The only module that knows SQL.",
        "tech": ["python", "sqlite"],
        "metrics": {"loc": 28},
        "notes": [
            note("rule", "No SQL anywhere else in the codebase.", ref("app/store.py", (1, 1)))
        ],
        "source": [ref("app/store.py")],
        "layout": {"order": 3},
    },
    {
        "id": "todo/server/store/base",
        "kind": "symbol",
        "name": "Store",
        "parent": "todo/server/store",
        "summary": "The storage interface the service depends on.",
        "notes": [note("why", "Lets tests pass in a fake store.", ref("app/service.py", (9, 10)))],
        "source": [ref("app/store.py", (8, 13))],
        "visual": {"params": {"symbol": "type", "public": True}},
    },
    {
        "id": "todo/server/store/sqlite",
        "kind": "symbol",
        "name": "SqliteStore",
        "parent": "todo/server/store",
        "summary": "Store backed by a SQLite file.",
        "notes": [
            note("when", "Creates its table on first connect.", ref("app/store.py", (17, 21)))
        ],
        "source": [ref("app/store.py", (16, 32))],
        "visual": {"params": {"symbol": "class"}},
    },
    {
        "id": "todo/server/mailer",
        "kind": "module",
        "name": "mailer.py",
        "parent": "todo/server/app",
        "summary": "Sends reminder e-mails through an outside provider.",
        "tech": ["python"],
        "metrics": {"loc": 13},
        "notes": [note("history", "Split out of the service so the provider can be swapped.")],
        "source": [ref("app/mailer.py")],
        "child_atlas": {"href": "mailer.atlas.json"},
        "layout": {"order": 4},
    },
    {
        "id": "todo/server/audit",
        "kind": "module",
        "name": "audit.py",
        "parent": "todo/server/app",
        "summary": "Counts saved to-dos by listening for them.",
        "tech": ["python"],
        "metrics": {"loc": 7},
        "stage": "experimental",
        "notes": [
            note(
                "how", "Adds itself to the service's listener list.", ref("app/audit.py", (13, 13))
            )
        ],
        "source": [ref("app/audit.py")],
        "layout": {"order": 5},
    },
    {
        "id": "todo/server/models",
        "kind": "module",
        "name": "models_gen.py",
        "parent": "todo/server/app",
        "summary": "Request and response records, generated from the contract.",
        "origin": "generated",
        "tech": ["python"],
        "metrics": {"loc": 15},
        "notes": [
            note(
                "rule",
                "Never edited by hand. Change the contract and regenerate.",
                ref("app/models_gen.py", (1, 1)),
            )
        ],
        "source": [ref("app/models_gen.py")],
        "layout": {"order": 5},
    },
    {
        "id": "todo/server/gen",
        "kind": "module",
        "name": "gen_models.py",
        "parent": "todo/server/tools",
        "summary": "Regenerates the model records from the OpenAPI contract.",
        "tech": ["python"],
        "metrics": {"loc": 18},
        "tags": ["tooling"],
        "notes": [
            note(
                "when",
                "Run by a developer after the contract changes.",
                ref("tools/gen_models.py", (1, 1)),
            )
        ],
        "source": [ref("tools/gen_models.py")],
        "visual": {"shape": "beacon", "params": {"height": 1.5}},
        "layout": {"order": 6},
        "x-example": "Keys that start with x- are allowed anywhere and ignored by readers.",
    },
    {
        "id": "todo/server/contract",
        "kind": "artifact",
        "name": "OpenAPI contract",
        "parent": "todo/server",
        "summary": "The published description of the REST API.",
        "notes": [
            note(
                "why",
                "Clients and the generated models both derive from this one file.",
                ref("contract/todo.openapi.json"),
            )
        ],
        "source": [ref("contract/*.json")],
        "tags": ["entry-point"],
        "attrs": {"format": "openapi-3.1"},
        "layout": {"order": 7},
    },
    {
        "id": "todo/db",
        "kind": "datastore",
        "name": "todo.db",
        "parent": "todo",
        "summary": "A SQLite file with one table.",
        "tech": ["sqlite"],
        "notes": [
            note(
                "how", "One table, `todo`, created on first connect.", ref("app/store.py", (17, 21))
            )
        ],
        "source": [ref("app/store.py", (17, 21))],
        "visual": {"params": {"bands": 1, "color": "accent-3"}},
    },
    {
        "id": "todo/outside",
        "kind": "cluster",
        "name": "Outside services",
        "parent": "todo",
        "summary": "Things the service talks to but does not own.",
        "notes": [note("why", "Keeps the top level to a few readable pieces.")],
    },
    {
        "id": "todo/mail",
        "kind": "external_service",
        "name": "Mail provider",
        "parent": "todo/outside",
        "summary": "An outside HTTP API that delivers e-mail.",
        "origin": "external",
        "notes": [
            note(
                "risk", "Outside our control: it can be slow or down.", ref("app/mailer.py", (5, 5))
            )
        ],
        "visual": {"params": {"ring": True}},
    },
    {
        "id": "todo/client",
        "kind": "actor",
        "name": "A client app",
        "parent": "todo",
        "summary": "Whoever sends requests: a phone app, a script, a person with curl.",
        "origin": "external",
        "notes": [note("why", "Every flow that adds or lists to-dos starts with this caller.")],
    },
    {
        "id": "todo/db/todo",
        "kind": "table",
        "name": "todo",
        "parent": "todo/db",
        "summary": "One row per to-do: id, title and an optional due date.",
        "tech": ["sqlite"],
        "visual": {"params": {"columns": 3}},
        "notes": [
            note("how", "Created on first connect if it is missing.", ref("app/store.py", (17, 21)))
        ],
        "source": [ref("app/store.py", (17, 21))],
    },
    {
        "id": "todo/server/tests",
        "kind": "package",
        "name": "tests",
        "parent": "todo/server",
        "summary": "Unit tests for the business rules.",
        "tech": ["python"],
        "tags": ["tooling"],
        "notes": [
            note("why", "The rules are tested without HTTP or a real database.", ref("tests"))
        ],
        "source": [ref("tests")],
        "layout": {"order": 8},
    },
    {
        "id": "todo/server/tests/service",
        "kind": "module",
        "name": "test_service.py",
        "parent": "todo/server/tests",
        "summary": "Checks that a blank title is refused and a good one is saved.",
        "tech": ["python"],
        "metrics": {"loc": 20},
        "notes": [
            note(
                "how",
                "Passes a fake store in, so nothing touches SQLite.",
                ref("tests/test_service.py", (8, 16)),
            )
        ],
        "source": [ref("tests/test_service.py")],
    },
    {
        "id": "todo/server/icons",
        "kind": "asset_set",
        "name": "icons",
        "parent": "todo/server/app",
        "summary": "Small icons the routes serve.",
        "notes": [
            note(
                "how",
                "Served by file name from the ICONS list, so an unlisted icon is never shown.",
                ref("app/api.py", (19, 20)),
            )
        ],
        "source": [ref("app/static/icons")],
    },
]

relationships = [
    {
        "kind": "loads",
        "from": "todo/server/api",
        "to": "todo/server/icons",
        "evidence": [ref("app/api.py", (20, 20))],
    },
    {
        "id": "http-api",
        "kind": "calls",
        "from": "todo/server/http",
        "to": "todo/server/api",
        "label": "routes",
        "evidence": [ref("app/api.py", (9, 16))],
    },
    {
        "id": "api-service",
        "kind": "depends_on",
        "from": "todo/server/api",
        "to": "todo/server/service",
        "evidence": [ref("app/api.py", (4, 6))],
    },
    {
        "id": "service-store",
        "kind": "depends_on",
        "from": "todo/server/service",
        "to": "todo/server/store",
        "evidence": [ref("app/service.py", (5, 5))],
    },
    {
        "id": "service-mailer",
        "kind": "depends_on",
        "from": "todo/server/service",
        "to": "todo/server/mailer",
        "evidence": [ref("app/service.py", (3, 3))],
    },
    {
        "id": "mailer-mail",
        "kind": "calls",
        "from": "todo/server/mailer",
        "to": "todo/mail",
        "label": "HTTPS",
        "attrs": {"protocol": "https"},
        "evidence": [ref("app/mailer.py", (12, 13))],
        "notes": [
            note("when", "Only for to-dos that have a due date.", ref("app/service.py", (16, 17)))
        ],
    },
    {
        "id": "service-audit",
        "kind": "notifies",
        "from": "todo/server/service",
        "to": "todo/server/audit",
        "label": "on_added",
        "evidence": [
            ref("app/service.py", (18, 19), "raised here"),
            ref("app/audit.py", (13, 13), "wired here"),
        ],
    },
    {
        "id": "store-reads",
        "kind": "reads",
        "from": "todo/server/store",
        "to": "todo/db/todo",
        "evidence": [ref("app/store.py", (30, 32))],
    },
    {
        "id": "store-writes",
        "kind": "writes",
        "from": "todo/server/store",
        "to": "todo/db/todo",
        "evidence": [ref("app/store.py", (23, 28))],
        "visual": {"params": {"flow": "forward", "width": 2}},
    },
    {
        "id": "api-contract",
        "kind": "implements",
        "from": "todo/server/api",
        "to": "todo/server/contract",
        "evidence": [ref("contract/todo.openapi.json")],
    },
    {
        "id": "http-publishes",
        "kind": "publishes",
        "from": "todo/server/http",
        "to": "todo/server/contract",
        "evidence": [ref("contract/todo.openapi.json")],
    },
    {
        "id": "gen-consumes",
        "kind": "consumes",
        "from": "todo/server/gen",
        "to": "todo/server/contract",
        "evidence": [ref("tools/gen_models.py", (10, 10))],
    },
    {
        "id": "gen-generates",
        "kind": "generates",
        "from": "todo/server/gen",
        "to": "todo/server/models",
        "evidence": [ref("tools/gen_models.py", (14, 14))],
    },
    {
        "kind": "depends_on",
        "from": "todo/server/service",
        "to": "todo/server/models",
        "evidence": [ref("app/service.py", (4, 4))],
    },
    {
        "id": "client-http",
        "kind": "calls",
        "from": "todo/client",
        "to": "todo/server/http",
        "label": "HTTP",
        "evidence": [ref("contract/todo.openapi.json")],
    },
    {
        "kind": "verifies",
        "from": "todo/server/tests/service",
        "to": "todo/server/service/add",
        "evidence": [ref("tests/test_service.py", (18, 20))],
    },
    {
        "kind": "extends",
        "from": "todo/server/store/sqlite",
        "to": "todo/server/store/base",
        "evidence": [ref("app/store.py", (16, 16))],
    },
]

groups = [
    {
        "id": "rt/host",
        "kind": "host",
        "name": "One small server",
        "summary": "Everything runs on a single machine.",
    },
    {
        "id": "rt/process",
        "kind": "process",
        "name": "todo-server",
        "parent": "rt/host",
        "summary": "The Python process that serves requests.",
        "members": [
            "todo/server/http",
            "todo/server/api",
            "todo/server/service",
            "todo/server/store",
            "todo/server/mailer",
            "todo/server/models",
            "todo/server/audit",
        ],
        "notes": [note("how", "SQLite runs inside this process. There is no database server.")],
    },
    {
        "id": "layer/edge",
        "kind": "layer",
        "name": "Edge",
        "order": 0,
        "members": ["todo/server/http", "todo/server/api"],
    },
    {
        "id": "layer/logic",
        "kind": "layer",
        "name": "Logic",
        "order": 1,
        "members": [
            "todo/server/service",
            "todo/server/mailer",
            "todo/server/models",
            "todo/server/audit",
        ],
    },
    {
        "id": "layer/data",
        "kind": "layer",
        "name": "Data",
        "order": 2,
        "members": ["todo/server/store", "todo/db"],
    },
    {
        "id": "domain/reminders",
        "kind": "domain",
        "name": "Reminders",
        "members": ["todo/server/mailer", "todo/mail"],
        "visual": {"params": {"color": "accent-4", "strength": 0.4}},
    },
]

flows = [
    {
        "id": "add-todo",
        "name": "A to-do is added",
        "trigger": "A client sends POST /todos.",
        "summary": "One request, top to bottom, with an optional reminder.",
        "steps": [
            {
                "at": "todo/server/http",
                "via": "client-http",
                "caption": "The request arrives.",
                "carries": "a title and maybe a due date",
            },
            {
                "at": "todo/server/api",
                "via": "http-api",
                "caption": "The route decodes the body.",
                "evidence": [ref("app/api.py", (9, 11))],
            },
            {
                "at": "todo/server/service/add",
                "via": "api-service",
                "caption": "The service checks the title.",
                "state": {"of": "todo/server/service", "to": "received"},
                "evidence": [ref("app/service.py", (13, 14))],
            },
            {
                "at": "todo/server/store",
                "via": "service-store",
                "caption": "The store builds the insert.",
            },
            {
                "at": "todo/db/todo",
                "via": "store-writes",
                "caption": "The row is written and committed.",
                "carries": "one new row",
                "state": {"of": "todo/server/service", "to": "saved"},
                "evidence": [ref("app/store.py", (23, 28))],
            },
            {
                "at": "todo/server/mailer",
                "via": "service-mailer",
                "caption": "A reminder is rendered.",
                "condition": "Only if the to-do has a due date.",
            },
            {
                "at": "todo/mail",
                "via": "mailer-mail",
                "caption": "The provider takes the e-mail.",
                "state": {"of": "todo/server/service", "to": "reminded"},
                "condition": "Only if the to-do has a due date.",
                "notes": [
                    note(
                        "risk",
                        "This call is inline, so the client waits for it.",
                        ref("app/service.py", (16, 17)),
                    )
                ],
            },
        ],
    },
    {
        "id": "add-todo-rejected",
        "name": "A blank to-do is refused",
        "trigger": "The title is empty or only spaces.",
        "forks": {"flow": "add-todo", "after": 3, "when": "The title is blank."},
        "steps": [
            {
                "at": "todo/server/service/add",
                "caption": "The service raises an error and stores nothing.",
                "state": {"of": "todo/server/service", "to": "rejected"},
                "evidence": [ref("app/service.py", (13, 14))],
            },
            {
                "at": "todo/server/api",
                "via": "api-service",
                "caption": "The route turns the error into a 400 response.",
            },
        ],
    },
    {
        "id": "contract-change",
        "name": "The contract changes",
        "trigger": "A developer edits the OpenAPI file.",
        "steps": [
            {"at": "todo/server/contract", "caption": "A schema gains a field."},
            {
                "at": "todo/server/gen",
                "via": "gen-consumes",
                "caption": "The generator reads the contract.",
            },
            {
                "at": "todo/server/models",
                "via": "gen-generates",
                "caption": "The records are rewritten.",
            },
        ],
    },
]

stories = [
    {
        "id": "todo/week-of-todos",
        "name": "A team keeps a to-do list",
        "actor": "a developer and their clients",
        "summary": "The contract is changed once, then clients add to-dos against it.",
        "beats": [
            {
                "kind": "flow",
                "flow": "contract-change",
                "caption": "The API gains a field before clients use it.",
            },
            {
                "kind": "repeat",
                "label": "once per to-do",
                "times": 3,
                "beats": [
                    {
                        "kind": "moment",
                        "caption": "A client decides what needs doing.",
                        "at": "todo/server/http",
                    },
                    {"kind": "flow", "flow": "add-todo"},
                    {
                        "kind": "choice",
                        "branches": [
                            {
                                "when": "the to-do has a due date",
                                "beats": [
                                    {
                                        "kind": "moment",
                                        "caption": "The reminder arrives by e-mail.",
                                        "at": "todo/mail",
                                    }
                                ],
                            },
                            {"when": "otherwise", "beats": []},
                        ],
                    },
                ],
            },
        ],
    },
    {
        "id": "add-a-todo",
        "name": "Someone adds a to-do",
        "actor": "A client app",
        "summary": "One request, which either saves a to-do or is refused.",
        "beats": [
            {
                "kind": "moment",
                "caption": "A person types a title and presses Add.",
                "at": "todo/client",
            },
            {
                "kind": "choice",
                "caption": "The service decides whether the title is usable.",
                "branches": [
                    {
                        "when": "The title has text.",
                        "beats": [{"kind": "flow", "flow": "add-todo"}],
                    },
                    {
                        "when": "The title is blank.",
                        "beats": [{"kind": "flow", "flow": "add-todo-rejected"}],
                    },
                ],
            },
        ],
    },
]

ATLAS = {
    "$schema": SCHEMA,
    "atlas_version": "0.2.0",
    "meta": {
        "title": "tinytodo",
        "description": "A synthetic example that uses every feature of the atlas format once.",
        "generated_at": "2026-12-11T00:00:00Z",
        "generator": {"name": "hand-written", "version": "0.1.0"},
    },
    "extensions": [{"pack": "core", "version": "0.1"}],
    "sources": [SOURCE],
    "entities": entities,
    "relationships": relationships,
    "groups": groups,
    "flows": flows,
    "stories": stories,
    "constraints": [
        {
            "id": "sql-only-in-store",
            "text": "Only the data layer may touch the database.",
            "forbid_from": {"group": "layer/edge"},
            "forbid_to": {"kind": "datastore"},
            "kinds": ["reads", "writes"],
        }
    ],
    "metric_defs": {"loc": {"label": "Lines of code", "unit": "lines"}},
    "styles": [
        {
            "match": {"kind": "module"},
            "visual": {
                "params": {
                    "height": {"bind": "metrics.loc", "scale": "log", "range": [0.5, 4]},
                    "color": {"bind": "tech.0", "scale": "categorical"},
                }
            },
        },
        {"match": {"origin": "generated"}, "visual": {"params": {"surface": "hologram"}}},
        {"match": {"group": "domain/reminders"}, "visual": {"params": {"animation": "pulse"}}},
        {
            "applies_to": "relationships",
            "match": {"kind": ["reads", "writes"]},
            "visual": {"params": {"color": "accent-3"}},
        },
        {
            "applies_to": "groups",
            "match": {"kind": "layer"},
            "visual": {"shape": "fence", "params": {"color": "muted"}},
        },
    ],
    "layout": {"strategy": "factory", "seed": 7},
    "theme": {"name": "paper", "tokens": {"accent-3": "#2f7fb0"}},
}

MAILER = {
    "$schema": SCHEMA,
    "atlas_version": "0.2.0",
    "meta": {
        "title": "tinytodo: mailer.py",
        "description": "Child atlas linked from the tiny example.",
    },
    "sources": [SOURCE],
    "entities": [
        {
            "id": "mailer/render",
            "kind": "symbol",
            "name": "render",
            "summary": "Builds the reminder text.",
            "notes": [
                note(
                    "how",
                    "A single formatted line, encoded as bytes.",
                    ref("app/mailer.py", (8, 9)),
                )
            ],
            "source": [ref("app/mailer.py", (8, 9))],
        },
        {
            "id": "mailer/send",
            "kind": "symbol",
            "name": "send_reminder",
            "summary": "Posts the rendered reminder to the provider.",
            "notes": [
                note("risk", "No timeout is set on the request.", ref("app/mailer.py", (12, 13)))
            ],
            "source": [ref("app/mailer.py", (12, 13))],
        },
    ],
    "relationships": [
        {
            "kind": "depends_on",
            "from": "mailer/send",
            "to": "mailer/render",
            "evidence": [ref("app/mailer.py", (13, 13))],
        },
    ],
}

if __name__ == "__main__":
    project = HERE / "project"
    files = source_files(project, SOURCE["ignore"])
    ATLAS["sources"] = [dict(SOURCE)]
    # Asset counts are measured, never typed.
    apply_metrics(ATLAS, {S: project}, {S: files})
    for line in apply_team(ATLAS, {S: project}, {S: files}).lines():
        print(f"team: {line}")
    MAILER["sources"] = ATLAS["sources"]
    # Role tags and triggers the deterministic rules can tell, as `codeatlas enrich` adds them.
    ATLAS, _ = enrich_atlas(ATLAS)
    MAILER, _ = enrich_atlas(MAILER)
    for name, doc in (("tiny.atlas.json", ATLAS), ("mailer.atlas.json", MAILER)):
        (HERE / name).write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
        print(f"wrote {name}")
