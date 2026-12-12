"""Dependency health: what the relationships say is wrong, not just what exists.

Three findings, all worked out from the atlas with no model and no source code:

* **cycles**: groups of entities that each reach every other by following links.
  Links to and from outside services (and containers holding nothing else) are
  left out: two codebases that call the same service do not need each other.
* **against the grain**: links between ordered `layer` groups that run the
  opposite way from most of them. The atlas never says which way is "down",
  so the majority direction is taken as the intended one.
* **broken constraints**: relationships that an entry in `constraints` forbids and
  none of its `except` entries allows.

The viewer has the same three checks in ``viewer/src/view/health.ts``. Keep them in step.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

from .model import Atlas, Entity, Relationship
from .model.constraint import Allowance, Selector

#: Kinds that mean "the source needs the target". The others (publishes, generates, verifies)
#: describe production or checking, where a loop is normal.
DEPENDENCY_KINDS = frozenset(
    {"depends_on", "calls", "reads", "writes", "consumes", "implements", "extends"}
)

#: The kind of an outside service. Anything with ``origin: external`` counts too.
EXTERNAL_KIND = "external_service"

_RANK = {"cycle": 0, "against_grain": 1, "broken_constraint": 2}


@dataclass
class Finding:
    kind: str
    text: str
    entities: list[str] = field(default_factory=list)
    relationships: list[int] = field(default_factory=list)
    constraint: str | None = None


@dataclass
class Health:
    cycles: list[Finding] = field(default_factory=list)
    against_grain: list[Finding] = field(default_factory=list)
    broken: list[Finding] = field(default_factory=list)

    @property
    def clean(self) -> bool:
        return not (self.cycles or self.against_grain or self.broken)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    def findings(self) -> list[Finding]:
        """Every finding in one list, in the order both implementations agree on."""
        return sorted([*self.cycles, *self.against_grain, *self.broken], key=finding_key)


def finding_key(finding: Finding) -> str:
    """A sort key both implementations compute the same way (see ``tests/fixtures/health``)."""
    rels = ",".join(str(i) for i in finding.relationships)
    return f"{_RANK[finding.kind]}|{','.join(finding.entities)}|{rels}|{finding.constraint or ''}"


def strongly_connected(nodes: list[str], edges: dict[str, set[str]]) -> list[list[str]]:
    """Tarjan's algorithm, without recursion. Returns components of two or more nodes."""
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    on_stack: set[str] = set()
    stack: list[str] = []
    out: list[list[str]] = []
    counter = 0
    for root in nodes:
        if root in index:
            continue
        work = [(root, iter(sorted(edges.get(root, ()))))]
        index[root] = low[root] = counter
        counter += 1
        stack.append(root)
        on_stack.add(root)
        while work:
            node, successors = work[-1]
            advanced = False
            for nxt in successors:
                if nxt not in index:
                    index[nxt] = low[nxt] = counter
                    counter += 1
                    stack.append(nxt)
                    on_stack.add(nxt)
                    work.append((nxt, iter(sorted(edges.get(nxt, ())))))
                    advanced = True
                    break
                if nxt in on_stack:
                    low[node] = min(low[node], index[nxt])
            if advanced:
                continue
            work.pop()
            if work:
                parent = work[-1][0]
                low[parent] = min(low[parent], low[node])
            if low[node] == index[node]:
                component = []
                while True:
                    member = stack.pop()
                    on_stack.discard(member)
                    component.append(member)
                    if member == node:
                        break
                if len(component) > 1:
                    out.append(sorted(component))
    return sorted(out)


class _Index:
    def __init__(self, atlas: Atlas) -> None:
        self.atlas = atlas
        self.entities: dict[str, Entity] = {e.id: e for e in atlas.entities}
        self.groups_of: dict[str, set[str]] = {}
        for group in atlas.groups:
            for member in group.members:
                self.groups_of.setdefault(member, set()).add(group.id)
        self.outside = self._outside()

    def _outside(self) -> set[str]:
        """Outside services, and containers that hold nothing else."""
        children: dict[str, list[str]] = {}
        for entity in self.atlas.entities:
            if entity.parent:
                children.setdefault(entity.parent, []).append(entity.id)
        memo: dict[str, bool] = {}

        def outside(entity_id: str) -> bool:
            if entity_id not in memo:
                memo[entity_id] = False  # A parent loop is not outside.
                entity = self.entities[entity_id]
                kids = children.get(entity_id, [])
                memo[entity_id] = (
                    entity.origin == "external"
                    or entity.kind == EXTERNAL_KIND
                    or (bool(kids) and all(outside(k) for k in kids))
                )
            return memo[entity_id]

        return {entity_id for entity_id in self.entities if outside(entity_id)}

    def chain(self, entity_id: str) -> list[Entity]:
        """The entity and everything above it, nearest first."""
        out: list[Entity] = []
        seen: set[str] = set()
        current = self.entities.get(entity_id)
        while current and current.id not in seen:
            out.append(current)
            seen.add(current.id)
            current = self.entities.get(current.parent) if current.parent else None
        return out

    def matches(self, selector: Selector, entity_id: str) -> bool:
        chain = self.chain(entity_id)
        if selector.entity and all(e.id != selector.entity for e in chain):
            return False
        if selector.group and not any(
            selector.group in self.groups_of.get(e.id, ()) for e in chain
        ):
            return False
        if selector.kind and all(e.kind != selector.kind for e in chain):
            return False
        return not (selector.tag and all(selector.tag not in e.tags for e in chain))

    def allows(self, allowed: Allowance, rel: Relationship) -> bool:
        """True when a constraint's exception covers the link."""
        if allowed.relationship and rel.id != allowed.relationship:
            return False
        if allowed.from_ and not self.matches(allowed.from_, rel.from_):
            return False
        return not (allowed.to and not self.matches(allowed.to, rel.to))

    def layer_of(self, entity_id: str) -> tuple[int, str] | None:
        """The ordered layer an entity is in, its own or the nearest ancestor's."""
        layers = {g.id: g for g in self.atlas.groups if g.kind == "layer" and g.order is not None}
        for entity in self.chain(entity_id):
            for group_id in sorted(self.groups_of.get(entity.id, ())):
                if group_id in layers:
                    return layers[group_id].order or 0, layers[group_id].name
        return None


