"""Pass 4: warnings about atlases that are valid but thin, wordy or hard to read."""

from __future__ import annotations

from collections.abc import Iterator

from ...model import ChoiceBeat, FlowBeat, RepeatBeat
from ...model.story import walk
from ..context import Context
from ..registry import check
from ..report import Diagnostic, info, warning

#: Kinds that stand for nothing in the code, so W405 does not ask them for a source.
SOURCELESS_KINDS = ("external_service", "cluster", "actor")
#: With this many flows, an atlas with no story is missing its end-to-end picture.
STORY_WORTHY_FLOWS = 3


def _over(text: str | None, budget: int, pointer: str, what: str) -> Iterator[Diagnostic]:
    if text and len(text) > budget:
        yield warning(
            "W401",
            pointer,
            f"{what} is {len(text)} characters, over the budget of {budget}.",
            "The scene shows very little text. Split it into notes or tighten it.",
        )


@check("lint")
def text_budgets(ctx: Context) -> Iterator[Diagnostic]:
    opts = ctx.options
    for section in ("entities", "groups"):
        for i, thing in enumerate(getattr(ctx.atlas, section)):
            yield from _over(thing.name, opts.name_budget, f"/{section}/{i}/name", "Name")
            yield from _over(
                thing.summary, opts.summary_budget, f"/{section}/{i}/summary", "Summary"
            )
    for i, rel in enumerate(ctx.atlas.relationships):
        yield from _over(rel.label, opts.name_budget, f"/relationships/{i}/label", "Label")
        yield from _over(rel.summary, opts.summary_budget, f"/relationships/{i}/summary", "Summary")
    for pointer, note in ctx.notes():
        yield from _over(note.text, opts.note_budget, f"{pointer}/text", "Note")
    for i, flow in enumerate(ctx.atlas.flows):
        yield from _over(flow.name, opts.name_budget * 2, f"/flows/{i}/name", "Flow name")
        yield from _over(flow.summary, opts.summary_budget, f"/flows/{i}/summary", "Summary")
        for j, step in enumerate(flow.steps):
            yield from _over(
                step.caption, opts.caption_budget, f"/flows/{i}/steps/{j}/caption", "Caption"
            )
            yield from _over(step.why, opts.caption_budget, f"/flows/{i}/steps/{j}/why", "Why")
            yield from _over(step.asks, opts.name_budget, f"/flows/{i}/steps/{j}/asks", "Asks")
            yield from _over(step.gives, opts.name_budget, f"/flows/{i}/steps/{j}/gives", "Gives")
    for i, story in enumerate(ctx.atlas.stories):
        yield from _over(story.name, opts.name_budget * 2, f"/stories/{i}/name", "Story name")
        yield from _over(story.summary, opts.summary_budget, f"/stories/{i}/summary", "Summary")
    for pointer, beat in ctx.beats():
        yield from _over(beat.caption, opts.caption_budget, f"{pointer}/caption", "Caption")
        if isinstance(beat, RepeatBeat):
            yield from _over(beat.label, opts.name_budget, f"{pointer}/label", "Repeat label")
        if isinstance(beat, ChoiceBeat):
            for j, branch in enumerate(beat.branches):
                yield from _over(
                    branch.when, opts.name_budget * 2, f"{pointer}/branches/{j}/when", "Condition"
                )


@check("lint")
def thin_stories(ctx: Context) -> Iterator[Diagnostic]:
    """A story earns its place by joining flows. One flow alone is just that flow."""
    for i, story in enumerate(ctx.atlas.stories):
        flows = {b.flow for _, b in walk(story.beats, "") if isinstance(b, FlowBeat)}
        if len(flows) < 2:
            yield warning(
                "W415",
                f"/stories/{i}",
                f"Story '{story.id}' plays {len(flows)} flow(s).",
                "A story joins at least two flows end to end. Add the flows that come before "
                "and after, or drop the story.",
            )
    for pointer, beat in ctx.beats():
        if isinstance(beat, ChoiceBeat) and all(not branch.beats for branch in beat.branches):
            yield warning(
                "W416",
                pointer,
                "Every branch of this choice is empty.",
                "Put the beats that happen on at least one branch, or drop the choice.",
            )
    if len(ctx.atlas.flows) >= STORY_WORTHY_FLOWS and not ctx.atlas.stories:
        yield info(
            "I403",
            "/stories",
            f"The atlas has {len(ctx.atlas.flows)} flows and no story.",
            "Write a story for each thing a person does end to end, composed from the flows.",
        )


