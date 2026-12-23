"""Making an assembled atlas the same every time the same code is explored.

Two explorations of the same code agree on most of *what* exists, but name it
differently: one run writes ``shop/src/ad``, the next nests it under a working
region as ``shop/commerce/ad``; one calls the Prometheus folder a datastore,
another an outside service. Those are choices with no right answer, so the
model should not be the one making them. This module makes them by rule, after
the fragments are merged:

- :func:`canonical_kinds` settles the kind of well-known products (Prometheus,
  OpenSearch, Kafka, Grafana, ...) and of things the code itself holds, which
  are never outside services.
- :func:`canonical_ids` gives every entity an id computed from what it is: the
  folder or file it accounts for, or, for things without files of their own,
  its container plus its protocol, engine or name. Working regions never appear
  in a part's id, so moving a part between regions does not rename it.
- :func:`canonical_order` sorts every section so the written file does not
  depend on the order fragments were written in.

The id policy is ``canonical`` for new work folders (``init`` writes it) and
``written`` for older ones, which keep the ids their fragments hold. Ids an
earlier atlas settled always win over both (``assemble --keep-ids``).
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

from ..model.common import ID_PATTERN
from .parts import stem_of
from .rerun import apply_renames

#: The longest id the format allows (``model.common.Id``).
MAX_ID = 200

#: Id policies a work folder may name in ``workspace.json`` (``"ids"``).
ID_POLICIES = ("canonical", "written")
REGION_KINDS = frozenset({"cluster"})
TOP_KINDS = frozenset({"system", "repository"})
#: Kinds that account for files of their own; only these take a path id.
_UNSAFE = re.compile(r"[^a-z0-9._-]+")


@dataclass(frozen=True)
class Product:
    """What a well-known piece of software is, wherever it turns up in a repository."""

    kind: str
    engine: str | None = None
    family: str | None = None
    role: str | None = None


#: Well-known servers a repository runs from a stock image, keyed by the word that
#: names them in a folder, a service or an engine. Things that keep data for others
#: are datastores; the rest are packages (their configuration is code the repo owns).
PRODUCTS: dict[str, Product] = {
    "postgresql": Product("datastore", "postgresql", "relational", "role:storage"),
    "postgres": Product("datastore", "postgresql", "relational", "role:storage"),
    "mysql": Product("datastore", "mysql", "relational", "role:storage"),
    "mariadb": Product("datastore", "mariadb", "relational", "role:storage"),
    "mongodb": Product("datastore", "mongodb", "document", "role:storage"),
    "redis": Product("datastore", "redis", "kv", "role:cache"),
    "valkey": Product("datastore", "valkey", "kv", "role:cache"),
    "memcached": Product("datastore", "memcached", "kv", "role:cache"),
    "kafka": Product("datastore", "kafka", "queue", "role:queue"),
    "rabbitmq": Product("datastore", "rabbitmq", "queue", "role:queue"),
    "nats": Product("datastore", "nats", "queue", "role:queue"),
    "elasticsearch": Product("datastore", "elasticsearch", "search", "role:search"),
    "opensearch": Product("datastore", "opensearch", "search", "role:search"),
    "prometheus": Product("datastore", "prometheus", "analytics", "role:telemetry"),
    "jaeger": Product("datastore", "jaeger", "analytics", "role:telemetry"),
    "clickhouse": Product("datastore", "clickhouse", "analytics", "role:storage"),
    "minio": Product("datastore", "minio", "blob", "role:storage"),
    "grafana": Product("package", role="role:telemetry"),
    "envoy": Product("package", role="role:gateway"),
    "nginx": Product("package", role="role:gateway"),
    "traefik": Product("package", role="role:gateway"),
}
#: Kinds a product rule may change. An interface, table or actor is never a product.
PRODUCT_KINDS = frozenset({"package", "module", "datastore", "external_service", "broker"})
#: Kinds outside the core vocabulary that older proposers wrote, and what they mean.
KIND_ALIASES = {"broker": "datastore"}


@dataclass
class CanonReport:
    """What the canonical pass changed, for the assemble report and the atlas's provenance."""

    renamed: dict[str, str] = field(default_factory=dict)
    kinds: list[str] = field(default_factory=list)
    clashes: list[str] = field(default_factory=list)

    def lines(self) -> list[str]:
        out = []
        if self.renamed:
            out.append(f"canonical ids: renamed {len(self.renamed)} entit(y/ies) to path-based ids")
        if self.kinds:
            out.append(f"canonical kinds: settled {len(self.kinds)} kind(s) by rule")
            out += [f"  {line}" for line in self.kinds]
        for clash in self.clashes:
            out.append(f"  {clash}")
        return out


