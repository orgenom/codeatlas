"""Canonical Tier-0 vocabularies, provenance helpers, and the proposer registry."""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ...ownership import Owners
from ...registry import Registry

#: Canonical trigger kinds for entry points and flows.
TRIGGERS: tuple[str, ...] = ("person", "request", "timer", "event", "pipeline", "lifecycle")

#: Canonical transport / wire / invocation protocols.
PROTOCOLS: tuple[str, ...] = (
    "http",
    "grpc",
    "graphql",
    "websocket",
    "sse",
    "sql",
    "redis",
    "amqp",
    "kafka",
    "nats",
    "smtp",
    "cli",
    "ipc",
    "mcp",
    "stdio",
    "file",
    "in-process",
)

#: Common aliases normalised to canonical OTel-style engine spellings.
ENGINE_ALIASES: dict[str, str] = {
    "postgres": "postgresql",
    "pg": "postgresql",
    "psql": "postgresql",
    "psycopg": "postgresql",
    "psycopg2": "postgresql",
    "psycopg3": "postgresql",
    "asyncpg": "postgresql",
    "mongo": "mongodb",
    "mongoose": "mongodb",
    "pymongo": "mongodb",
    "mssql": "sqlserver",
    "sql-server": "sqlserver",
    "elastic": "elasticsearch",
    "es": "elasticsearch",
    "rabbit": "rabbitmq",
    "rmq": "rabbitmq",
    "pika": "rabbitmq",
    "sqlite3": "sqlite",
    "aiosqlite": "sqlite",
    "ioredis": "redis",
    "redis-py": "redis",
    "maria": "mariadb",
    "opensearch-py": "opensearch",
    "qdrant-client": "qdrant",
}

#: Engine -> broad storage/messaging family.
ENGINE_FAMILY: dict[str, str] = {
    "postgresql": "relational",
    "mysql": "relational",
    "mariadb": "relational",
    "sqlite": "relational",
    "sqlserver": "relational",
    "cockroachdb": "relational",
    "duckdb": "relational",
    "mongodb": "document",
    "dynamodb": "document",
    "firestore": "document",
    "couchdb": "document",
    "redis": "kv",
    "valkey": "kv",
    "memcached": "kv",
    "etcd": "kv",
    "kafka": "queue",
    "rabbitmq": "queue",
    "nats": "queue",
    "pulsar": "queue",
    "sqs": "queue",
    "elasticsearch": "search",
    "opensearch": "search",
    "meilisearch": "search",
    "typesense": "search",
    "solr": "search",
    "clickhouse": "analytics",
    "bigquery": "analytics",
    "snowflake": "analytics",
    "timescaledb": "analytics",
    "influxdb": "analytics",
    "prometheus": "analytics",
    "neo4j": "graph",
    "memgraph": "graph",
    "qdrant": "vector",
    "weaviate": "vector",
    "chroma": "vector",
    "milvus": "vector",
    "pinecone": "vector",
    "pgvector": "vector",
    "s3": "blob",
    "gcs": "blob",
    "minio": "blob",
    "filesystem": "blob",
}

#: All canonical core ``role:*`` tags matching ``packs/core/tags.json``.
ROLE_TAGS: tuple[str, ...] = (
    "role:ui",
    "role:bot",
    "role:client",
    "role:gateway",
    "role:notify",
    "role:scheduler",
    "role:worker",
    "role:storage",
    "role:cache",
    "role:search",
    "role:migration",
    "role:queue",
    "role:agent",
    "role:model",
    "role:tools",
    "role:prompts",
    "role:core",
    "role:library",
    "role:schema",
    "role:config",
    "role:plugin",
    "role:driver",
    "role:capture",
    "role:auth",
    "role:telemetry",
    "role:tests",
    "role:tooling",
    "role:none",
)

