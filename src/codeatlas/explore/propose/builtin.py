"""Built-in Tier-0 proposers: zero-LLM extractors for structure, metadata, and links."""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from ...paths import covers, normalise
from ..fragments import merge_fragments
from ..refs import Ref, fold
from ..surveytext import place_of
from ..workspace import Workspace
from .rules import (
    ENGINE_FAMILY,
    NO_ROLE_WORDS,
    PROVIDER_SDKS,
    ROLE_TAGS,
    TAG_ROLES,
    TRIGGERS,
    ProposeContext,
    engine_family,
    normalize_engine,
    proposer,
    role_word,
    run_proposers,
    set_prov,
    tokens_of,
)

_MANIFEST_FILES = (
    "pyproject.toml",
    "requirements.txt",
    "package.json",
    "go.mod",
    "Cargo.toml",
)
_COMPOSE_RE = re.compile(r"(^|/)(docker-)?compose[^/]*\.ya?ml$", re.I)
_SQL_TABLE_RE = re.compile(
    r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"
    r"(?:[`\"\[]?([A-Za-z_]\w*)[`\"\]]?\.)?[`\"\[]?([A-Za-z_]\w*)[`\"\]]?",
    re.I,
)
_ORM_TABLE_RE = re.compile(
    r"^(?:class\s+([A-Z]\w+)\([^)]*(?:Model|Base|SQLModel)[^)]*\)|model\s+([A-Z]\w+)\s*\{)",
    re.M,
)
_CRON_RE = re.compile(
    r"(@(?:hourly|daily|weekly|monthly|yearly)|"
    r"\b(?:every\s+\d+\s+(?:seconds?|minutes?|hours?|days?))\b|"
    r"(?:['\"](?:\*|[0-9,*/-]+)\s+(?:\*|[0-9,*/-]+)\s+(?:\*|[0-9,*/-]+)\s+"
    r"(?:\*|[0-9,*/-]+)\s+(?:\*|[0-9,*/-]+)['\"]))",
    re.I,
)
_DSN_RE = re.compile(
    r"(postgresql|postgres|mongodb|redis|mysql|amqp|kafka|nats|sqlite)://([^\s'\"/]+)?",
    re.I,
)
_ROUTE_HINTS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("mcp", re.compile(r"@[\w.]*tool\b|McpServer|FastMCP|Server\(", re.I)),
    ("graphql", re.compile(r"\b(?:type\s+Query|gql`|strawberry\.type|graphene\.)", re.I)),
    ("grpc", re.compile(r"\bservice\s+\w+\s*\{|\bgrpc\.server|add_.*Servicer_to_server\b", re.I)),
    ("websocket", re.compile(r"@[\w.]*websocket\b|WebSocketServer|\bws\.Server\b", re.I)),
    ("cli", re.compile(r"\bArgumentParser\(|@click\.(?:command|group)\b|add_parser\(", re.I)),
    (
        "http",
        re.compile(
            r"@(?:app|router|bp)\.(?:get|post|put|delete|patch|route)\("
            r"|\b(?:app|router)\.(?:get|post|put|delete|use)\("
            r"|\bhttp\.Handle(?:Func)?\(",
            re.I,
        ),
    ),
)
_WORKER_RE = re.compile(
    r"@[\w.]*task\b|Celery\(|Worker\(|BullMQ|APScheduler|BackgroundTasks\b|cron\.schedule",
    re.I,
)

_ENTRY_TRIGGER_MAP: dict[str, str] = {
    "person": "person",
    "cli": "person",
    "ui": "person",
    "request": "request",
    "http": "request",
    "api": "request",
    "rpc": "request",
    "grpc": "request",
    "graphql": "request",
    "websocket": "request",
    "timer": "timer",
    "cron": "timer",
    "schedule": "timer",
    "event": "event",
    "queue": "event",
    "webhook": "event",
    "consumer": "event",
    "signal": "event",
    "pipeline": "pipeline",
    "ci": "pipeline",
    "build": "pipeline",
    "lifecycle": "lifecycle",
    "startup": "lifecycle",
    "shutdown": "lifecycle",
}


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9-]+", "-", text.lower()).strip("-") or "item"


def _source_paths(entity: dict[str, Any], source_id: str) -> list[str]:
    out: list[str] = []
    for ref in entity.get("source", []) or []:
        if ref.get("source") == source_id and ref.get("lines") is None and ref.get("path"):
            out.append(normalise(str(ref["path"])))
    return out


