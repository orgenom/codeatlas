"""Compose files: the line-based YAML reader, build sections, and the images that are data stores."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ...survey import Runtime

_NAME = re.compile(r"^(?:docker-compose|compose)(?:\.[\w.-]+)?\.ya?ml$")


_PAIR = re.compile(r"""^([\w.$/{}<-]+|"[^"]*"|'[^']*')\s*:(?:\s+(.*))?$""")


#: Image repository (last path part, no tag) to ``(engine, role)``. Only images whose whole
#: purpose is to be that store: an application image that merely embeds one is not listed.
STORES: dict[str, tuple[str, str]] = {
    "postgres": ("postgres", "database"), "postgresql": ("postgres", "database"),
    "postgis": ("postgres", "database"), "pgvector": ("postgres", "database"),
    "timescaledb": ("postgres", "database"), "mysql": ("mysql", "database"),
    "mysql-server": ("mysql", "database"), "mariadb": ("mariadb", "database"),
    "mongo": ("mongodb", "database"), "mongodb": ("mongodb", "database"),
    "mongodb-community-server": ("mongodb", "database"),
    "server": ("mssql", "database"),  # only under mssql/, checked in ``store_of``
    "azure-sql-edge": ("mssql", "database"), "cockroach": ("cockroachdb", "database"),
    "cassandra": ("cassandra", "database"), "scylla": ("cassandra", "database"),
    "clickhouse-server": ("clickhouse", "database"), "clickhouse": ("clickhouse", "database"),
    "influxdb": ("influxdb", "database"), "neo4j": ("neo4j", "database"),
    "couchdb": ("couchdb", "database"), "dynamodb-local": ("dynamodb", "database"),
    "redis": ("redis", "cache"), "redis-stack": ("redis", "cache"),
    "redis-stack-server": ("redis", "cache"), "valkey": ("redis", "cache"),
    "keydb": ("redis", "cache"), "dragonfly": ("redis", "cache"),
    "memcached": ("memcached", "cache"),
    "rabbitmq": ("rabbitmq", "queue"), "nats": ("nats", "queue"),
    "nats-streaming": ("nats", "queue"), "activemq": ("activemq", "queue"),
    "activemq-artemis": ("activemq", "queue"), "elasticmq": ("sqs", "queue"),
    "elasticmq-native": ("sqs", "queue"),
    "kafka": ("kafka", "stream"), "cp-kafka": ("kafka", "stream"),
    "cp-server": ("kafka", "stream"), "redpanda": ("kafka", "stream"),
    "pulsar": ("pulsar", "stream"),
    "elasticsearch": ("elasticsearch", "search"), "opensearch": ("opensearch", "search"),
    "meilisearch": ("meilisearch", "search"), "typesense": ("typesense", "search"),
    "solr": ("solr", "search"), "qdrant": ("qdrant", "search"),
    "minio": ("s3", "object-store"), "azurite": ("azure-blob", "object-store"),
    "zookeeper": ("zookeeper", "coordination"), "cp-zookeeper": ("zookeeper", "coordination"),
    "etcd": ("etcd", "coordination"), "consul": ("consul", "coordination"),
}  # fmt: skip


@dataclass
class Node:
    """One line of YAML: a key, a list item, or both, with what is nested under it."""

    key: str
    value: str
    line: int
    indent: int
    item: bool = False
    children: list[Node] = field(default_factory=list)

    def get(self, key: str) -> Node | None:
        return next((c for c in self.children if c.key == key), None)

    def text(self, key: str) -> str:
        child = self.get(key)
        return child.value if child else ""

    def values(self) -> list[tuple[str, int]]:
        """The scalars of a list, however it is written: ``[a, b]``, ``- a`` or one value."""
        if self.value.startswith("[") and self.value.endswith("]"):
            parts = (scalar(p) for p in self.value[1:-1].split(","))
            return [(p, self.line) for p in parts if p]
        if self.value:
            return [(self.value, self.line)]
        return [(c.value, c.line) for c in self.children if c.item and c.value]


def scalar(text: str) -> str:
    """A value without its quotes or a trailing comment."""
    text = text.strip()
    if text[:1] in ("'", '"') and text[0] in text[1:]:
        return text[1 : text.index(text[0], 1)]
    return text.split(" #", 1)[0].strip()


