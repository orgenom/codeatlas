"""How much an atlas says, scored without an expectations file (``codeatlas score``).

Two halves of equal weight. **Structure** is what a script can settle: roles, triggers, stores,
interfaces, regions. **Explanation** is what somebody has to work out: notes, flows, stories. A
map with no explanation therefore never scores above a half, however tidy its structure is.
Within a half each family counts the same, and one with nothing to score is left out.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from ..explore.propose.rules import ROLE_TAGS, TRIGGERS
from ..model import Atlas, FlowBeat
from ..model.story import walk

_HOLDER_KINDS = frozenset({"system", "repository", "cluster", "actor"})
_STORE_KINDS = frozenset({"datastore", "broker"})
#: The families that say how the code behaves and why.
EXPLANATION = ("notes", "flows", "stories")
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


def _mean(families: list[FamilyScore]) -> float | None:
    counted = [f.score for f in families if f.total]
    return sum(counted) / len(counted) if counted else None


@dataclass
class RichnessReport:
    """The score of every family, of each half, and of the whole."""

    families: list[FamilyScore]

    @property
    def structure(self) -> float | None:
        return _mean([f for f in self.families if f.name not in EXPLANATION])

    @property
    def explanation(self) -> float | None:
        return _mean([f for f in self.families if f.name in EXPLANATION])

    @property
    def score(self) -> float:
        halves = [half for half in (self.structure, self.explanation) if half is not None]
        return sum(halves) / len(halves) if halves else 0.0

    @property
    def silent(self) -> list[str]:
        """The explanation families the atlas has nothing in."""
        return [f.name for f in self.families if f.name in EXPLANATION and f.total and not f.score]

    def to_dict(self) -> dict[str, Any]:
        halves = {"structure": self.structure, "explanation": self.explanation}
        return {
            "score": round(self.score, 3),
            **{k: round(v, 3) for k, v in halves.items() if v is not None},
            "families": [f.to_dict() for f in self.families],
        }

    def format(self, *, verbose: bool = False) -> str:
        halves = [("structure", self.structure), ("explanation", self.explanation)]
        shown = ", ".join(f"{name} {half:.0%}" for name, half in halves if half is not None)
        lines = [f"# Richness score: {self.score:.2f} ({self.score:.0%}): {shown}", ""]
        for fam in self.families:
            if not fam.total:
                lines.append(f"{fam.name:<12} -     (none to score)")
                continue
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
    if not model.flows and role_elig:
        starts = f" from any of its {len(entries)} entry points" if entries else ""
        flows_fam = FamilyScore("flows", 0, 1, 0.0, [f"no flow{starts}"])

    # 6. Stories: end-to-end journeys joining >= 2 flows. One or two flows need none.
    if not model.stories:
        if len(model.flows) >= 3:
            said = [f"{len(model.flows)} flows but no story"]
        else:
            said = [] if model.flows else ["no story"]
        stories_fam = FamilyScore("stories", 0, len(said) if role_elig else 0, 0.0, said)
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

    # 8. Notes: every entity says why it is there, how it works or what to watch for.
    note_missing = [e.id for e in model.entities if not e.notes]
    if len(note_missing) == len(model.entities):
        said = ["no entity has a note"] if role_elig else []
        notes_fam = FamilyScore("notes", 0, len(role_elig), 0.0, said)
    else:
        notes_fam = _fraction(
            "notes", len(model.entities) - len(note_missing), len(model.entities), note_missing
        )

    families = [
        roles_fam,
        triggers_fam,
        stores_fam,
        ifaces_fam,
        regions_fam,
        notes_fam,
        flows_fam,
        stories_fam,
    ]
    return RichnessReport(families=families)