def _covered_files(
    entity: dict[str, Any], files_by_source: dict[str, list[str]]
) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for ref in entity.get("source", []) or []:
        sid = ref.get("source")
        pat = normalise(str(ref.get("path", "")))
        if not sid or not pat or ref.get("lines") is not None:
            continue
        for f in files_by_source.get(sid, []):
            if covers(pat, f):
                out.append((sid, f))
    return out


def _manifest_text(ctx: ProposeContext, source_id: str) -> list[tuple[str, str]]:
    files = ctx.source_files(source_id)
    found: list[tuple[str, str]] = []
    for rel in files:
        if rel.rsplit("/", 1)[-1] in _MANIFEST_FILES or _COMPOSE_RE.search(rel):
            text = ctx.read_text(source_id, rel)
            if text:
                found.append((rel, text))
    return found


def _entity_text(ctx: ProposeContext, entity: dict[str, Any], limit: int = 8) -> str:
    files = {sid: ctx.source_files(sid) for sid in ctx.sources()}
    chunks: list[str] = []
    for sid, rel in _covered_files(entity, files)[:limit]:
        text = ctx.read_text(sid, rel, max_bytes=32_000)
        if text:
            chunks.append(text)
    return "\n".join(chunks)


def _detect_engine_tokens(text: str) -> list[str]:
    hits: list[str] = []
    lowered = text.lower()
    for candidate in sorted({*ENGINE_FAMILY, "postgres", "mongo", "mssql", "rabbit", "elastic"}):
        if re.search(rf"(?<![a-z0-9]){re.escape(candidate)}(?![a-z0-9])", lowered):
            canon = normalize_engine(candidate)
            if canon in ENGINE_FAMILY and canon not in hits:
                hits.append(canon)
    return hits


@proposer("split", order=10, description="Propose child entities for large uncovered subfolders.")
def propose_split(ctx: ProposeContext) -> None:
    children_of: dict[str, list[str]] = defaultdict(list)
    for entity in ctx.doc.get("entities", []):
        if entity.get("parent") and entity.get("id"):
            children_of[str(entity["parent"])].append(str(entity["id"]))
    for source_id in ctx.sources():
        survey = ctx.surveys.get(source_id, {})
        files: dict[str, int] = survey.get("files", {})
        if not files:
            continue
        for entity in ctx.doc.get("entities", []):
            eid = str(entity.get("id") or "")
            if (
                not eid
                or children_of.get(eid)
                or entity.get("kind") in ("datastore", "external_service", "table")
            ):
                continue
            paths = _source_paths(entity, source_id)
            if not paths:
                continue
            owned = [(p, loc) for p, loc in files.items() if any(covers(pat, p) for pat in paths)]
            if len(owned) < 12 and sum(loc for _, loc in owned) < 1500:
                continue
            prefix = "" if paths[0] in (".", "*") else paths[0].rstrip("/") + "/"
            buckets: dict[str, list[tuple[str, int]]] = defaultdict(list)
            for p, loc in owned:
                rest = p[len(prefix) :] if prefix and p.startswith(prefix) else p
                if "/" not in rest:
                    continue
                sub = rest.split("/", 1)[0]
                buckets[f"{prefix}{sub}"].append((p, loc))
            for folder, items in sorted(buckets.items()):
                if len(items) < 3:
                    continue
                cid = f"{eid}/{_slug(folder.rsplit('/', 1)[-1])}"
                cand = {
                    "id": cid,
                    "kind": "module",
                    "name": folder.rsplit("/", 1)[-1],
                    "parent": eid,
                    "source": [{"source": source_id, "path": folder}],
                    "summary": f"Proposed split for {folder} ({len(items)} files).",
                }
                set_prov(cand, "entity", "propose", "rule:split", f"{len(items)} files")
                ctx.add_entity(cand, by="split")