@check("lint")
def thin_entities(ctx: Context) -> Iterator[Diagnostic]:
    silent = len(ctx.atlas.entities) > 1 and not any(e.notes for e in ctx.atlas.entities)
    if silent:  # one fact about the atlas, not one per entity
        yield warning(
            "W403",
            "/entities",
            f"None of the {len(ctx.atlas.entities)} entities has notes.",
            "Add at least a `why` note to each. The atlas should explain, not only list.",
        )
    for i, entity in enumerate(ctx.atlas.entities):
        pointer = f"/entities/{i}"
        if not entity.summary:
            yield warning(
                "W402",
                pointer,
                f"Entity '{entity.id}' has no summary.",
                "Say what it is in one sentence.",
            )
        if not entity.notes and not silent:
            yield warning(
                "W403",
                pointer,
                f"Entity '{entity.id}' has no notes.",
                "Add at least a `why` note. The atlas should explain, not only list.",
            )
        sourceless = entity.origin == "external" or entity.kind in SOURCELESS_KINDS
        if not entity.source and not sourceless:
            yield warning(
                "W405",
                pointer,
                f"Entity '{entity.id}' has no source reference.",
                "Point at the file or folder it stands for.",
            )


@check("lint")
def unsupported_claims(ctx: Context) -> Iterator[Diagnostic]:
    for pointer, note in ctx.notes():
        if not note.evidence:
            yield info(
                "I401", pointer, "Note has no evidence, so viewers will mark it as inferred."
            )
    for i, rel in enumerate(ctx.atlas.relationships):
        if not rel.evidence:
            yield info(
                "I402",
                f"/relationships/{i}",
                f"Relationship {rel.from_} -> {rel.to} has no evidence.",
            )


@check("lint")
def readability(ctx: Context) -> Iterator[Diagnostic]:
    index = {e.id: i for i, e in enumerate(ctx.atlas.entities)}
    for parent, kids in ctx.children.items():
        if len(kids) > ctx.options.max_children and parent in index:
            yield warning(
                "W407",
                f"/entities/{index[parent]}",
                f"'{parent}' has {len(kids)} children, more than a readable scene holds "
                f"({ctx.options.max_children}).",
                "Introduce an intermediate grouping entity.",
            )
    roots = [e for e in ctx.atlas.entities if e.parent is None]
    if len(roots) > ctx.options.max_children:
        yield warning(
            "W407",
            "/entities",
            f"The atlas has {len(roots)} top-level entities.",
            "Give them a common parent, for example a `system`.",
        )
    linked = {end for r in ctx.atlas.relationships for end in (r.from_, r.to)}
    if len(ctx.atlas.entities) > 1:
        for i, entity in enumerate(ctx.atlas.entities):
            alone = entity.parent is None and entity.id not in ctx.children
            if alone and entity.id not in linked:
                yield warning(
                    "W408",
                    f"/entities/{i}",
                    f"Entity '{entity.id}' is connected to nothing.",
                    "Give it a parent or a relationship, or remove it.",
                )
    for i, rel in enumerate(ctx.atlas.relationships):
        if rel.from_ == rel.to:
            yield warning(
                "W412", f"/relationships/{i}", "Relationship starts and ends at the same entity."
            )
    child_groups = {g.parent for g in ctx.atlas.groups if g.parent}
    for i, group in enumerate(ctx.atlas.groups):
        if not group.members and group.id not in child_groups:
            yield warning("W411", f"/groups/{i}", f"Group '{group.id}' is empty.")


@check("lint")
def entry_points_have_flows(ctx: Context) -> Iterator[Diagnostic]:
    in_flow = {step.at for flow in ctx.atlas.flows for step in flow.steps}
    entries = [
        (i, entity)
        for i, entity in enumerate(ctx.atlas.entities)
        if entity.kind == "interface" or "entry-point" in entity.tags
    ]
    if len(entries) > 1 and not ctx.atlas.flows:
        yield warning(
            "W409",
            "/flows",
            f"The atlas has {len(entries)} entry points and no flows.",
            "Write a flow from each, so the behaviour can be stepped through.",
        )
        return
    for i, entity in entries:
        if entity.id not in in_flow:
            yield warning(
                "W409",
                f"/entities/{i}",
                f"Entry point '{entity.id}' appears in no flow.",
                "Write a flow that passes through it, so its behaviour can be stepped through.",
            )


def _is_entry(entity: object) -> bool:
    tags = getattr(entity, "tags", [])
    return (
        getattr(entity, "kind", None) == "interface"
        or "entry-point" in tags
        or "minor-entry" in tags
    )


