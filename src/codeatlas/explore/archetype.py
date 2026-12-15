"""Structural container classification (``layout.archetype``) with rerun hysteresis."""

from __future__ import annotations

from collections import Counter, defaultdict
from typing import Any

from ..health import strongly_connected

_EDGE_MOUNTED_KINDS = frozenset({"interface", "external_service"})
_EDGE_MOUNTED_TAGS = frozenset({"tests", "tooling", "ci"})
_RAIL_THRESHOLD = 8
_ARCHETYPE_RULES = ("bands", "grid", "block", "strip")


def _ancestors(entity_id: str, parents: dict[str, str | None]) -> list[str]:
    """Ancestors from parent up to the root, guarded against cycles."""
    out: list[str] = []
    seen = {entity_id}
    cur = parents.get(entity_id)
    while cur and cur not in seen:
        out.append(cur)
        seen.add(cur)
        cur = parents.get(cur)
    return out


def _lca(a: str, b: str, parents: dict[str, str | None]) -> str | None:
    """Lowest common strict ancestor container, or None if at the root level."""
    chain_a = _ancestors(a, parents)
    set_a = set(chain_a)
    for anc in _ancestors(b, parents):
        if anc in set_a:
            return anc
    return None


def _child_under(desc: str, ancestor: str, parents: dict[str, str | None]) -> str | None:
    """Return the direct child of ``ancestor`` containing (or equal to) ``desc``."""
    cur: str | None = desc
    seen: set[str] = set()
    while cur and cur not in seen:
        if parents.get(cur) == ancestor:
            return cur
        seen.add(cur)
        cur = parents.get(cur)
    return None


def _rails(doc: dict[str, Any]) -> set[str]:
    """Entities with at least ``_RAIL_THRESHOLD`` distinct inbound callers (mirroring rails.ts)."""
    inbound: dict[str, set[str]] = defaultdict(set)
    for rel in doc.get("relationships", []):
        u, v = rel.get("from"), rel.get("to")
        if isinstance(u, str) and isinstance(v, str) and u != v:
            inbound[v].add(u)
    return {eid for eid, callers in inbound.items() if len(callers) >= _RAIL_THRESHOLD}


def _layer_assignment(
    doc: dict[str, Any], children: dict[str, list[str]], parents: dict[str, str | None]
) -> dict[str, str]:
    """Map entity ids to their declared ``layer`` group id (direct or majority descendant)."""
    layers = [
        (g.get("order", idx), idx, str(g["id"]), [str(m) for m in g.get("members", [])])
        for idx, g in enumerate(doc.get("groups", []))
        if g.get("kind") == "layer" and g.get("id")
    ]
    if not layers:
        return {}
    layers.sort(key=lambda item: (item[0] if isinstance(item[0], int) else 0, item[1], item[2]))
    direct: dict[str, str] = {}
    for _, _, gid, members in layers:
        for mid in members:
            direct.setdefault(mid, gid)

    assigned = dict(direct)

    def leaves_of(eid: str) -> list[str]:
        kids = children.get(eid, [])
        if not kids:
            return [eid]
        out: list[str] = []
        stack = list(kids)
        seen = {eid}
        while stack:
            cur = stack.pop()
            if cur in seen:
                continue
            seen.add(cur)
            sub = children.get(cur, [])
            if sub:
                stack.extend(sub)
            else:
                out.append(cur)
        return out or [eid]

    for eid in parents:
        if eid in assigned or not children.get(eid):
            continue
        counts = Counter(direct[lf] for lf in leaves_of(eid) if lf in direct)
        if counts:
            assigned[eid] = counts.most_common(1)[0][0]
    return assigned


def _margin_ge(value: float, threshold: float, margin: float) -> int:
    """Return 2 (yes), 1 (maybe), or 0 (no) for ``value >= threshold ± margin``."""
    if value >= threshold + margin:
        return 2
    if value >= threshold - margin:
        return 1
    return 0


def _margin_le(value: float, threshold: float, margin: float) -> int:
    """Return 2 (yes), 1 (maybe), or 0 (no) for ``value <= threshold ± margin``."""
    if value <= threshold - margin:
        return 2
    if value <= threshold + margin:
        return 1
    return 0


def _condense_metrics(nodes: list[str], adj: dict[str, set[str]]) -> tuple[float, int, float]:
    """Compute ``(scc_max, dag_depth, depth_over_width)`` on a container's subgraph."""
    n = len(nodes)
    if n == 0:
        return 0.0, 0, 0.0
    sccs = strongly_connected(nodes, adj)
    scc_max = (max(len(c) for c in sccs) / n) if sccs else 0.0

    comp_of: dict[str, int] = {}
    for idx, comp in enumerate(sccs):
        for nid in comp:
            comp_of[nid] = idx
    next_id = len(sccs)
    for nid in nodes:
        if nid not in comp_of:
            comp_of[nid] = next_id
            next_id += 1

    dag_adj: dict[int, set[int]] = {i: set() for i in range(next_id)}
    indeg = [0] * next_id
    for u in nodes:
        cu = comp_of[u]
        for v in adj.get(u, ()):
            cv = comp_of[v]
            if cu != cv and cv not in dag_adj[cu]:
                dag_adj[cu].add(cv)
                indeg[cv] += 1

    queue = [i for i in range(next_id) if indeg[i] == 0]
    level = [1] * next_id
    head = 0
    while head < len(queue):
        u = queue[head]
        head += 1
        for v in dag_adj[u]:
            if level[u] + 1 > level[v]:
                level[v] = level[u] + 1
            indeg[v] -= 1
            if indeg[v] == 0:
                queue.append(v)

    dag_depth = max(level) if level else 0
    widths = Counter(level)
    dag_width = max(widths.values()) if widths else 1
    return scc_max, dag_depth, dag_depth / max(1, dag_width)