@proposer(
    "stores", order=20, description="Detect datastores/brokers and normalise engine metadata."
)
def propose_stores(ctx: ProposeContext) -> None:
    for entity in ctx.doc.get("entities", []):
        if entity.get("kind") not in ("datastore", "broker"):
            continue
        attrs = entity.setdefault("attrs", {})
        if "engine" in attrs and isinstance(attrs["engine"], str):
            norm = normalize_engine(attrs["engine"])
            if norm != attrs["engine"]:
                attrs["engine"] = norm
                set_prov(entity, "attrs.engine", "propose", "rule:engine-alias")
                ctx.bump("stores")
        if "engine" not in attrs:
            text = " ".join([
                str(entity.get("id", "")),
                str(entity.get("name", "")),
                " ".join(entity.get("tech", [])),
            ])
            detected = _detect_engine_tokens(text)
            if detected:
                attrs["engine"] = detected[0]
                set_prov(entity, "attrs.engine", "propose", "rule:store-token")
                ctx.bump("stores")
        if isinstance(attrs.get("engine"), str) and "family" not in attrs:
            fam = engine_family(attrs["engine"])
            if fam:
                attrs["family"] = fam
                set_prov(entity, "attrs.family", "propose", "rule:engine-family")
                ctx.bump("stores")

    known_engines = {
        normalize_engine(str(e.get("attrs", {}).get("engine", "")))
        for e in ctx.doc.get("entities", [])
        if e.get("kind") in ("datastore", "broker")
    }
    for source_id in ctx.sources():
        for rel, text in _manifest_text(ctx, source_id):
            for match in _DSN_RE.finditer(text):
                eng = normalize_engine(match.group(1))
                if eng in known_engines:
                    continue
                fam = engine_family(eng)
                # A queue is a datastore too (no broker kind in the schema); its role tag says so.
                cand = {
                    "id": f"{source_id}/{eng}",
                    "kind": "datastore",
                    "name": eng,
                    "attrs": {"engine": eng, **({"family": fam} if fam else {})},
                    "tags": ["role:queue" if fam == "queue" else "role:storage"],
                    "source": [{"source": source_id, "path": rel}],
                }
                set_prov(cand, "entity", "propose", f"rule:dsn:{rel}")
                if ctx.add_entity(cand, by="stores"):
                    known_engines.add(eng)


@proposer("tables", order=30, description="Detect SQL and ORM table definitions.")
def propose_tables(ctx: ProposeContext) -> None:
    for source_id in ctx.sources():
        for rel in ctx.source_files(source_id):
            low = rel.lower()
            if not (
                low.endswith(".sql") or low.endswith(".prisma") or "model" in low or "schema" in low
            ):
                continue
            text = ctx.read_text(source_id, rel)
            if not text:
                continue
            owner = ctx.owner_of(source_id, rel)
            # ``schema.table``: the schema alone is not a table (``accounting."order"``).
            names = [
                f"{m.group(1)}.{m.group(2)}" if m.group(1) else m.group(2)
                for m in _SQL_TABLE_RE.finditer(text)
            ]
            names += [m.group(1) or m.group(2) for m in _ORM_TABLE_RE.finditer(text)]
            seen: set[str] = set()
            for name in names:
                slug = _slug(name)
                if not name or slug in seen:
                    continue
                seen.add(slug)
                prefix = f"{owner}/" if owner else f"{source_id}/"
                cand: dict[str, Any] = {
                    "id": f"{prefix}{slug}",
                    "kind": "table",
                    "name": name,
                    "source": [{"source": source_id, "path": rel}],
                }
                if owner:
                    cand["parent"] = owner
                set_prov(cand, "entity", "propose", f"rule:table:{rel}")
                ctx.add_entity(cand, by="tables")


@proposer("interfaces", order=40, description="Infer interface protocols and surface candidates.")
def propose_interfaces(ctx: ProposeContext) -> None:
    for entity in ctx.doc.get("entities", []):
        if entity.get("kind") != "interface" and "entry-point" not in entity.get("tags", []):
            continue
        attrs = entity.setdefault("attrs", {})
        if "protocol" in attrs:
            continue
        snippet = " ".join([
            str(entity.get("name", "")),
            str(entity.get("summary", "")),
            _entity_text(ctx, entity, limit=4),
        ])
        for proto, pattern in _ROUTE_HINTS:
            if pattern.search(snippet):
                attrs["protocol"] = proto
                set_prov(entity, "attrs.protocol", "propose", f"rule:interface:{proto}")
                ctx.bump("interfaces")
                break

    for source_id in ctx.sources():
        survey = ctx.surveys.get(source_id, {})
        for entry in survey.get("entries", []):
            rel = str(entry.get("path", ""))
            if not rel:
                continue
            owner = ctx.owner_of(source_id, rel)
            if owner:
                continue
            kind_hint = str(entry.get("kind", "")).lower()
            proto = (
                "cli"
                if kind_hint == "cli"
                else "http"
                if kind_hint in ("http", "route", "api")
                else None
            )
            if not proto:
                continue
            cand = {
                "id": f"{source_id}/{_slug(Path(rel).stem)}-iface",
                "kind": "interface",
                "name": f"{Path(rel).stem} ({proto})",
                "attrs": {"protocol": proto, "trigger": "person" if proto == "cli" else "request"},
                "tags": ["entry-point"],
                "source": [{"source": source_id, "path": rel}],
            }
            set_prov(cand, "entity", "propose", f"rule:survey-entry:{rel}")
            ctx.add_entity(cand, by="interfaces")