def slug(text: str) -> str:
    """Lowercase, with anything outside ``a-z0-9._-`` turned into ``-``."""
    return _UNSAFE.sub("-", text.lower()).strip("-.") or "x"


def _norm_path(path: str) -> str:
    path = path.replace("\\", "/").strip()
    while path.endswith(("/**", "/*")):
        path = path.rsplit("/", 1)[0]
    return path.strip("/")


def claims(entity: dict[str, Any]) -> list[tuple[str, str]]:
    """The folders and files an entity says are its own (citations are not claims)."""
    out = []
    for ref in entity.get("source") or []:
        if not isinstance(ref, dict) or ref.get("lines") is not None or ref.get("find"):
            continue
        path = _norm_path(str(ref.get("path") or ""))
        if ref.get("source") and path and "*" not in path:
            out.append((str(ref["source"]), path))
    return sorted(set(out))


def anchor(entity: dict[str, Any]) -> tuple[str, str] | None:
    """The deepest folder all of an entity's claims share, or its one file."""
    own = claims(entity)
    if not own or len({s for s, _ in own}) != 1:
        return None
    split = [p.split("/") for _, p in own]
    if len(split) == 1:
        return own[0]
    common: list[str] = []
    for bits in zip(*split, strict=False):
        if len(set(bits)) != 1:
            break
        common.append(bits[0])
    return (own[0][0], "/".join(common)) if common else None


def _one_file(own: list[tuple[str, str]]) -> str | None:
    """The path several files share when they are one thing: a source file, its header and its
    test (``server.c``, ``server.h``), so they get the id the file alone would."""
    if len(own) < 2 or not all(is_file_path(p) for _, p in own):
        return None
    shared = {(p.rpartition("/")[0], stem_of(p)) for _, p in own}
    if len(shared) != 1:
        return None
    folder, stem = shared.pop()
    return f"{folder}/{stem}" if folder else stem


def _path_id(source: str, path: str, is_file: bool) -> str:
    bits = path.split("/")
    if is_file and "." in bits[-1].lstrip("."):
        bits[-1] = bits[-1].rsplit(".", 1)[0]
    return "/".join([source, *(slug(b) for b in bits)])


def _words(*texts: str) -> set[str]:
    return {w for t in texts for w in re.findall(r"[a-z0-9]+", t.lower())}


def _product(entity: dict[str, Any]) -> tuple[str, Product] | None:
    """The well-known product an entity is, judged by its engine, folder, then name."""
    attrs = entity.get("attrs") or {}
    engine = str(attrs.get("engine") or "").lower()
    if engine in PRODUCTS:
        return engine, PRODUCTS[engine]
    if entity.get("kind") == "module":
        return None  # code that talks to a product (``checkout/kafka``) is not the product
    found = anchor(entity)
    if found and found[1].count("/") <= 1:  # ``kafka`` or ``src/kafka``, not ``src/checkout/kafka``
        last = found[1].rsplit("/", 1)[-1].lower()
        if last in PRODUCTS:
            return last, PRODUCTS[last]
    name_words = _words(str(entity.get("name") or ""))
    hits = sorted(w for w in name_words if w in PRODUCTS)
    if len(hits) == 1 and not claims(entity):
        return hits[0], PRODUCTS[hits[0]]
    return None