#: Role tag -> the words that say it in a name. Where a name holds several, its last one counts
#: (a ``queue worker`` is a worker), so a word belongs to one role only.
ROLE_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "role:tests",
        ("test", "tests", "testing", "e2e", "spec", "specs", "cypress", "playwright", "fixtures"),
    ),
    (
        "role:auth",
        (
            *("auth", "oauth", "oidc", "jwt", "rbac", "acl", "login", "sso"),
            *("authentication", "authorization", "permissions", "identity"),
        ),
    ),
    ("role:migration", ("migration", "migrations", "migrate", "alembic", "flyway", "liquibase")),
    (
        "role:telemetry",
        (
            *("telemetry", "metrics", "tracing", "otel", "opentelemetry", "observability", "opamp"),
            *("logging", "logger", "monitoring", "healthcheck", "healthchecks"),
        ),
    ),
    ("role:scheduler", ("scheduler", "cron", "schedule", "beat", "ticker")),
    (
        "role:worker",
        (
            *("worker", "workers", "consumer", "consumers", "celery", "bullmq", "sidekiq"),
            *("job", "jobs"),
        ),
    ),
    ("role:queue", ("queue", "broker", "kafka", "rabbitmq", "nats", "pubsub", "amqp")),
    ("role:cache", ("cache", "cached", "redis", "valkey", "memcached")),
    ("role:search", ("search", "indexer", "elasticsearch", "opensearch", "solr", "meilisearch")),
    (
        "role:notify",
        ("notify", "notification", "notifications", "mailer", "email", "mail", "sms", "webhook"),
    ),
    ("role:gateway", ("gateway", "gateways", "proxy", "ingress", "bff", "envoy", "nginx")),
    (
        "role:ui",
        (
            *("ui", "frontend", "pages", "screens", "views", "components", "web"),
            *(
                "page",
                "screen",
                "component",
                "widgets",
                "dashboard",
                "dashboards",
                "styles",
                "css",
                "scss",
            ),
        ),
    ),
    ("role:bot", ("bot", "discord", "slack", "telegram")),
    ("role:agent", ("agent", "agents", "orchestrator", "swarm")),
    ("role:tools", ("mcp",)),
    ("role:prompts", ("prompt", "prompts")),
    ("role:model", ("inference", "training", "llm", "llms", "embedding", "embeddings")),
    ("role:capture", ("capture", "recorder", "recording", "webcam", "audio", "video")),
    ("role:driver", ("driver", "drivers", "hardware", "device", "serial", "gpio")),
    ("role:plugin", ("plugin", "plugins", "extension", "extensions", "addon", "addons")),
    (
        "role:schema",
        (
            *("schema", "schemas", "proto", "protos", "protobuf", "openapi", "dto", "contract"),
            *("dtos", "contracts", "types", "genproto", "vocabulary"),
        ),
    ),
    (
        "role:config",
        (
            *("config", "configs", "settings", "feature_flags", "flagd", "wiring"),
            *("configuration", "flags"),
        ),
    ),
    (
        "role:storage",
        (
            *("storage", "persistence", "repository", "repo", "dao", "database", "db", "blob"),
            "repositories",
        ),
    ),
    ("role:client", ("client", "clients", "adapter", "adapters", "connector", "connectors", "sdk")),
    (
        "role:library",
        ("lib", "library", "shared", "common", "utils", "util", "helpers", "helper", "utilities"),
    ),
    (
        "role:tooling",
        (
            *("script", "scripts", "tooling", "makefile", "docker", "dockerfile"),
            *("ci", "workflows", "devtools", "benchmarks"),
        ),
    ),
    ("role:core", ("core", "domain", "kernel", "engine")),
)

#: The rules turned round: word -> role.
ROLE_WORDS: dict[str, str] = {word: role for role, words in ROLE_RULES for word in words}

#: Tags that are a role already, said without the prefix.
TAG_ROLES: dict[str, str] = {
    "tests": "role:tests",
    "tooling": "role:tooling",
    "ci": "role:tooling",
}

#: ``tools`` beside one of these is what an agent may call. Anywhere else it is a folder of
#: scripts for developers.
AGENT_WORDS = frozenset({"agent", "agents", "ai", "llm", "mcp", "assistant"})


def role_word(text: str, near: frozenset[str] = frozenset()) -> tuple[str, str] | None:
    """The role a name says and the word that says it: the last one, since names end in what the
    thing is (``telemetry-schema``, ``flagd-ui tests``). ``near`` is the words of
    its id. Of ``telemetry and utils`` the first counts."""
    words = tokens_of(text.split(" and ")[0])
    for word in reversed(words):
        if word in ("tools", "tool"):
            return ("role:tools" if AGENT_WORDS & {*words, *near} else "role:tooling"), word
        if word in ROLE_WORDS:
            return ROLE_WORDS[word], word
    return None