@proposer(
    "triggers", order=50, description="Populate attrs.trigger and attrs.schedule from entries."
)
def propose_triggers(ctx: ProposeContext) -> None:
    entry_by_path: dict[tuple[str, str], str] = {}
    for sid in ctx.sources():
        for entry in ctx.surveys.get(sid, {}).get("entries", []):
            if entry.get("path") and entry.get("trigger_kind"):
                norm = normalise(str(entry["path"]))
                entry_by_path[(sid, norm)] = str(entry["trigger_kind"]).lower()

    files = {sid: ctx.source_files(sid) for sid in ctx.sources()}
    for entity in ctx.doc.get("entities", []):
        tags = set(entity.get("tags", []))
        is_entry = (
            "entry-point" in tags
            or "minor-entry" in tags
            or entity.get("kind") == "interface"
        )
        if not is_entry:
            continue
        attrs = entity.setdefault("attrs", {})
        if "trigger" not in attrs:
            raw = ""
            for sid, rel in _covered_files(entity, files):
                if (sid, rel) in entry_by_path:
                    raw = entry_by_path[(sid, rel)]
                    break
            if not raw and isinstance(attrs.get("protocol"), str):
                raw = attrs["protocol"]
            if not raw:
                raw = " ".join(
                    [str(entity.get("name", "")), str(entity.get("summary", ""))]
                ).lower()
            mapped = _ENTRY_TRIGGER_MAP.get(raw)
            if not mapped:
                for tok in tokens_of(raw):
                    if tok in _ENTRY_TRIGGER_MAP:
                        mapped = _ENTRY_TRIGGER_MAP[tok]
                        break
            if mapped and mapped in TRIGGERS:
                attrs["trigger"] = mapped
                set_prov(entity, "attrs.trigger", "propose", f"rule:trigger:{mapped}")
                ctx.bump("triggers")
        if attrs.get("trigger") == "timer" and "schedule" not in attrs:
            text = _entity_text(ctx, entity, limit=4)
            m = _CRON_RE.search(text)
            if m:
                attrs["schedule"] = m.group(1).strip("'\"")
                set_prov(entity, "attrs.schedule", "propose", "rule:cron")
                ctx.bump("triggers")


@proposer("jobs", order=60, description="Detect background worker and scheduled job modules.")
def propose_jobs(ctx: ProposeContext) -> None:
    for source_id in ctx.sources():
        for rel in ctx.source_files(source_id):
            if place_of(rel) != "main":
                continue
            text = ctx.read_text(source_id, rel, max_bytes=32_000)
            if not text or not (_WORKER_RE.search(text) or _CRON_RE.search(text)):
                continue
            owner = ctx.owner_of(source_id, rel)
            if owner:
                ent = ctx.entities_by_id().get(owner)
                if ent is not None:
                    attrs = ent.setdefault("attrs", {})
                    if "trigger" not in attrs:
                        trig = "timer" if _CRON_RE.search(text) else "event"
                        attrs["trigger"] = trig
                        set_prov(ent, "attrs.trigger", "propose", f"rule:job:{rel}")
                        ctx.bump("jobs")
                continue
            trig = "timer" if _CRON_RE.search(text) else "event"
            role = "role:scheduler" if trig == "timer" else "role:worker"
            cand = {
                "id": f"{source_id}/{_slug(Path(rel).stem)}-job",
                "kind": "module",
                "name": Path(rel).stem,
                "attrs": {"trigger": trig},
                "tags": ["minor-entry", role],
                "source": [{"source": source_id, "path": rel}],
            }
            set_prov(cand, "entity", "propose", f"rule:job:{rel}")
            ctx.add_entity(cand, by="jobs")


@proposer(
    "roles", order=70, description="Assign canonical core role:* tags where clear from evidence."
)
def propose_roles(ctx: ProposeContext) -> None:
    valid_roles = set(ROLE_TAGS)
    for entity in ctx.doc.get("entities", []):
        tags = list(entity.get("tags", []))
        if any(t.startswith("role:") for t in tags):
            continue
        role, reason = _infer_role(entity)
        if role and role in valid_roles:
            entity["tags"] = [*tags, role]
            set_prov(entity, "tags.role", "propose", reason)
            ctx.bump("roles")