#: Files with no extension that are still files, not folders.
_BARE_FILES = frozenset({
    "makefile", "dockerfile", "jenkinsfile", "procfile", "gemfile", "rakefile", "vagrantfile",
    "justfile", "brewfile", "caddyfile", "license", "pipfile",
})  # fmt: skip


def is_file_path(path: str) -> bool:
    """Whether a claimed path names a file: it has an extension, or a well-known bare name."""
    last = path.rstrip("/").rsplit("/", 1)[-1]
    return "." in last.lstrip(".") or last.lower() in _BARE_FILES or "/bin/" in f"/{path}"


def kind_by_shape(entity: dict[str, Any]) -> str | None:
    """``module`` for code that is files, ``package`` for code that is a folder.

    Three runs called the same folder a module, a package and a module again. The
    shape of what the entity claims settles it: one rule, the same on every run.
    """
    if entity.get("kind") not in ("package", "module"):
        return None
    own = claims(entity)
    if not own:
        return None
    return "module" if all(is_file_path(p) for _, p in own) else "package"


def canonical_kinds(doc: dict[str, Any], report: CanonReport | None = None) -> None:
    """Settle kinds by rule, in place. See :data:`PRODUCTS` and :func:`kind_by_shape`."""
    for entity in doc.get("entities", []):
        kind = str(entity.get("kind") or "")
        eid = str(entity.get("id") or "")
        new = KIND_ALIASES.get(kind, kind)
        why = "not a core kind" if new != kind else ""
        shaped = kind_by_shape(entity)
        if shaped and shaped != new:
            new, why = shaped, f"it claims {'files' if shaped == 'module' else 'a folder'}"
            entity["kind"] = new  # the product check below reads it
        hit = _product(entity) if new in PRODUCT_KINDS else None
        if hit is not None:
            word, product = hit
            if product.kind != new:
                new, why = product.kind, f"{word} is a {product.kind}"
            attrs = entity.setdefault("attrs", {})
            if product.engine and new == "datastore":
                attrs["engine"] = product.engine
                if product.family:
                    attrs["family"] = product.family
            if not attrs:
                entity.pop("attrs", None)
            if product.role:
                entity["tags"] = [
                    t for t in entity.get("tags", [])
                    if not (isinstance(t, str) and t.startswith("role:"))
                ] + [product.role]  # fmt: skip
        _one_role(entity)
        _engine_family(entity)
        if new == "external_service" and claims(entity):
            new, why = "package", "it has files in the repository, so it is not outside"
        if new != kind:
            entity["kind"] = new
            if new != "external_service" and entity.get("origin") == "external":
                entity.pop("origin", None)
            prov = entity.setdefault("x-prov", {})
            prov["kind"] = {"tier": "assemble", "source": "rule:canonical-kind", "note": why}
            if report is not None:
                report.kinds.append(f"{eid}: {kind} -> {new} ({why})")


def _one_role(entity: dict[str, Any]) -> None:
    """Keep exactly one ``role:*`` tag: the first in the vocabulary's order."""
    from .propose.rules import ROLE_TAGS

    roles = [t for t in entity.get("tags", []) if isinstance(t, str) and t.startswith("role:")]
    if len(set(roles)) < 2:
        return
    order = {tag: i for i, tag in enumerate(ROLE_TAGS)}
    keep = min(roles, key=lambda t: (order.get(t, len(order)), t))
    entity["tags"] = [
        t for t in entity["tags"] if not (isinstance(t, str) and t.startswith("role:"))
    ]
    entity["tags"].append(keep)


def _engine_family(entity: dict[str, Any]) -> None:
    """A known engine's family comes from the engine table, whatever a fragment wrote."""
    from .propose.rules import engine_family, normalize_engine

    attrs = entity.get("attrs") or {}
    if not attrs.get("engine"):
        return
    engine = normalize_engine(str(attrs["engine"]))
    family = engine_family(engine) or (PRODUCTS[engine].family if engine in PRODUCTS else None)
    attrs["engine"] = engine
    if family:
        attrs["family"] = family


