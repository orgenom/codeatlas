"""Zero-expectation structural and semantic richness score (``codeatlas score``)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from ..explore.propose.rules import ROLE_TAGS, TRIGGERS
from ..model import Atlas, FlowBeat
from ..model.story import walk

_HOLDER_KINDS = frozenset({"system", "repository", "cluster", "actor"})
_STORE_KINDS = frozenset({"datastore", "broker"})
_VALID_ROLES = frozenset(ROLE_TAGS)
_VALID_TRIGGERS = frozenset(TRIGGERS)


@dataclass
class FamilyScore:
    """One scored richness family."""

    name: str
    matched: int
    total: int
    score: float
    missing: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "matched": self.matched,
            "total": self.total,
            "score": round(self.score, 3),
            "missing": list(self.missing),
        }


@dataclass
class RichnessReport:
    """Breakdown and aggregate richness score across all seven families."""

    score: float
    families: list[FamilyScore]

    def to_dict(self) -> dict[str, Any]:
        return {
            "score": round(self.score, 3),
            "families": [f.to_dict() for f in self.families],
        }

    def format(self, *, verbose: bool = False) -> str:
        lines = [f"# Richness score: {self.score:.2f} ({self.score:.0%})", ""]
        for fam in self.families:
            ratio = f"{fam.matched}/{fam.total}"
            lines.append(f"{fam.name:<12} {fam.score:.2f}  ({ratio})")
            shown = fam.missing if verbose else fam.missing[:5]
            lines += [f"    missing: {item}" for item in shown]
            if not verbose and len(fam.missing) > 5:
                lines.append(f"    ... +{len(fam.missing) - 5} more")
        return "\n".join(lines) + "\n"


def _fraction(name: str, matched: int, total: int, missing: list[str]) -> FamilyScore:
    score = 1.0 if total == 0 else matched / total
    return FamilyScore(name=name, matched=matched, total=total, score=score, missing=missing)


def score_atlas(atlas: Atlas | dict[str, Any]) -> RichnessReport:
    """Compute a 0..1 structural and semantic richness score for ``atlas``."""
    model = atlas if isinstance(atlas, Atlas) else Atlas.model_validate(atlas)

    # 1. Roles: every non-holder entity has a core role:* tag.
    role_elig = [e for e in model.entities if e.kind not in _HOLDER_KINDS]
    role_missing = [
        e.id for e in role_elig if not any(tag in _VALID_ROLES for tag in e.tags)
    ]
    roles_fam = _fraction("roles", len(role_elig) - len(role_missing), len(role_elig), role_missing)

    # 2. Triggers: every entry-point / minor-entry / interface declares valid attrs.trigger.
    entries = [
        e
        for e in model.entities
        if "entry-point" in e.tags or "minor-entry" in e.tags or e.kind == "interface"
    ]
    trig_missing = [
        e.id for e in entries if e.attrs.get("trigger") not in _VALID_TRIGGERS
    ]
    triggers_fam = _fraction(
        "triggers", len(entries) - len(trig_missing), len(entries), trig_missing
    )

    # 3. Stores: every datastore or broker declares attrs.engine.
    stores = [e for e in model.entities if e.kind in _STORE_KINDS]
    store_missing = [e.id for e in stores if not e.attrs.get("engine")]
    stores_fam = _fraction("stores", len(stores) - len(store_missing), len(stores), store_missing)

    # 4. Interfaces: every interface entity declares attrs.protocol.
    ifaces = [e for e in model.entities if e.kind == "interface"]
    iface_missing = [e.id for e in ifaces if not e.attrs.get("protocol")]
    ifaces_fam = _fraction(
        "interfaces", len(ifaces) - len(iface_missing), len(ifaces), iface_missing
    )

    # 5. Flows: steps after the first explain why control arrives there.
    later_steps = [
        (flow.id, idx + 1, step)
        for flow in model.flows
        for idx, step in enumerate(flow.steps)
        if idx > 0
    ]
    flow_missing = [
        f"{fid} step {num} ({step.at})"
        for fid, num, step in later_steps
        if not (step.why and step.why.strip())
    ]
    flows_fam = _fraction(
        "flows", len(later_steps) - len(flow_missing), len(later_steps), flow_missing
    )

    # 6. Stories: end-to-end journeys joining >= 2 flows (expected once >= 3 flows exist).
    if not model.stories:
        if len(model.flows) >= 3:
            stories_fam = FamilyScore(
                "stories", 0, 1, 0.0, [f"{len(model.flows)} flows but no story"]
            )
        else:
            stories_fam = FamilyScore("stories", 1, 1, 1.0, [])
    else:
        bad_stories = [
            s.id
            for s in model.stories
            if len({b.flow for _, b in walk(s.beats, "") if isinstance(b, FlowBeat)}) < 2
        ]
        stories_fam = _fraction(
            "stories", len(model.stories) - len(bad_stories), len(model.stories), bad_stories
        )

    # 7. Regions: first split level from the root(s) with > 1 entity (target 3-7 regions).
    by_parent: dict[str | None, list[str]] = {}
    known_ids = {e.id for e in model.entities}
    for e in model.entities:
        parent = e.parent if e.parent in known_ids else None
        by_parent.setdefault(parent, []).append(e.id)
    level = by_parent.get(None, [])
    while len(level) == 1 and by_parent.get(level[0]):
        level = by_parent[level[0]]
    # Edge regions (people, outside services, stores, tooling: tagged ``edge:*``) sit on the
    # board's rim and are not working regions.
    edge_ids = {e.id for e in model.entities if any(t.startswith("edge:") for t in e.tags)}
    n_reg = len([i for i in level if i not in edge_ids])
    if n_reg > 7:
        regions_fam = FamilyScore(
            "regions",
            7,
            n_reg,
            round(7 / n_reg, 3),
            [f"{n_reg} working regions (target at most 7; group under packages or clusters)"],
        )
    elif 3 <= n_reg <= 7:
        regions_fam = FamilyScore("regions", n_reg, n_reg, 1.0, [])
    elif len(role_elig) < 8:
        regions_fam = FamilyScore("regions", max(1, n_reg), max(1, n_reg), 1.0, [])
    elif n_reg == 0:
        regions_fam = FamilyScore(
            "regions", 0, 3, 0.0, ["no working regions yet (target 3-7)"]
        )
    else:
        regions_fam = FamilyScore(
            "regions",
            n_reg,
            3,
            round(n_reg / 3, 3),
            [f"only {n_reg} working region(s) (target 3-7)"],
        )

    families = [
        roles_fam,
        triggers_fam,
        stores_fam,
        ifaces_fam,
        flows_fam,
        stories_fam,
        regions_fam,
    ]
    overall = sum(f.score for f in families) / len(families)
    return RichnessReport(score=overall, families=families)