def read_yaml(lines: list[str]) -> Node:
    """The nesting of a YAML file by indentation. Good enough for compose, not a parser."""
    root = Node("", "", 0, -1)
    stack = [root]
    for number, raw in enumerate(lines, start=1):
        text = raw.strip()
        if not text or text.startswith("#") or text == "---":
            continue
        indent = len(raw) - len(raw.lstrip())
        item = text == "-" or text.startswith("- ")
        while len(stack) > 1 and stack[-1].indent >= indent:
            top = stack[-1]
            # `key:` followed by `- item` at the same depth is still that key's list.
            if item and not top.item and top.indent == indent and not top.value:
                break
            stack.pop()
        if item:
            rest = text[1:].strip()
            pair = _PAIR.match(rest)
            node = Node("", "" if pair else scalar(rest), number, indent, item=True)
            stack[-1].children.append(node)
            stack.append(node)
            if not pair:
                continue
            indent += len(text) - len(rest)
            text = rest
        pair = _PAIR.match(text)
        if pair:
            node = Node(scalar(pair.group(1)), scalar(pair.group(2) or ""), number, indent)
        else:  # a line of a block scalar or a wrapped value: kept as text
            node = Node("", scalar(text), number, indent)
        stack[-1].children.append(node)
        stack.append(node)
    return root


def is_compose(path: str) -> bool:
    return bool(_NAME.match(path.rsplit("/", 1)[-1].lower()))


def store_of(image: str) -> tuple[str, str] | None:
    """The store a well-known image is, as ``(engine, role)``. None for anything else."""
    repo = image.split("@", 1)[0]
    last = repo.rsplit("/", 1)[-1]
    if ":" in last:
        repo = repo[: repo.rindex(":")]
    parts = repo.lower().split("/")
    if parts[-1] == "server" and (len(parts) < 2 or parts[-2] != "mssql"):
        return None
    return STORES.get(parts[-1])


def join_path(folder: str, relative: str) -> str:
    """``relative`` seen from ``folder``. ``""`` is the source root."""
    parts: list[str] = []
    for part in f"{folder}/{relative}".replace("\\", "/").split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            if parts:
                parts.pop()
            continue
        parts.append(part)
    return "/".join(parts)


@dataclass
class Build:
    context: str
    dockerfile: str
    target: str
    line: int
    #: As written, for matching the lines that name them.
    written: list[str] = field(default_factory=list)


def compose_build(service: Node, folder: str) -> Build | None:
    node = service.get("build")
    if node is None:
        return None
    if node.value:
        return Build(join_path(folder, node.value), "Dockerfile", "", node.line, [node.value])
    context, dockerfile = node.text("context") or ".", node.text("dockerfile") or "Dockerfile"
    written = [w for w in (node.text("context"), node.text("dockerfile")) if w]
    return Build(join_path(folder, context), dockerfile, node.text("target"), node.line, written)


def build_dockerfile(files: set[str], build: Build) -> str | None:
    """The Dockerfile a build uses, if it is in the source. Case as on disk."""
    wanted = join_path(build.context, build.dockerfile).lower()
    return next((f for f in files if f.lower() == wanted), None)


_BASE_FILES = ("compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml")


def fold_services(rows: list[Runtime]) -> list[Runtime]:
    """One ``workload`` row per compose service and folder. An override file
    (``compose.override.yml``, ``docker-compose.prod.yml``) changes the same service: its
    row folds into the base file's row (else the first by path), which gains the detail it
    lacks and the list of ``files``. The loader calls this once over every pack's rows: the
    ``docker`` pack lists the base files' services and the ``compose`` pack the others'."""
    groups: dict[tuple[str, str], list[Runtime]] = {}
    for row in rows:
        if row.kind == "workload" and row.detail.get("platform") == "compose":
            groups.setdefault((row.path.rpartition("/")[0], row.name), []).append(row)
    gone: set[int] = set()
    for members in groups.values():
        if len(members) < 2:
            continue
        members.sort(key=lambda r: (r.path.rsplit("/", 1)[-1].lower() not in _BASE_FILES,
                                    r.path, r.line or 0))  # fmt: skip
        kept, *rest = members
        files = [kept.path]
        for row in rest:
            gone.add(id(row))
            if row.path not in files:
                files.append(row.path)
            for name, value in row.detail.items():
                kept.detail.setdefault(name, value)
        if len(files) > 1:
            kept.detail["files"] = files
    return [row for row in rows if id(row) not in gone]