def _tier(entity: dict[str, Any]) -> str:
    return str(((entity.get("x-prov") or {}).get("entity") or {}).get("tier") or "")


def _rank(entity: dict[str, Any]) -> tuple[int, str]:
    order = ["package", "module", "datastore", "interface", "artifact", "table"]
    kind = str(entity.get("kind") or "")
    at = order.index(kind) if kind in order else len(order) + (0 if kind else 1)
    return (at, slug(str(entity.get("name") or "")))


def canonical_ids(
    doc: dict[str, Any], report: CanonReport | None = None, keep: set[str] | None = None
) -> dict[str, str]:
    """Old id to canonical id for every entity whose id is not already canonical.

    The map is applied by the caller (:func:`apply_canonical`). Rules, in order:

    1. A repository or system keeps its id.
    2. A working region (``cluster``) is ``<container>/<name>``.
    3. A part with files of its own is ``<source>/<folder or file without extension>``.
    4. Anything else hangs off its nearest container that is not a region:
       an interface by its protocol, a datastore by its engine, an outside service by
       its provider, the rest by name.

    When two entities would get the same id, the first by kind (package, module,
    datastore, interface, ...) then name keeps it and the next gets ``-<kind>``.
    Ids in ``keep`` (an earlier atlas's) stay as they are.
    """
    keep = keep or set()
    entities = [e for e in doc.get("entities", []) if isinstance(e.get("id"), str)]
    by_id = {e["id"]: e for e in entities}
    new_ids: dict[str, str] = {}

    def container(eid: str) -> str | None:
        seen = {eid}
        parent = by_id.get(eid, {}).get("parent")
        while isinstance(parent, str) and parent in by_id and parent not in seen:
            if by_id[parent].get("kind") not in REGION_KINDS:
                return parent
            seen.add(parent)
            parent = by_id[parent].get("parent")
        return None

    def home(eid: str) -> str:
        """The canonical id of the entity's container (computed on demand)."""
        parent = container(eid)
        if parent is None:
            return next(iter(sorted({s for s, _ in claims(by_id[eid])})), "") or eid.split("/")[0]
        return resolve(parent)

    def resolve(eid: str) -> str:
        if eid in new_ids:
            return new_ids[eid]
        new_ids[eid] = eid  # guards against parent cycles while resolving
        entity = by_id[eid]
        kind = str(entity.get("kind") or "")
        attrs = entity.get("attrs") or {}
        name = str(entity.get("name") or eid.rsplit("/", 1)[-1])
        if kind in TOP_KINDS or eid in keep:
            out = eid
        elif kind in REGION_KINDS and _tier(entity) == "scaffold":
            out = eid  # a region the scaffold proposed: renaming it keeps its id
        elif kind in REGION_KINDS:
            out = f"{home(eid)}/{slug(name)}"
        elif (one := _one_file(claims(entity))) is not None and kind == "module":
            out = _path_id(claims(entity)[0][0], one, is_file=True)
        elif (found := anchor(entity)) is not None and kind not in ("interface", "table", "actor"):
            source, path = found
            own = claims(entity)
            out = _path_id(source, path, is_file=len(own) == 1)
            if len(own) > 1 and (source, path) not in own:
                # Scattered files (tests beside the code they test): the shared folder is
                # someone else's, so the part is named inside it.
                out = f"{out}/{slug(name)}"
        elif kind == "interface" and attrs.get("protocol"):
            out = f"{home(eid)}/{slug(str(attrs['protocol']))}"
        elif kind == "datastore" and attrs.get("engine"):
            out = f"{home(eid)}/{slug(str(attrs['engine']))}"
        elif kind == "external_service" and attrs.get("provider"):
            out = f"{home(eid)}/{slug(str(attrs['provider']))}"
        else:
            out = f"{home(eid)}/{slug(name)}"
        new_ids[eid] = out
        return out

    for eid in sorted(by_id):
        resolve(eid)
    # Settle clashes: the first by kind then name keeps the id.
    owners: dict[str, list[str]] = {}
    for old, new in new_ids.items():
        owners.setdefault(new, []).append(old)
    for new, olds in sorted(owners.items()):
        if len(olds) < 2:
            continue
        olds.sort(key=lambda o: (_rank(by_id[o]), o))
        for other in olds[1:]:
            entity = by_id[other]
            suffix = slug(str(entity.get("kind") or "x"))
            candidate = f"{new}-{suffix}"
            if candidate in owners or candidate in new_ids.values():
                candidate = f"{new}-{slug(str(entity.get('name') or other))}"
            new_ids[other] = candidate
            if report is not None:
                report.clashes.append(
                    f"{other} and {olds[0]} both make {new}; {other} -> {candidate}"
                )
    # A region's id is computed from its container, so fix parents that were renamed first.
    return {old: new for old, new in sorted(new_ids.items()) if old != new}


