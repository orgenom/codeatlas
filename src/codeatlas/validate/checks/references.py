"""Pass 2: every id resolves, and neither tree has a cycle."""

from __future__ import annotations

from collections.abc import Iterable, Iterator
from typing import Any

from ...model import EditBeat, FlowBeat, MomentBeat, Selector, StopBeat
from ...model.knowledge import LENS_ALIASES
from ...paths import is_glob
from ..context import Context
from ..registry import check
from ..report import Diagnostic, error


def _duplicates(items: Iterable[Any], section: str) -> Iterator[Diagnostic]:
    seen: dict[str, int] = {}
    for i, item in enumerate(items):
        ident = getattr(item, "id", None)
        if ident is None:
            continue
        if ident in seen:
            yield error(
                "E201",
                f"/{section}/{i}/id",
                f"Duplicate id '{ident}' (first used at /{section}/{seen[ident]}).",
                "Ids must be unique within their list. Use a path-like slug.",
            )
        else:
            seen[ident] = i


@check("references")
def unique_ids(ctx: Context) -> Iterator[Diagnostic]:
    for section in (
        "sources",
        "entities",
        "relationships",
        "groups",
        "flows",
        "stories",
        "constraints",
        "homes",
        "lenses",
        "guides",
        "decisions",
    ):
        yield from _duplicates(getattr(ctx.atlas, section), section)


def _cycle(start: str, parent_of: dict[str, str | None]) -> bool:
    seen = {start}
    current = parent_of.get(start)
    while current is not None:
        if current in seen:
            return True
        seen.add(current)
        current = parent_of.get(current)
    return False


@check("references")
def entity_tree(ctx: Context) -> Iterator[Diagnostic]:
    parent_of = {e.id: e.parent for e in ctx.atlas.entities}
    for i, entity in enumerate(ctx.atlas.entities):
        if entity.parent is None:
            continue
        if entity.parent not in ctx.entities:
            yield error(
                "E202",
                f"/entities/{i}/parent",
                f"Parent '{entity.parent}' is not an entity in this atlas.",
                "Add the parent entity or fix the id.",
            )
        elif _cycle(entity.id, parent_of):
            yield error(
                "E203",
                f"/entities/{i}/parent",
                f"Entity '{entity.id}' is its own ancestor.",
                "Containment must be a tree. Break the loop.",
            )
        for j, near in enumerate(entity.layout.near if entity.layout else []):
            if near not in ctx.entities:
                yield error(
                    "E212", f"/entities/{i}/layout/near/{j}", f"Unknown entity '{near}' in `near`."
                )


@check("references")
def relationship_ends(ctx: Context) -> Iterator[Diagnostic]:
    for i, rel in enumerate(ctx.atlas.relationships):
        for name, ident in (("from", rel.from_), ("to", rel.to)):
            if ident not in ctx.entities:
                yield error(
                    "E204",
                    f"/relationships/{i}/{name}",
                    f"Relationship end '{ident}' is not an entity in this atlas.",
                    "Relationships connect two entities. Groups and sources cannot be ends.",
                )


@check("references")
def group_tree(ctx: Context) -> Iterator[Diagnostic]:
    parent_of = {g.id: g.parent for g in ctx.atlas.groups}
    for i, group in enumerate(ctx.atlas.groups):
        for j, member in enumerate(group.members):
            if member not in ctx.entities:
                yield error(
                    "E205",
                    f"/groups/{i}/members/{j}",
                    f"Group member '{member}' is not an entity in this atlas.",
                    "Members are entity ids. To nest groups use the group's `parent`.",
                )
        if group.parent is None:
            continue
        if group.parent not in ctx.groups:
            yield error(
                "E206",
                f"/groups/{i}/parent",
                f"Group parent '{group.parent}' is not a group in this atlas.",
            )
        elif _cycle(group.id, parent_of):
            yield error("E206", f"/groups/{i}/parent", f"Group '{group.id}' is its own ancestor.")