#: Words in a thing's own name that say it plays no runtime part: it gets no role.
NO_ROLE_WORDS = frozenset({"docs", "doc", "documentation", "readme", "example", "examples"})

#: External SDK / package identifier -> ``(provider, entity_kind, role_tag)``.
PROVIDER_SDKS: dict[str, tuple[str, str, str]] = {
    "openai": ("openai", "external_service", "role:model"),
    "anthropic": ("anthropic", "external_service", "role:model"),
    "google-genai": ("gemini", "external_service", "role:model"),
    "google.generativeai": ("gemini", "external_service", "role:model"),
    "stripe": ("stripe", "external_service", "role:client"),
    "twilio": ("twilio", "external_service", "role:notify"),
    "sendgrid": ("sendgrid", "external_service", "role:notify"),
    "boto3": ("aws", "external_service", "role:client"),
    "@aws-sdk": ("aws", "external_service", "role:client"),
    "psycopg": ("postgresql", "datastore", "role:storage"),
    "psycopg2": ("postgresql", "datastore", "role:storage"),
    "asyncpg": ("postgresql", "datastore", "role:storage"),
    "pymongo": ("mongodb", "datastore", "role:storage"),
    "mongoose": ("mongodb", "datastore", "role:storage"),
    "redis": ("redis", "datastore", "role:cache"),
    "ioredis": ("redis", "datastore", "role:cache"),
    "valkey": ("valkey", "datastore", "role:cache"),
    "sqlite3": ("sqlite", "datastore", "role:storage"),
    "aiosqlite": ("sqlite", "datastore", "role:storage"),
    "better-sqlite3": ("sqlite", "datastore", "role:storage"),
    "confluent-kafka": ("kafka", "broker", "role:queue"),
    "aiokafka": ("kafka", "broker", "role:queue"),
    "kafkajs": ("kafka", "broker", "role:queue"),
    "pika": ("rabbitmq", "broker", "role:queue"),
    "amqplib": ("rabbitmq", "broker", "role:queue"),
    "elasticsearch": ("elasticsearch", "datastore", "role:search"),
    "opensearch-py": ("opensearch", "datastore", "role:search"),
    "qdrant-client": ("qdrant", "datastore", "role:storage"),
    "opentelemetry": ("opentelemetry", "external_service", "role:telemetry"),
    "@opentelemetry": ("opentelemetry", "external_service", "role:telemetry"),
}

_TOKEN_RE = re.compile(r"[a-z0-9]+")


def normalize_engine(raw: str) -> str:
    """Normalise an engine spelling into its canonical OTel-compatible identifier."""
    cleaned = raw.strip().lower().replace(" ", "-")
    return ENGINE_ALIASES.get(cleaned, cleaned)


def engine_family(engine: str) -> str | None:
    """Return the broad storage/messaging family for a database or broker engine."""
    return ENGINE_FAMILY.get(normalize_engine(engine))


def tokens_of(text: str) -> list[str]:
    """Lowercase alphanumeric tokens split on punctuation and camelCase boundaries."""
    split_camel = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", text)
    return _TOKEN_RE.findall(split_camel.lower())


def set_prov(
    item: dict[str, Any], key: str, tier: str, source: str, note: str | None = None
) -> None:
    """Record Tier-0/1 provenance under ``x-prov.<key>`` without clobbering existing keys."""
    prov = item.setdefault("x-prov", {})
    entry: dict[str, Any] = {"tier": tier, "source": source}
    if note:
        entry["note"] = note
    prov[key] = entry