@check("lint")
def flows_start_at_entry_points(ctx: Context) -> Iterator[Diagnostic]:
    """A flow's first step is where work enters, which a viewer uses as its start."""
    if not ctx.atlas.flows:
        return
    if not any(_is_entry(e) for e in ctx.atlas.entities):
        yield warning(
            "W414",
            "/flows",
            "The atlas has flows but marks no entry point.",
            "Tag the entity each flow starts at with `entry-point`, or make it an `interface`.",
        )
        return
    for i, flow in enumerate(ctx.atlas.flows):
        if flow.forks is not None:
            continue  # A branch starts where it leaves its parent flow, not where work enters.
        first = ctx.entities.get(flow.steps[0].at)
        if first is not None and not _is_entry(first):
            yield warning(
                "W413",
                f"/flows/{i}/steps/0/at",
                f"Flow '{flow.id}' starts at '{first.id}', which is not an entry point.",
                "Start the flow where work enters your code, and tag that entity `entry-point`.",
            )


@check("lint")
def metrics_have_defs(ctx: Context) -> Iterator[Diagnostic]:
    used: set[str] = set()
    for section in ("entities", "relationships", "groups"):
        for thing in getattr(ctx.atlas, section):
            used |= set(thing.metrics)
    for name in sorted(used - set(ctx.atlas.metric_defs)):
        yield warning(
            "W410",
            "/metric_defs",
            f"Metric '{name}' has no entry in `metric_defs`.",
            "Give it a label and unit so the viewer can show it as a gauge.",
        )


#: Kinds that hold other things and have no code of their own to link.
_HOLDERS = ("system", "cluster")


def _lineage(ctx: Context, entity_id: str) -> set[str]:
    """An entity with everything above it and everything inside it."""
    out = {entity_id, *ctx.ancestors(entity_id)}
    stack = list(ctx.children.get(entity_id, []))
    while stack:
        current = stack.pop()
        if current not in out:
            out.add(current)
            stack += ctx.children.get(current, [])
    return out


@check("lint")
def unlinked_entities(ctx: Context) -> Iterator[Diagnostic]:
    """W408 only sees entities with no parent. This sees the ones inside a codebase.

    An entity is connected when a relationship or a flow step touches it or
    anything inside it. Only the topmost unconnected entity is reported.
    """
    if len(ctx.atlas.entities) < 2:
        return
    touched = {end for r in ctx.atlas.relationships for end in (r.from_, r.to)}
    touched |= {step.at for flow in ctx.atlas.flows for step in flow.steps}
    connected: set[str] = set()
    for entity_id in touched:
        connected |= {entity_id, *ctx.ancestors(entity_id)}

    def excused(entity_id: str) -> bool:
        chain = [entity_id, *ctx.ancestors(entity_id)]
        return any("standalone" in ctx.entities[e].tags for e in chain if e in ctx.entities)

    def loose(entity_id: str) -> bool:
        entity = ctx.entities[entity_id]
        return entity_id not in connected and entity.kind not in _HOLDERS and not excused(entity_id)

    for i, entity in enumerate(ctx.atlas.entities):
        if not loose(entity.id):
            continue
        if entity.parent is None and entity.id not in ctx.children:
            continue  # W408 reports this one.
        if entity.parent in ctx.entities and loose(entity.parent):
            continue  # Reported once, at the parent.
        yield warning(
            "W420",
            f"/entities/{i}",
            f"Entity '{entity.id}' has no relationship at it or inside it, and is in no flow.",
            "Link it to what it uses or what uses it. If it really stands alone, tag it "
            "`standalone` and say why in a `why` note.",
        )


@check("lint")
def minor_entries_say_when(ctx: Context) -> Iterator[Diagnostic]:
    """A minor entry needs no flow, but must still say what sets it off."""
    for i, entity in enumerate(ctx.atlas.entities):
        if "minor-entry" not in entity.tags:
            continue
        if "entry-point" in entity.tags:
            yield warning(
                "W421",
                f"/entities/{i}/tags",
                f"Entity '{entity.id}' is tagged both `entry-point` and `minor-entry`.",
                "Keep one. `entry-point` needs a flow. `minor-entry` needs a `when` note.",
            )
        elif not any(note.aspect == "when" for note in entity.notes):
            yield warning(
                "W421",
                f"/entities/{i}",
                f"Minor entry '{entity.id}' has no `when` note.",
                "Say in one `when` note what sets it off. It needs no flow.",
            )