def _name(index: _Index, entity_id: str) -> str:
    entity = index.entities.get(entity_id)
    return entity.name if entity else entity_id


def check(atlas: Atlas) -> Health:
    index = _Index(atlas)
    health = Health()
    rels: list[tuple[int, Relationship]] = [
        (i, r) for i, r in enumerate(atlas.relationships) if r.from_ != r.to
    ]

    # Cycles, level by level: at depth d every end is lifted to its ancestor at that depth,
    # so two packages that need each other are found even when only their modules are linked.
    # A link to or from an outside service never closes a loop: needing the same service,
    # or being called back by it, does not make two parts of the code need each other.
    deps = [
        (i, r)
        for i, r in rels
        if r.kind in DEPENDENCY_KINDS and r.from_ not in index.outside and r.to not in index.outside
    ]
    lines = {entity_id: [e.id for e in index.chain(entity_id)] for entity_id in index.entities}
    seen: set[tuple[str, ...]] = set()
    for depth in range(max((len(line) for line in lines.values()), default=1) - 1, -1, -1):

        def lift(entity_id: str, depth: int = depth) -> str:
            line = lines.get(entity_id) or [entity_id]
            return line[max(0, len(line) - 1 - depth)]

        edges: dict[str, set[str]] = {}
        via: dict[tuple[str, str], list[int]] = {}
        for i, rel in deps:
            a, b = lift(rel.from_), lift(rel.to)
            if a == b or a in lines.get(b, ()) or b in lines.get(a, ()):
                continue
            edges.setdefault(a, set()).add(b)
            via.setdefault((a, b), []).append(i)
        for component in strongly_connected(sorted(edges), edges):
            key = tuple(component)
            if key in seen:
                continue
            seen.add(key)
            members = set(component)
            inside = sorted(
                i for (a, b), ids in via.items() if a in members and b in members for i in ids
            )
            names = ", ".join(_name(index, m) for m in component)
            health.cycles.append(
                Finding(
                    "cycle",
                    f"{len(component)} things depend on each other in a loop: {names}.",
                    component,
                    inside,
                )
            )

    # Against the grain.
    crossing: list[tuple[int, Relationship, int]] = []
    for i, rel in rels:
        if rel.kind not in DEPENDENCY_KINDS:
            continue
        a, b = index.layer_of(rel.from_), index.layer_of(rel.to)
        if a and b and a[0] != b[0]:
            crossing.append((i, rel, 1 if b[0] > a[0] else -1))
    up = sum(1 for *_, d in crossing if d > 0)
    down = len(crossing) - up
    if up and down and up != down:
        minority = 1 if up < down else -1
        for i, rel, direction in crossing:
            if direction != minority:
                continue
            a, b = index.layer_of(rel.from_), index.layer_of(rel.to)
            health.against_grain.append(
                Finding(
                    "against_grain",
                    f"{_name(index, rel.from_)} ({a[1]}) {rel.kind.replace('_', ' ')} "  # type: ignore[index]
                    f"{_name(index, rel.to)} ({b[1]}), against {max(up, down)} of "  # type: ignore[index]
                    f"{len(crossing)} links between layers.",
                    [rel.from_, rel.to],
                    [i],
                )
            )

    # Constraints.
    for rule in atlas.constraints:
        for i, rel in rels:
            if rule.kinds and rel.kind not in rule.kinds:
                continue
            if not (
                index.matches(rule.forbid_from, rel.from_) and index.matches(rule.forbid_to, rel.to)
            ):
                continue
            if any(index.allows(allowed, rel) for allowed in rule.except_):
                continue
            health.broken.append(
                Finding(
                    "broken_constraint",
                    f"{_name(index, rel.from_)} {rel.kind.replace('_', ' ')} "
                    f"{_name(index, rel.to)}. Rule: {rule.text}",
                    [rel.from_, rel.to],
                    [i],
                    rule.id,
                )
            )
    return health


def render(health: Health) -> str:
    if health.clean:
        return "No cycles, nothing against the grain, no broken constraints."
    lines: list[str] = []
    for title, items in (
        ("Cycles", health.cycles),
        ("Against the grain", health.against_grain),
        ("Broken constraints", health.broken),
    ):
        if items:
            lines.append(f"{title} ({len(items)})")
            lines.extend(f"  {item.text}" for item in items)
    return "\n".join(lines)