@check("references")
def source_refs(ctx: Context) -> Iterator[Diagnostic]:
    for pointer, ref in ctx.source_refs():
        if ref.source not in ctx.source_ids:
            yield error(
                "E207",
                f"{pointer}/source",
                f"Source '{ref.source}' is not declared in `sources`.",
                "Add it to the top-level `sources` list or fix the id.",
            )
        if ref.lines is None:
            continue
        start, end = ref.lines
        if is_glob(ref.path) or ref.path.endswith("/"):
            yield error(
                "E211",
                f"{pointer}/lines",
                "A line range needs a single file, but the path is a glob or a directory.",
                "Point at one file, or drop `lines`.",
            )
        elif start < 1 or end < start:
            yield error(
                "E211",
                f"{pointer}/lines",
                f"Line range [{start}, {end}] is not valid.",
                "Lines are 1-based and inclusive, with start <= end.",
            )


def _inside(ctx: Context, entity_id: str) -> set[str]:
    """Every entity beneath one, at any depth."""
    out: set[str] = set()
    stack = list(ctx.children.get(entity_id, []))
    while stack:
        current = stack.pop()
        if current not in out:
            out.add(current)
            stack += ctx.children.get(current, [])
    return out


@check("references")
def flow_steps(ctx: Context) -> Iterator[Diagnostic]:
    for i, flow in enumerate(ctx.atlas.flows):
        for j, step in enumerate(flow.steps):
            pointer = f"/flows/{i}/steps/{j}"
            if step.at not in ctx.entities:
                yield error(
                    "E208", f"{pointer}/at", f"Step entity '{step.at}' is not in this atlas."
                )
                continue
            if step.via is None:
                continue
            rel = ctx.relationships.get(step.via)
            if rel is None:
                yield error(
                    "E209",
                    f"{pointer}/via",
                    f"No relationship has the id '{step.via}'.",
                    "Give the relationship an `id`, then refer to it here.",
                )
                continue
            # Links are written at the most precise level and steps at whatever level
            # reads best, so the link may end above the step's entity or inside it.
            around = {step.at, *ctx.ancestors(step.at), *_inside(ctx, step.at)}
            if not around & {rel.from_, rel.to}:
                yield error(
                    "E210",
                    f"{pointer}/via",
                    f"Relationship '{step.via}' ({rel.from_} -> {rel.to}) does not touch "
                    f"'{step.at}', anything containing it, or anything inside it.",
                    "A step arrives `at` an entity by a relationship that ends there.",
                )


@check("references")
def flow_branches(ctx: Context) -> Iterator[Diagnostic]:
    for i, flow in enumerate(ctx.atlas.flows):
        for field, step_field in (("forks", "after"), ("rejoins", "at")):
            link = getattr(flow, field)
            if link is None:
                continue
            other = ctx.flows.get(link.flow)
            if other is None or other.id == flow.id:
                yield error(
                    "E216",
                    f"/flows/{i}/{field}/flow",
                    f"`{field}` names '{link.flow}', which is not another flow in this atlas.",
                )
            elif getattr(link, step_field) > len(other.steps):
                yield error(
                    "E216",
                    f"/flows/{i}/{field}/{step_field}",
                    f"Flow '{other.id}' has {len(other.steps)} steps, so it has no step "
                    f"{getattr(link, step_field)}.",
                )


@check("references")
def lifecycles(ctx: Context) -> Iterator[Diagnostic]:
    for i, entity in enumerate(ctx.atlas.entities):
        cycle = entity.lifecycle
        if cycle is None:
            continue
        ids: set[str] = set()
        for j, state in enumerate(cycle.states):
            if state.id in ids:
                yield error(
                    "E217",
                    f"/entities/{i}/lifecycle/states/{j}/id",
                    f"Duplicate state id '{state.id}'.",
                )
            ids.add(state.id)
        for j, move in enumerate(cycle.transitions):
            for end, value in (("from", move.from_), ("to", move.to)):
                if value not in ids:
                    yield error(
                        "E217",
                        f"/entities/{i}/lifecycle/transitions/{j}/{end}",
                        f"Transition {end} '{value}' is not a state of this lifecycle.",
                    )
    for i, flow in enumerate(ctx.atlas.flows):
        for j, step in enumerate(flow.steps):
            if step.state is None:
                continue
            owner = ctx.entities.get(step.state.of or step.at)
            states = {s.id for s in owner.lifecycle.states} if owner and owner.lifecycle else set()
            if step.state.to not in states:
                yield error(
                    "E218",
                    f"/flows/{i}/steps/{j}/state",
                    f"'{step.state.of or step.at}' has no lifecycle state '{step.state.to}'.",
                    "Name an entity that has a `lifecycle` in `of`, and one of its states in `to`.",
                )