def canonical_relationship_ids(doc: dict[str, Any]) -> dict[str, str]:
    """Relationship ids made from their ends: ``<from>-<kind>-<to>`` (``-2`` on a repeat)."""
    out: dict[str, str] = {}
    used: set[str] = set()
    rels = sorted(
        (r for r in doc.get("relationships", []) if isinstance(r, dict)),
        key=lambda r: (str(r.get("from")), str(r.get("kind")), str(r.get("to")), str(r.get("id"))),
    )
    for rel in rels:
        base = f"{rel.get('from')}-{rel.get('kind')}-{str(rel.get('to')).split('/', 1)[-1]}"
        if len(base) > MAX_ID - 4:  # room for the ``-2`` of a repeat
            digest = hashlib.sha256(base.encode()).hexdigest()[:10]
            base = f"{base[: MAX_ID - 15].rstrip('-./')}-{digest}"
        new, n = base, 2
        while new in used:
            new, n = f"{base}-{n}", n + 1
        used.add(new)
        old = rel.get("id")
        if isinstance(old, str) and old != new:
            out[old] = new
        elif old is None:
            rel["id"] = new
    return out


def _sorted_unique(values: Iterable[Any]) -> list[Any]:
    seen: list[Any] = []
    for value in values:
        if value not in seen:
            seen.append(value)
    try:
        return sorted(seen)
    except TypeError:
        return seen


def canonical_order(doc: dict[str, Any], previous: dict[str, Any] | None = None) -> None:
    """Sort every section in place so the file never depends on fragment order.

    Entities: parents before children; siblings in an earlier atlas's order when
    there is one, new ones by id. Relationships by ends and kind. Groups, flows,
    stories and constraints by id. Tags and group members sorted. A flow's steps and
    a story's beats keep their order: that order is the meaning.
    """
    old_index: dict[str, int] = {}
    if previous:
        for i, entity in enumerate(previous.get("entities", [])):
            if isinstance(entity, dict) and isinstance(entity.get("id"), str):
                old_index[entity["id"]] = i
    entities = [e for e in doc.get("entities", []) if isinstance(e, dict)]
    ids = {e.get("id") for e in entities}
    children: dict[Any, list[dict[str, Any]]] = {}
    for entity in entities:
        parent = entity.get("parent") if entity.get("parent") in ids else None
        children.setdefault(parent, []).append(entity)

    def key(entity: dict[str, Any]) -> tuple[int, int, str]:
        eid = str(entity.get("id"))
        return (0, old_index[eid], eid) if eid in old_index else (1, 0, eid)

    out: list[dict[str, Any]] = []
    placed: set[Any] = set()

    def walk(parent: Any) -> None:
        for child in sorted(children.get(parent, []), key=key):
            if child.get("id") in placed:
                continue
            placed.add(child.get("id"))
            out.append(child)
            walk(child.get("id"))

    walk(None)
    out += [e for e in entities if e.get("id") not in placed]  # cycles: left for the validator
    doc["entities"] = out
    for entity in out:
        if isinstance(entity.get("tags"), list):
            entity["tags"] = _sorted_unique(entity["tags"])
    if isinstance(doc.get("relationships"), list):
        doc["relationships"] = sorted(
            doc["relationships"],
            key=lambda r: (
                str(r.get("from")),
                str(r.get("to")),
                str(r.get("kind")),
                str(r.get("id")),
            ),
        )
    # Stories stay in the order the exploration wrote them: it is the telling order (a
    # site leads with the first), and the same fragments always give the same order.
    for section in ("groups", "flows", "constraints"):
        if isinstance(doc.get(section), list):
            doc[section] = sorted(doc[section], key=lambda x: str(x.get("id")))
    for group in doc.get("groups", []) or []:
        if isinstance(group.get("members"), list):
            group["members"] = _sorted_unique(group["members"])