@check("lint")
def role_vocabulary(ctx: Context) -> Iterator[Diagnostic]:
    """Role tags must come from the core pack's `role` tag family."""
    core = ctx.registry.packs.get("core")
    known = (
        {
            name
            for name, tag in core.tags.items()
            if tag.family == "role" and name.startswith("role:")
        }
        if core
        else set()
    )
    if not known:
        return
    for i, entity in enumerate(ctx.atlas.entities):
        for tag in entity.tags:
            if tag.startswith("role:") and tag not in known:
                yield warning(
                    "W483",
                    f"/entities/{i}/tags",
                    f"Unknown role tag '{tag}'.",
                    f"Known roles: {', '.join(sorted(known))}.",
                )


_KNOWN_TRIGGERS = ("person", "request", "timer", "event", "pipeline", "lifecycle")


@check("lint")
def trigger_vocabulary(ctx: Context) -> Iterator[Diagnostic]:
    """Entity ``attrs.trigger`` values must come from the canonical trigger vocabulary."""
    for i, entity in enumerate(ctx.atlas.entities):
        if "trigger" not in entity.attrs:
            continue
        trig = entity.attrs["trigger"]
        if not isinstance(trig, str) or trig not in _KNOWN_TRIGGERS:
            yield warning(
                "W482",
                f"/entities/{i}/attrs/trigger",
                f"Unknown trigger '{trig}'.",
                f"Use one of: {', '.join(_KNOWN_TRIGGERS)}.",
            )


@check("lint")
def team_basics(ctx: Context) -> Iterator[Diagnostic]:
    # Run commands came with format 0.2.0, so asking for them is only fair once the atlas
    # carries team knowledge: teams, or commands for some other source. An atlas without
    # either (any 0.1 atlas, a repository with no CODEOWNERS or team file) is not nagged.
    sources = ctx.atlas.sources
    knows_team = bool(ctx.atlas.teams) or any(s.commands for s in sources)
    for i, source in enumerate(sources if knows_team else []):
        if not source.commands:
            yield warning(
                "W430",
                f"/sources/{i}/commands",
                f"Source '{source.id}' says nothing about how to set it up, build, test or run it.",
                "Add `commands` (from the survey's entry candidates a person runs), or list them "
                "under [[command]] in the source's .codeatlas/team.toml.",
            )
    with_code = [e for e in ctx.atlas.entities if e.source]
    unowned = [e for e in with_code if not e.owners]
    if with_code and unowned and ctx.atlas.teams:
        yield info(
            "I404",
            "/entities",
            f"{len(unowned)} of {len(with_code)} entities with source files have no owner.",
            "Owners come from CODEOWNERS, then .codeatlas/team.toml. `codeatlas team apply` "
            "lists what each source covers.",
        )


@check("lint")
def team_knowledge(ctx: Context) -> Iterator[Diagnostic]:
    """Homes people agreed that the code has drifted from, and proposals nobody has looked at."""
    for i, home in enumerate(ctx.atlas.homes):
        health = home.health
        if home.status != "agreed" or health is None or health.follow >= health.files:
            continue
        broken = health.files - health.follow
        sample = ", ".join(f"{p} ({health.why.get(p, '?')})" for p in health.outliers[:3])
        yield warning(
            "W431",
            f"/homes/{i}/health",
            f"{broken} of {health.files} files do not follow home '{home.id}' "
            f"({home.where}): {sample}.",
            "Move or rename them, or change the home in the team file if the convention moved. "
            "`codeatlas homes check` lists them all.",
        )
    waiting = (
        sum(1 for h in ctx.atlas.homes if h.status == "proposed")
        + sum(1 for t in ctx.atlas.terms if t.status == "proposed")
        + sum(1 for g in ctx.atlas.guides if g.status == "proposed")
        + sum(1 for r in ctx.atlas.owner_rules if r.origin == "proposed")
    )
    if waiting:
        yield info(
            "I405",
            "/",
            f"{waiting} proposals (homes, terms, guides, owners) are waiting for a person.",
            "`codeatlas team diff <source root>` shows them as TOML to copy into team.toml.",
        )
    unlinked = [d.id for d in ctx.atlas.decisions if not d.affects]
    if unlinked:
        yield info(
            "I406",
            "/decisions",
            f"{len(unlinked)} decision records are not linked to the code they shaped: "
            + ", ".join(unlinked[:5])
            + ("..." if len(unlinked) > 5 else "")
            + ".",
            "Link them in the Team phase, or pin them under [[decision]] in team.toml.",
        )
