"""What every check receives: the atlas, the vocabulary, the options and useful indexes."""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass, field
from functools import cached_property
from pathlib import Path

from ..model import Atlas, Entity, Flow, Group, Note, Relationship, SourceRef
from ..model.story import Beat, walk
from ..style import StyleResolver
from ..vocab import Registry


@dataclass
class Options:
    """Knobs for a validation run. All have sensible defaults."""

    name_budget: int = 40
    summary_budget: int = 160
    note_budget: int = 240
    caption_budget: int = 120
    max_children: int = 12
    #: Local folder for each source id. Enables the source checks.
    roots: dict[str, Path] = field(default_factory=dict)
    check_sources: bool = False
    #: Folder of the atlas file. Needed to follow child atlases.
    base_dir: Path | None = None
    follow: bool = False


@dataclass
class Context:
    atlas: Atlas
    registry: Registry
    options: Options

    @cached_property
    def entities(self) -> dict[str, Entity]:
        return {e.id: e for e in self.atlas.entities}

    @cached_property
    def groups(self) -> dict[str, Group]:
        return {g.id: g for g in self.atlas.groups}

    @cached_property
    def relationships(self) -> dict[str, Relationship]:
        return {r.id: r for r in self.atlas.relationships if r.id}

    @cached_property
    def flows(self) -> dict[str, Flow]:
        return {f.id: f for f in self.atlas.flows}

    def beats(self) -> Iterator[tuple[str, Beat]]:
        """Every beat of every story and guide, however deep, with its JSON pointer."""
        for i, story in enumerate(self.atlas.stories):
            yield from walk(story.beats, f"/stories/{i}/beats")
        for i, guide in enumerate(self.atlas.guides):
            yield from walk(guide.beats, f"/guides/{i}/beats")

    @cached_property
    def source_ids(self) -> set[str]:
        return {s.id for s in self.atlas.sources}

    @cached_property
    def children(self) -> dict[str, list[str]]:
        out: dict[str, list[str]] = {}
        for entity in self.atlas.entities:
            if entity.parent:
                out.setdefault(entity.parent, []).append(entity.id)
        return out

    @cached_property
    def resolver(self) -> StyleResolver:
        return StyleResolver(self.atlas, self.registry)

    def ancestors(self, entity_id: str) -> list[str]:
        """Ids above an entity, nearest first. Stops safely on a cycle."""
        out: list[str] = []
        current = self.entities.get(entity_id)
        while current and current.parent and current.parent not in out:
            out.append(current.parent)
            current = self.entities.get(current.parent)
        return out

    def notes(self) -> Iterator[tuple[str, Note]]:
        """Every note in the atlas with its JSON pointer."""
        for section in ("entities", "relationships", "groups"):
            for i, thing in enumerate(getattr(self.atlas, section)):
                for j, note in enumerate(thing.notes):
                    yield f"/{section}/{i}/notes/{j}", note
        for i, flow in enumerate(self.atlas.flows):
            for j, step in enumerate(flow.steps):
                for k, note in enumerate(step.notes):
                    yield f"/flows/{i}/steps/{j}/notes/{k}", note
        for pointer, beat in self.beats():
            for k, note in enumerate(beat.notes):
                yield f"{pointer}/notes/{k}", note
        for i, rule in enumerate(self.atlas.constraints):
            for k, note in enumerate(rule.notes):
                yield f"/constraints/{i}/notes/{k}", note

    def source_refs(self) -> Iterator[tuple[str, SourceRef]]:
        """Every source reference in the atlas with its JSON pointer."""
        for i, entity in enumerate(self.atlas.entities):
            for j, ref in enumerate(entity.source):
                yield f"/entities/{i}/source/{j}", ref
        for i, rel in enumerate(self.atlas.relationships):
            for j, ref in enumerate(rel.evidence):
                yield f"/relationships/{i}/evidence/{j}", ref
        for i, flow in enumerate(self.atlas.flows):
            for j, step in enumerate(flow.steps):
                for k, ref in enumerate(step.evidence):
                    yield f"/flows/{i}/steps/{j}/evidence/{k}", ref
        for i, rule in enumerate(self.atlas.constraints):
            for k, ref in enumerate(rule.evidence):
                yield f"/constraints/{i}/evidence/{k}", ref
            for j, allowed in enumerate(rule.except_):
                for k, ref in enumerate(allowed.evidence):
                    yield f"/constraints/{i}/except/{j}/evidence/{k}", ref
        for pointer, note in self.notes():
            for k, ref in enumerate(note.evidence):
                yield f"{pointer}/evidence/{k}", ref