def _infer_role(entity: dict[str, Any]) -> tuple[str | None, str]:
    kind = str(entity.get("kind") or "")
    if kind in ("system", "repository", "cluster", "actor"):
        return None, ""
    if kind == "broker":
        return "role:queue", "kind:broker"
    if kind == "datastore":
        eng = normalize_engine(str(entity.get("attrs", {}).get("engine", "")))
        fam = ENGINE_FAMILY.get(eng)
        if fam == "kv":
            return "role:cache", f"engine:{eng}"
        if fam == "search":
            return "role:search", f"engine:{eng}"
        if fam == "queue":
            return "role:queue", f"engine:{eng}"
        return "role:storage", "kind:datastore"

    for tag, role in TAG_ROLES.items():
        if tag in entity.get("tags", []):
            return role, f"tag:{tag}"

    paths = [normalise(str(r.get("path", ""))) for r in entity.get("source", []) if r.get("path")]
    places = {place_of(p) for p in paths if p not in ("", ".")}
    if places == {"tests"}:
        return "role:tests", "place:tests"
    if places and places <= {"tooling", "examples"}:
        return "role:tooling", "place:tooling"

    # Only the thing's own words: its name, the last part of its id, then the last part of each
    # folder or file it covers. Its parents' words describe the parents (everything under
    # shop/telemetry is not telemetry code; a frontend's end-to-end tests are tests, not UI).
    own = [str(entity.get("name", "")), str(entity.get("id", "")).rsplit("/", 1)[-1]]
    # The tests that go with a file say nothing about it (``context.go``, ``context_test.go``).
    about = [p for p in paths if place_of(p) != "tests"] or paths
    files = [p.rstrip("/").rsplit("/", 1)[-1].split(".", 1)[0] for p in about]
    if NO_ROLE_WORDS & {token for text in own + files for token in tokens_of(text)}:
        return None, ""
    # What it is called says more than what one of its files is called.
    near = frozenset(tokens_of(str(entity.get("id", ""))))
    for text in own + files:
        if (found := role_word(text, near)) is not None:
            return found[0], f"keyword:{found[1]}"
    return None, ""


@proposer(
    "links_refs", order=80, description="Lift survey file references onto candidate relationships."
)
def propose_links_refs(ctx: ProposeContext) -> None:
    for source_id in ctx.sources():
        survey = ctx.surveys.get(source_id)
        if not survey or not survey.get("references"):
            continue
        refs = [Ref.from_row(row) for row in survey["references"]]
        candidates, _ = fold(refs, ctx.doc, source_id)
        for cand in candidates:
            if cand.have:
                continue
            if "path" not in cand.bases and cand.count < 2:
                continue
            rel = cand.to_relationship(source_id)
            set_prov(rel, "relationship", "propose", "rule:refs")
            ctx.add_relationship(rel, by="links_refs")


@proposer(
    "links_compose", order=90, description="Extract depends_on edges from docker-compose services."
)
def propose_links_compose(ctx: ProposeContext) -> None:
    by_name = {
        _slug(str(e.get("name", ""))): str(e["id"])
        for e in ctx.doc.get("entities", [])
        if e.get("id")
    }
    for e in ctx.doc.get("entities", []):
        if e.get("id"):
            by_name.setdefault(_slug(str(e["id"]).rsplit("/", 1)[-1]), str(e["id"]))

    for source_id in ctx.sources():
        for rel, text in _manifest_text(ctx, source_id):
            if not _COMPOSE_RE.search(rel):
                continue
            service: str | None = None
            in_deps = False
            for raw in text.splitlines():
                if not raw.strip() or raw.lstrip().startswith("#"):
                    continue
                indent = len(raw) - len(raw.lstrip(" "))
                stripped = raw.strip()
                if indent == 2 and stripped.endswith(":") and not stripped.startswith("-"):
                    service = _slug(stripped[:-1])
                    in_deps = False
                elif indent == 4 and stripped.startswith("depends_on:"):
                    in_deps = True
                elif indent <= 4:
                    in_deps = False
                elif in_deps and service and stripped.startswith("-"):
                    dep = _slug(stripped.lstrip("- ").split(":", 1)[0])
                    src_id = by_name.get(service)
                    dst_id = by_name.get(dep)
                    if src_id and dst_id and src_id != dst_id:
                        item = {
                            "id": f"{src_id}-uses-{dst_id}",
                            "kind": "depends_on",
                            "from": src_id,
                            "to": dst_id,
                            "evidence": [{"source": source_id, "path": rel}],
                        }
                        set_prov(item, "relationship", "propose", f"rule:compose:{rel}")
                        ctx.add_relationship(item, by="links_compose")