@check("references")
def constraint_selectors(ctx: Context) -> Iterator[Diagnostic]:
    for i, rule in enumerate(ctx.atlas.constraints):
        sides: list[tuple[str, Selector | None]] = [
            ("forbid_from", rule.forbid_from), ("forbid_to", rule.forbid_to)
        ]  # fmt: skip
        for j, allowed in enumerate(rule.except_):
            sides += [(f"except/{j}/from", allowed.from_), (f"except/{j}/to", allowed.to)]
            if allowed.relationship and allowed.relationship not in ctx.relationships:
                yield error(
                    "E219",
                    f"/constraints/{i}/except/{j}/relationship",
                    f"No relationship has the id '{allowed.relationship}'.",
                    "An exception names a relationship by its `id`. Give the link an id, "
                    "or fix this one.",
                )
        for side, selector in sides:
            if selector is None:
                continue
            if selector.entity and selector.entity not in ctx.entities:
                yield error(
                    "E219",
                    f"/constraints/{i}/{side}/entity",
                    f"Unknown entity '{selector.entity}' in a constraint.",
                )
            if selector.group and selector.group not in ctx.groups:
                yield error(
                    "E219",
                    f"/constraints/{i}/{side}/group",
                    f"Unknown group '{selector.group}' in a constraint.",
                )


@check("references")
def story_beats(ctx: Context) -> Iterator[Diagnostic]:
    for pointer, beat in ctx.beats():
        if isinstance(beat, FlowBeat) and beat.flow not in ctx.flows:
            yield error(
                "E214",
                f"{pointer}/flow",
                f"No flow has the id '{beat.flow}'.",
                "A story plays flows that are in this atlas. Write the flow first, or fix the id.",
            )
        if isinstance(beat, MomentBeat) and beat.at is not None and beat.at not in ctx.entities:
            yield error("E215", f"{pointer}/at", f"Moment entity '{beat.at}' is not in this atlas.")
        if isinstance(beat, StopBeat | EditBeat):
            if beat.at is not None and beat.at not in ctx.entities and beat.at not in ctx.groups:
                yield error("E222", f"{pointer}/at", f"'{beat.at}' is not an entity or group here.")
            if (
                isinstance(beat, EditBeat)
                and beat.home
                and beat.home not in {h.id for h in ctx.atlas.homes}
            ):
                yield error("E222", f"{pointer}/home", f"No home has the id '{beat.home}'.")


@check("references")
def style_matches(ctx: Context) -> Iterator[Diagnostic]:
    for i, rule in enumerate(ctx.atlas.styles):
        for field, known, what in (
            ("group", ctx.groups, "group"),
            ("source", ctx.source_ids, "source"),
        ):
            value = getattr(rule.match, field)
            for ident in [value] if isinstance(value, str) else value or []:
                if ident not in known:
                    yield error(
                        "E213", f"/styles/{i}/match/{field}", f"Unknown {what} '{ident}' in match."
                    )