def _fold_stubs(doc: dict[str, Any], renames: dict[str, str]) -> set[str]:
    """Fold an entity written only as notes under a canonical id into the one that gets it.

    A later fragment may add notes to ``shop/openai`` after seeing it in an assembled
    atlas, while the entity itself was written as ``shop/llm``. Without this the two
    would be two entities (the stub as ``shop/openai-x``).
    """
    entities = doc.get("entities", [])
    by_id = {e.get("id"): e for e in entities if isinstance(e, dict)}
    stubs = {eid for eid, e in by_id.items() if isinstance(eid, str) and not e.get("kind")}
    owner = {new: old for old, new in renames.items() if old not in stubs}
    folded: set[str] = set()
    for stub in sorted(stubs):
        target = owner.get(stub)
        if target is None or target not in by_id:
            continue
        into = by_id[target]
        for key, value in by_id[stub].items():
            if key == "id":
                continue
            if isinstance(value, list) and isinstance(into.get(key), list):
                into[key] = into[key] + [v for v in value if v not in into[key]]
            elif isinstance(value, dict) and isinstance(into.get(key), dict):
                into[key] = {**value, **into[key]}
            else:
                into.setdefault(key, value)
        folded.add(stub)
        renames.pop(stub, None)
    if folded:
        doc["entities"] = [
            e for e in entities if not (isinstance(e, dict) and e.get("id") in folded)
        ]
    return folded


def apply_canonical(
    doc: dict[str, Any],
    *,
    ids: bool = True,
    report: CanonReport | None = None,
    keep: set[str] | None = None,
) -> dict[str, Any]:
    """Kinds, then (when ``ids``) entity and relationship ids. Returns the renamed document.

    ``keep`` holds ids an earlier atlas settled: they are never renamed.
    """
    canonical_kinds(doc, report)
    if not ids:
        return doc
    renames = canonical_ids(doc, report, keep)
    folded = _fold_stubs(doc, renames)
    if report is not None and folded:
        # A folded stub never clashed in the end: its notes joined the entity it named.
        report.clashes = [
            c for c in report.clashes
            if not any(c.startswith(f"{s} and ") or f" and {s} both" in c for s in folded)
        ]  # fmt: skip
    if report is not None:
        report.renamed.update(renames)
    doc = apply_renames(doc, renames) if renames else doc
    entity_ids = {e.get("id") for e in doc.get("entities", [])}
    rel_renames = {
        old: new for old, new in canonical_relationship_ids(doc).items()
        if old not in entity_ids and old not in (keep or set())
    }  # fmt: skip
    doc = apply_renames(doc, rel_renames) if rel_renames else doc
    # A group named after something outside the code's rules (a compose service called
    # ``frontendTests``) gets an id the format accepts, so it never fails E100.
    taken = {str(g.get("id")) for g in doc.get("groups", []) or [] if isinstance(g, dict)}
    group_renames: dict[str, str] = {}
    for gid in sorted(taken):
        if not gid or re.match(ID_PATTERN, gid):
            continue
        new = re.sub(r"[^a-z0-9._/-]+", "-", gid.lower()).strip("-./") or "group"
        while new in taken or new in group_renames.values():
            new += "-2"
        group_renames[gid] = new
    if report is not None:
        report.renamed.update(group_renames)
    return apply_renames(doc, group_renames) if group_renames else doc