@proposer("links_literals", order=100, description="Detect DSN and service URL references in code.")
def propose_links_literals(ctx: ProposeContext) -> None:
    stores_by_engine: dict[str, str] = {}
    for entity in ctx.doc.get("entities", []):
        eng = entity.get("attrs", {}).get("engine")
        if eng and entity.get("id"):
            stores_by_engine.setdefault(normalize_engine(str(eng)), str(entity["id"]))
    if not stores_by_engine:
        return
    for source_id in ctx.sources():
        for rel in ctx.source_files(source_id):
            owner = ctx.owner_of(source_id, rel)
            if not owner:
                continue
            text = ctx.read_text(source_id, rel, max_bytes=32_000)
            if not text:
                continue
            for m in _DSN_RE.finditer(text):
                eng = normalize_engine(m.group(1))
                target = stores_by_engine.get(eng)
                if not target or target == owner:
                    continue
                item = {
                    "id": f"{owner}-uses-{target}",
                    "kind": "depends_on",
                    "from": owner,
                    "to": target,
                    "evidence": [{"source": source_id, "path": rel}],
                }
                set_prov(item, "relationship", "propose", f"rule:dsn:{eng}")
                ctx.add_relationship(item, by="links_literals")


@proposer(
    "links_tests", order=110, description="Propose verifies links from test modules to targets."
)
def propose_links_tests(ctx: ProposeContext) -> None:
    for source_id in ctx.sources():
        survey = ctx.surveys.get(source_id)
        if not survey or not survey.get("references"):
            continue
        refs = [Ref.from_row(row) for row in survey["references"]]
        test_refs = [
            r
            for r in refs
            if place_of(r.from_path) == "tests" and place_of(r.to_path) == "main"
        ]
        candidates, _ = fold(test_refs, ctx.doc, source_id)
        for cand in candidates:
            item = {
                "id": f"{cand.from_}-verifies-{cand.to}",
                "kind": "verifies",
                "from": cand.from_,
                "to": cand.to,
                "evidence": [
                    {"source": source_id, "path": r.from_path, "lines": [r.line, r.line]}
                    for r in cand.examples
                ],
            }
            set_prov(item, "relationship", "propose", "rule:test-ref")
            ctx.add_relationship(item, by="links_tests")


@proposer(
    "provider", order=120, description="Tag entities and propose external services for known SDKs."
)
def propose_provider(ctx: ProposeContext) -> None:
    existing_providers = {
        str(e.get("attrs", {}).get("provider", "")).lower(): str(e["id"])
        for e in ctx.doc.get("entities", [])
        if e.get("id") and e.get("attrs", {}).get("provider")
    }
    for source_id in ctx.sources():
        for rel, text in _manifest_text(ctx, source_id):
            lowered = text.lower()
            for sdk, (prov, kind, role) in PROVIDER_SDKS.items():
                if not re.search(rf"(?<![a-z0-9_-]){re.escape(sdk)}(?![a-z0-9_-])", lowered):
                    continue
                if prov in existing_providers:
                    continue
                cand = {
                    "id": f"{source_id}/{prov}",
                    "kind": kind,
                    "name": prov,
                    "attrs": {"provider": prov},
                    "tags": [role],
                    "source": [{"source": source_id, "path": rel}],
                }
                set_prov(cand, "entity", "propose", f"rule:sdk:{sdk}")
                if ctx.add_entity(cand, by="provider"):
                    existing_providers[prov] = cand["id"]


def propose_workspace(
    work: Workspace, *, only: Iterable[str] | None = None
) -> dict[str, Any]:
    """Run Tier-0 proposers across a workspace's fragments, surveys, and source roots."""
    fragments, _ = work.read_fragments()
    doc, _ = merge_fragments(fragments) if fragments else ({}, [])
    surveys = {sid: s for sid in work.roots if (s := work.read_survey(sid)) is not None}
    ctx = ProposeContext(doc=doc, surveys=surveys, roots=dict(work.roots))
    return run_proposers(ctx, only=only)