@dataclass
class ProposeContext:
    """Shared workspace data and proposal accumulators passed to built-in proposers."""

    doc: dict[str, Any]
    surveys: dict[str, dict[str, Any]] = field(default_factory=dict)
    roots: dict[str, Path] = field(default_factory=dict)
    proposed_entities: list[dict[str, Any]] = field(default_factory=list)
    proposed_relationships: list[dict[str, Any]] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    applied: dict[str, int] = field(default_factory=dict)
    _owners_cache: dict[str, Owners] = field(default_factory=dict, repr=False)

    def entities_by_id(self) -> dict[str, dict[str, Any]]:
        return {str(e["id"]): e for e in self.doc.get("entities", []) if e.get("id")}

    def proposed_by_id(self) -> dict[str, dict[str, Any]]:
        out = self.entities_by_id()
        for e in self.proposed_entities:
            if e.get("id"):
                out.setdefault(str(e["id"]), e)
        return out

    def owners(self, source_id: str) -> Owners:
        if source_id not in self._owners_cache:
            self._owners_cache[source_id] = Owners(
                self.doc.get("entities", []), source_id, catch_all=False
            )
        return self._owners_cache[source_id]

    def owner_of(self, source_id: str, rel_path: str) -> str | None:
        return self.owners(source_id).of(rel_path)

    def source_files(self, source_id: str) -> list[str]:
        survey = self.surveys.get(source_id)
        if survey and isinstance(survey.get("files"), dict):
            return sorted(survey["files"].keys())
        return []

    def read_text(self, source_id: str, rel_path: str, *, max_bytes: int = 96_000) -> str:
        root = self.roots.get(source_id)
        if root is None:
            return ""
        file = root / rel_path
        if not file.is_file():
            return ""
        try:
            with file.open("rb") as fh:
                return fh.read(max_bytes).decode("utf-8", errors="replace")
        except OSError:
            return ""

    def add_entity(self, entity: dict[str, Any], *, by: str) -> bool:
        eid = str(entity.get("id") or "")
        if not eid or eid in self.proposed_by_id():
            return False
        self.proposed_entities.append(entity)
        self.applied[by] = self.applied.get(by, 0) + 1
        return True

    def add_relationship(self, rel: dict[str, Any], *, by: str) -> bool:
        existing = {
            (str(r.get("from")), str(r.get("to")), str(r.get("kind")))
            for r in [*self.doc.get("relationships", []), *self.proposed_relationships]
        }
        key = (str(rel.get("from")), str(rel.get("to")), str(rel.get("kind")))
        if not key[0] or not key[1] or key[0] == key[1] or key in existing:
            return False
        self.proposed_relationships.append(rel)
        self.applied[by] = self.applied.get(by, 0) + 1
        return True

    def bump(self, by: str, count: int = 1) -> None:
        if count:
            self.applied[by] = self.applied.get(by, 0) + count

    def sources(self) -> list[str]:
        ids = [str(s["id"]) for s in self.doc.get("sources", []) if s.get("id")]
        return ids or sorted(self.surveys.keys() | self.roots.keys())


ProposerFn = Callable[[ProposeContext], None]


@dataclass(frozen=True)
class Proposer:
    """One deterministic Tier-0 extractor or normaliser."""

    name: str
    fn: ProposerFn
    order: int = 50
    description: str = ""


#: Registered Tier-0 proposers. Plugins: ``codeatlas.explore.proposers``.
PROPOSERS: Registry[Proposer] = Registry("proposer", group="codeatlas.explore.proposers")


def proposer(
    name: str, *, order: int = 50, description: str = ""
) -> Callable[[ProposerFn], ProposerFn]:
    """Register a Tier-0 proposer function."""

    def register(fn: ProposerFn) -> ProposerFn:
        PROPOSERS.register(name, Proposer(name, fn, order=order, description=description))
        return fn

    return register


def proposers() -> list[Proposer]:
    """All registered proposers sorted deterministically by ``(order, name)``."""
    return sorted(PROPOSERS.as_dict().values(), key=lambda p: (p.order, p.name))


def run_proposers(ctx: ProposeContext, *, only: Iterable[str] | None = None) -> dict[str, Any]:
    """Run selected (or all) proposers on ``ctx`` and return the structured proposal bundle."""
    wanted = set(only) if only is not None else None
    for item in proposers():
        if wanted is not None and item.name not in wanted:
            continue
        item.fn(ctx)
    return {
        "entities": ctx.proposed_entities,
        "relationships": ctx.proposed_relationships,
        "notes": ctx.notes,
        "applied": dict(ctx.applied),
    }
