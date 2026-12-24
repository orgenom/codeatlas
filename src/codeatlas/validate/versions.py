"""Format versions: which ones this package reads, and what each one added.

Every feature that a format version introduced is registered here with a
finder, a function that yields JSON pointers to where an atlas uses it. From
those the validator works out the oldest format an atlas fits, says so (I101),
and warns when the atlas declares an older format than it needs (W102), since
a reader of that older format would reject it. Deprecated fields are
registered the same way and reported as W103.

The numbers follow one rule (:mod:`codeatlas.model.formats`): a patch only adds what a
reader can do without, and a minor changes what it has to know. ``codeatlas schema export``
holds the models to it (:mod:`codeatlas.schema_fields`).

A pack or plugin that adds to the format registers its own finders with
:func:`feature` and :func:`deprecation`.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass

from .. import ATLAS_VERSION
from ..model import Atlas
from ..model.formats import describe_left_out, version_key
from .report import Diagnostic, info, warning

#: Every format release, oldest first, with what it is. A file of any patch level
#: of one of these minors is readable: each minor so far only added to the last.
RELEASES: dict[str, str] = {
    "0.1.0": "Structure, relationships, groups, flows, notes, visuals and layout hints.",
    "0.2.0": "Stories, constraints, lifecycles, flow forks and rejoins, step carries, state, "
    "why, kinds actor, table, verifies and notifies, tags minor-entry and "
    "standalone, "
    "teams and owners, links, run commands, runtime hints, constraint exceptions, "
    "evidence and notes, metric definitions' better, kind, source and formula, and team "
    "knowledge: homes, terms, lenses, guides with stop and edit beats, decisions, entity "
    "stage, kind asset_set, relationship kind loads and group kind stack.",
    "0.2.1": "What a flow step asks and gives.",
}

Finder = Callable[[Atlas], Iterable[str]]


@dataclass(frozen=True)
class Feature:
    name: str
    since: str
    find: Finder


@dataclass(frozen=True)
class Deprecation:
    name: str
    since: str
    find: Finder
    message: str
    hint: str


FEATURES: list[Feature] = []
DEPRECATIONS: list[Deprecation] = []


def _key(version: str) -> tuple[int, int, int]:
    key = version_key(version)
    if key is None:
        raise ValueError(f"not a format version: {version}")
    return key


def readable(version: str) -> bool:
    """True if a file declaring ``version`` can be read by this package."""
    try:
        major, minor, _ = _key(version)
    except ValueError:
        return False
    newest = _key(ATLAS_VERSION)
    return any(_key(r)[:2] == (major, minor) for r in RELEASES) and (major, minor) <= newest[:2]


def feature(name: str, since: str) -> Callable[[Finder], Finder]:
    """Register a finder for a feature that format ``since`` introduced."""

    def register(fn: Finder) -> Finder:
        FEATURES.append(Feature(name, since, fn))
        return fn

    return register


def deprecation(name: str, since: str, message: str, hint: str) -> Callable[[Finder], Finder]:
    """Register a finder for a field that is still accepted but no longer used."""

    def register(fn: Finder) -> Finder:
        DEPRECATIONS.append(Deprecation(name, since, fn, message, hint))
        return fn

    return register


def uses(atlas: Atlas) -> list[tuple[Feature, str]]:
    """Each feature newer than the first release that the atlas uses, with its first use."""
    first = _key(next(iter(RELEASES)))
    found: list[tuple[Feature, str]] = []
    for item in FEATURES:
        if _key(item.since) <= first:
            continue
        pointer = next(iter(item.find(atlas)), None)
        if pointer is not None:
            found.append((item, pointer))
    return found


def needed(atlas: Atlas) -> str:
    """The oldest format version that has everything the atlas uses."""
    versions = [item.since for item, _ in uses(atlas)]
    return max(versions, key=_key) if versions else next(iter(RELEASES))


def left_out(what: Counter[str], pointer: str, theirs: str, ours: str) -> Diagnostic:
    """W104: a file from a later patch holds fields this release does not know."""
    return warning(
        "W104",
        pointer,
        f"The file is format {theirs} and this release reads up to {ours}. Everything else is "
        f"shown; what is newer was left out: {describe_left_out(what)}.",
        "Update CodeAtlas to see it.",
    )


def _list(names: list[str]) -> str:
    return "; ".join(names)


def diagnose(atlas: Atlas) -> list[Diagnostic]:
    """I101, W102 or W104 for the version, then W103 for each deprecated field in use."""
    found: list[Diagnostic] = []
    if atlas.left_out:
        found.append(left_out(atlas.left_out, "/atlas_version", atlas.atlas_version, ATLAS_VERSION))
    used = uses(atlas)
    if used:
        need = needed(atlas)
        declared = atlas.atlas_version
        newer = [(item, ptr) for item, ptr in used if _key(item.since) > _key(declared)]
        if newer:
            where = _list([f"{item.name} ({ptr})" for item, ptr in newer])
            found.append(
                warning(
                    "W102",
                    "/atlas_version",
                    f"The atlas says format {declared} but uses features from {need}: {where}. "
                    f"A {declared} reader rejects it.",
                    f"Set atlas_version to {need}.",
                )
            )
        else:
            names = _list(sorted({item.name for item, _ in used}))
            found.append(
                info(
                    "I101",
                    "/atlas_version",
                    f"Nothing to do: atlas_version {declared} covers every feature used. "
                    f"Format {need} is the oldest that has them all ({names}).",
                    f"Keep atlas_version at {need} or later. A reader of an older format "
                    f"rejects this file.",
                )
            )
    for item in DEPRECATIONS:
        for pointer in item.find(atlas):
            found.append(warning("W103", pointer, item.message, item.hint))
    return found


# -- 0.2.0 --------------------------------------------------------------------------------


@feature("stories", "0.2.0")
def _stories(atlas: Atlas) -> Iterator[str]:
    if atlas.stories:
        yield "/stories"


@feature("constraints", "0.2.0")
def _constraints(atlas: Atlas) -> Iterator[str]:
    if atlas.constraints:
        yield "/constraints"


@feature("lifecycles", "0.2.0")
def _lifecycles(atlas: Atlas) -> Iterator[str]:
    for i, entity in enumerate(atlas.entities):
        if entity.lifecycle is not None:
            yield f"/entities/{i}/lifecycle"


@feature("flow forks and rejoins", "0.2.0")
def _forks(atlas: Atlas) -> Iterator[str]:
    for i, flow in enumerate(atlas.flows):
        if flow.forks is not None:
            yield f"/flows/{i}/forks"
        if flow.rejoins is not None:
            yield f"/flows/{i}/rejoins"


@feature("step carries, state and why", "0.2.0")
def _step_fields(atlas: Atlas) -> Iterator[str]:
    for i, flow in enumerate(atlas.flows):
        for j, step in enumerate(flow.steps):
            if step.carries is not None:
                yield f"/flows/{i}/steps/{j}/carries"
            if step.state is not None:
                yield f"/flows/{i}/steps/{j}/state"
            if step.why is not None:
                yield f"/flows/{i}/steps/{j}/why"


def _kinds(*names: str) -> Finder:
    def find(atlas: Atlas) -> Iterator[str]:
        for i, entity in enumerate(atlas.entities):
            if entity.kind in names:
                yield f"/entities/{i}/kind"
        for i, rel in enumerate(atlas.relationships):
            if rel.kind in names:
                yield f"/relationships/{i}/kind"

    return find


feature("kinds actor and table", "0.2.0")(_kinds("actor", "table"))


@feature("group kind stack", "0.2.0")
def _stacks(atlas: Atlas) -> Iterator[str]:
    for i, group in enumerate(atlas.groups):
        if group.kind == "stack":
            yield f"/groups/{i}/kind"


feature("relationship kinds verifies and notifies", "0.2.0")(_kinds("verifies", "notifies"))


@feature("tags minor-entry and standalone", "0.2.0")
def _tags(atlas: Atlas) -> Iterator[str]:
    for i, entity in enumerate(atlas.entities):
        if {"minor-entry", "standalone"} & set(entity.tags):
            yield f"/entities/{i}/tags"


@feature("teams and owner rules", "0.2.0")
def _teams(atlas: Atlas) -> Iterator[str]:
    if atlas.teams:
        yield "/teams"
    if atlas.owner_rules:
        yield "/owner_rules"


@feature("entity owners", "0.2.0")
def _owners(atlas: Atlas) -> Iterator[str]:
    for i, entity in enumerate(atlas.entities):
        if entity.owners:
            yield f"/entities/{i}/owners"


@feature("links", "0.2.0")
def _links(atlas: Atlas) -> Iterator[str]:
    for section in ("sources", "entities", "groups"):
        for i, item in enumerate(getattr(atlas, section)):
            if item.links:
                yield f"/{section}/{i}/links"


@feature("source commands and needs", "0.2.0")
def _commands(atlas: Atlas) -> Iterator[str]:
    for i, source in enumerate(atlas.sources):
        if source.commands:
            yield f"/sources/{i}/commands"
        if source.needs:
            yield f"/sources/{i}/needs"


@feature("entity runtime hints", "0.2.0")
def _runtime(atlas: Atlas) -> Iterator[str]:
    for i, entity in enumerate(atlas.entities):
        if entity.runtime is not None:
            yield f"/entities/{i}/runtime"


@feature("constraint exceptions, evidence and notes", "0.2.0")
def _constraint_extras(atlas: Atlas) -> Iterator[str]:
    for i, rule in enumerate(atlas.constraints):
        for name, value in (("except", rule.except_), ("evidence", rule.evidence),
                            ("notes", rule.notes)):  # fmt: skip
            if value:
                yield f"/constraints/{i}/{name}"


@feature("metric definition better, kind, source and formula", "0.2.0")
def _metric_def_fields(atlas: Atlas) -> Iterator[str]:
    for name, definition in atlas.metric_defs.items():
        for field in ("better", "kind", "source", "formula"):
            if getattr(definition, field) is not None:
                yield f"/metric_defs/{name.replace('~', '~0').replace('/', '~1')}/{field}"


@feature("team knowledge: homes, terms, lenses, guides and decisions", "0.2.0")
def _knowledge(atlas: Atlas) -> Iterator[str]:
    for section in ("homes", "terms", "lenses", "guides", "decisions"):
        if getattr(atlas, section):
            yield f"/{section}"


@feature("entity stage", "0.2.0")
def _stage(atlas: Atlas) -> Iterator[str]:
    for i, entity in enumerate(atlas.entities):
        if entity.stage is not None:
            yield f"/entities/{i}/stage"


@feature("story stop and edit beats", "0.2.0")
def _guide_beats(atlas: Atlas) -> Iterator[str]:
    for i, story in enumerate(atlas.stories):
        for j, beat in enumerate(story.beats):
            if beat.kind in ("stop", "edit"):
                yield f"/stories/{i}/beats/{j}"


feature("kind asset_set and relationship kind loads", "0.2.0")(_kinds("asset_set", "loads"))


# -- 0.2.1 --------------------------------------------------------------------------------


@feature("step asks and gives", "0.2.1")
def _asks_and_gives(atlas: Atlas) -> Iterator[str]:
    for i, flow in enumerate(atlas.flows):
        for j, step in enumerate(flow.steps):
            for name in ("asks", "gives"):
                if getattr(step, name) is not None:
                    yield f"/flows/{i}/steps/{j}/{name}"


@deprecation(
    "layout.explode.by",
    "0.2.0",
    "`layout.explode.by` is deprecated and has no effect: "
    "the viewer's explode opens one more level per notch.",
    "Remove `layout.explode`.",
)
def _explode_by(atlas: Atlas) -> Iterator[str]:
    if atlas.layout is not None and atlas.layout.explode is not None:
        yield "/layout/explode"