@check("references")
def team_refs(ctx: Context) -> Iterator[Diagnostic]:
    yield from _duplicates(ctx.atlas.teams, "teams")
    teams = {t.id for t in ctx.atlas.teams}
    for i, entity in enumerate(ctx.atlas.entities):
        for j, owner in enumerate(entity.owners):
            if owner.team not in teams:
                yield error(
                    "E220",
                    f"/entities/{i}/owners/{j}/team",
                    f"Owner '{owner.team}' is not a team in `teams`.",
                    "Owners are written by `codeatlas team apply`. Re-run it rather than editing.",
                )
    for i, rule in enumerate(ctx.atlas.owner_rules):
        for j, team in enumerate(rule.teams):
            if team not in teams:
                yield error(
                    "E220",
                    f"/owner_rules/{i}/teams/{j}",
                    f"Unknown team '{team}' in an owner rule.",
                )
        if rule.source and rule.source not in ctx.source_ids:
            yield error(
                "E221", f"/owner_rules/{i}/source", f"Owner rule source '{rule.source}' is unknown."
            )
        if rule.entity and rule.entity not in ctx.entities:
            yield error(
                "E221", f"/owner_rules/{i}/entity", f"Owner rule entity '{rule.entity}' is unknown."
            )
        if rule.group and rule.group not in ctx.groups:
            yield error(
                "E221", f"/owner_rules/{i}/group", f"Owner rule group '{rule.group}' is unknown."
            )


@check("references")
def knowledge_refs(ctx: Context) -> Iterator[Diagnostic]:
    """Homes, terms, lenses, guides and decisions point at things that exist."""
    teams = {t.id for t in ctx.atlas.teams}
    guides = {g.id for g in ctx.atlas.guides}
    places = set(ctx.entities) | set(ctx.groups)
    hint = "Fix it in the team file it came from (.codeatlas/team.toml), then re-run `team apply`."
    for i, home in enumerate(ctx.atlas.homes):
        if home.source and home.source not in ctx.source_ids:
            yield error("E222", f"/homes/{i}/source", f"Home source '{home.source}' is unknown.")
        if home.owner and home.owner not in teams:
            yield error(
                "E220", f"/homes/{i}/owner", f"Home owner '{home.owner}' is not a team.", hint
            )
        if home.recipe and home.recipe not in guides:
            yield error("E222", f"/homes/{i}/recipe", f"No guide has the id '{home.recipe}'.", hint)
        if home.entity and home.entity not in ctx.entities:
            yield error("E222", f"/homes/{i}/entity", f"Home entity '{home.entity}' is unknown.")
    for i, term in enumerate(ctx.atlas.terms):
        for j, target in enumerate(term.maps):
            if target not in places:
                yield error(
                    "E222",
                    f"/terms/{i}/maps/{j}",
                    f"Term '{term.term}' maps to unknown '{target}'.",
                    hint,
                )
    known_lenses = (
        {lens.id for lens in ctx.atlas.lenses}
        | set(ctx.registry.names("lenses"))
        | set(LENS_ALIASES)
    )
    for i, lens in enumerate(ctx.atlas.lenses):
        if lens.from_ and lens.from_ not in known_lenses:
            yield error(
                "E222",
                f"/lenses/{i}/from",
                f"Lens '{lens.id}' starts from unknown lens '{lens.from_}'.",
                hint,
            )
        if lens.start and lens.start not in guides:
            yield error(
                "E222",
                f"/lenses/{i}/start",
                f"Lens '{lens.id}' starts unknown guide '{lens.start}'.",
                hint,
            )
    for i, guide in enumerate(ctx.atlas.guides):
        for j, lens_id in enumerate(guide.for_):
            if lens_id not in known_lenses:
                yield error(
                    "E222",
                    f"/guides/{i}/for/{j}",
                    f"Guide '{guide.id}' is for unknown lens '{lens_id}'.",
                    hint,
                )
    decisions = {d.id for d in ctx.atlas.decisions}
    for i, decision in enumerate(ctx.atlas.decisions):
        for j, target in enumerate(decision.affects):
            if target not in places:
                yield error(
                    "E222",
                    f"/decisions/{i}/affects/{j}",
                    f"Decision '{decision.id}' affects unknown '{target}'.",
                    hint,
                )
        if decision.superseded_by and decision.superseded_by not in decisions:
            yield error(
                "E222",
                f"/decisions/{i}/superseded_by",
                f"No decision has the id '{decision.superseded_by}'.",
            )