def _evaluate_container(
    core: list[str],
    adj: dict[str, set[str]],
    layer_of: dict[str, str],
) -> dict[str, int]:
    """Return rule verdict {0: no, 1: maybe, 2: yes} per archetype for one container."""
    n = len(core)
    if n < 4:
        return {name: 0 for name in _ARCHETYPE_RULES}

    core_set = set(core)
    edges = [(u, v) for u in core for v in adj.get(u, ()) if v in core_set and u != v]
    degree: Counter[str] = Counter()
    for u, v in edges:
        degree[u] += 1
        degree[v] += 1

    covered_layers = [layer_of[eid] for eid in core if eid in layer_of]
    layer_cov = len(covered_layers) / n
    layer_count = len(set(covered_layers))
    bands_verdict = (
        _margin_ge(layer_cov, 0.50, 0.05) if layer_count >= 3 else 0
    )

    isolated = sum(1 for eid in core if degree[eid] == 0) / n
    grid_verdict = _margin_ge(isolated, 0.60, 0.10)

    scc_max, dag_depth, depth_over_width = _condense_metrics(core, adj)
    density = len(edges) / (n * (n - 1)) if n > 1 else 0.0
    block_verdict = (
        min(_margin_ge(scc_max, 0.50, 0.10), _margin_ge(density, 0.30, 0.06))
        if n >= 5
        else 0
    )

    strip_verdict = (
        min(_margin_ge(depth_over_width, 2.0, 0.3), _margin_le(scc_max, 0.40, 0.10))
        if dag_depth >= 4
        else 0
    )

    return {
        "bands": bands_verdict,
        "grid": grid_verdict,
        "block": block_verdict,
        "strip": strip_verdict,
    }


def _pick_with_hysteresis(verdicts: dict[str, int], prev: str | None) -> str:
    """Resolve ordered rules with uncertainty fallback and rerun hysteresis."""
    if prev in verdicts and verdicts[prev] >= 1:
        idx = _ARCHETYPE_RULES.index(prev)
        if not any(verdicts[earlier] == 2 for earlier in _ARCHETYPE_RULES[:idx]):
            return prev
    for name in _ARCHETYPE_RULES:
        if verdicts[name] == 2:
            return name
        if verdicts[name] == 1:
            return "flow"
    return "flow"


def classify_containers(
    doc: dict[str, Any], *, previous: dict[str, Any] | None = None
) -> dict[str, str]:
    """Compute structural archetypes per non-trivial container in ``doc``."""
    entities = {str(e["id"]): e for e in doc.get("entities", []) if e.get("id")}
    parents: dict[str, str | None] = {
        eid: (str(e["parent"]) if e.get("parent") in entities else None)
        for eid, e in entities.items()
    }
    children: dict[str, list[str]] = defaultdict(list)
    for eid, parent in parents.items():
        if parent is not None:
            children[parent].append(eid)

    rails = _rails(doc)

    def is_edge_mounted(eid: str) -> bool:
        ent = entities[eid]
        tags = set(ent.get("tags", []) or [])
        return (
            eid in rails
            or ent.get("kind") in _EDGE_MOUNTED_KINDS
            or bool(tags & _EDGE_MOUNTED_TAGS)
        )

    lifted: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))

    def lift_pair(u: str, v: str) -> None:
        if u not in entities or v not in entities or u == v:
            return
        anc = _lca(u, v, parents)
        if anc is None:
            return
        cu = _child_under(u, anc, parents)
        cv = _child_under(v, anc, parents)
        if cu and cv and cu != cv and not is_edge_mounted(cu) and not is_edge_mounted(cv):
            lifted[anc][cu].add(cv)

    for rel in doc.get("relationships", []):
        u, v = rel.get("from"), rel.get("to")
        if isinstance(u, str) and isinstance(v, str):
            lift_pair(u, v)
    for flow in doc.get("flows", []):
        steps = flow.get("steps", [])
        for a, b in zip(steps, steps[1:], strict=False):
            u, v = a.get("at"), b.get("at")
            if isinstance(u, str) and isinstance(v, str):
                lift_pair(u, v)

    prev_archetypes: dict[str, str] = {}
    if previous:
        for ent in previous.get("entities", []):
            eid = ent.get("id")
            arch = (ent.get("layout") or {}).get("archetype")
            if isinstance(eid, str) and isinstance(arch, str):
                prev_archetypes[eid] = arch

    layer_of = _layer_assignment(doc, children, parents)
    out: dict[str, str] = {}
    for cid, kids in children.items():
        core = [k for k in kids if not is_edge_mounted(k)]
        if len(core) < 4:
            continue
        verdicts = _evaluate_container(core, lifted.get(cid, {}), layer_of)
        out[cid] = _pick_with_hysteresis(verdicts, prev_archetypes.get(cid))
    return out


def assign_archetypes(
    doc: dict[str, Any], *, previous: dict[str, Any] | None = None
) -> dict[str, str]:
    """Compute archetypes for ``doc`` and store non-``flow`` labels in ``layout.archetype``."""
    labels = classify_containers(doc, previous=previous)
    for entity in doc.get("entities", []):
        eid = entity.get("id")
        if not isinstance(eid, str) or eid not in labels:
            continue
        label = labels[eid]
        if label != "flow":
            entity.setdefault("layout", {})["archetype"] = label
    return labels
