"""What an agent can call. Each tool is a function of the atlas file that returns text.

A tool's signature and docstring are what the agent reads, so they say when to use it. Text is
short on purpose: every line costs the agent room. Lines that name a part end with its path in
brackets, so the agent can open it.

An installed package adds tools through the ``codeatlas.mcp_tools`` entry point group:

    [project.entry-points."codeatlas.mcp_tools"]
    mine = "mypackage.agent"

    from codeatlas.mcp.tools import TOOLS, AtlasFile

    @TOOLS.register("atlas_risks")
    def risks(atlas: AtlasFile, part: str) -> str:
        '''The risks written on a part. Use before planning work on it.'''
        ...
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Literal

from ..changes import ChangeError
from ..registry import Registry
from ..team import ask
from ..team.ask import Answer, Line
from ..team.find import match
from ..team.grammar import examples
from .atlas import AtlasFile

#: The tools, by the name an agent calls. The first argument is always the atlas file.
TOOLS: Registry[Callable[..., str]] = Registry(
    "MCP tool", group="codeatlas.mcp_tools", tolerant=True
)

#: Kinds an overview lists by themselves when no region shows them.
STORES = ("datastore", "queue")
#: How many regions and flows an overview names.
REGIONS, FLOWS = 24, 40


def _say(atlas: AtlasFile, answer: Answer) -> str:
    text = answer.text(atlas.place)
    behind = atlas.behind()
    return f"{text}\n\n{behind}" if behind else text


def _limit(full: bool) -> int | None:
    return None if full else ask.LIMIT


@TOOLS.register("atlas_overview")
def overview(atlas: AtlasFile) -> str:
    """What this codebase is: its main parts with their paths, its data stores, and the flows it
    knows. Call this first in a codebase you have not worked in."""
    graph = atlas.graph
    out = Answer(atlas.title, "overview", True)
    out.then = [s for s in (atlas.doc.get("meta", {}).get("description"),) if s]
    top = [i for i, e in graph.entities.items() if not e.get("parent")]
    # Open the frames until there is something to choose between.
    while len(top) == 1 and graph.children.get(top[0]):
        top = graph.children[top[0]]
    regions = [i for i in top if graph.grouping(i) and graph.children.get(i)]
    shown = {c for r in regions for c in graph.children[r]} | set(top)
    for ident in regions[:REGIONS]:
        inside = [ask.part_line(graph, c, ident) for c in graph.children[ident]]
        out.add(graph.name(ident), inside, ask.LIMIT)
    if len(regions) > REGIONS:
        names = [Line(graph.name(i), entity=i) for i in regions[REGIONS:]]
        out.add("More regions", names, None, inline=True)
    loose = [ask.part_line(graph, i) for i in top if i not in regions]
    out.add("Parts", loose, ask.LIMIT)
    stores = [i for i, e in graph.entities.items() if e["kind"] in STORES and i not in shown]
    out.add("Data", [ask.part_line(graph, i) for i in stores], ask.LIMIT)
    flows = [Line(f"{f['name']} ({len(f['steps'])} steps)", flow=f["id"]) for f in graph.flows]
    out.add("Flows, for atlas_flow", flows, FLOWS, inline=True)
    return _say(atlas, out)


@TOOLS.register("atlas_ask")
def question(atlas: AtlasFile, question: str, full: bool = False) -> str:
    """Answer a plain question about the codebase from its map. Quicker than searching for: what
    uses X, what does X use, how does X work, what breaks if X goes down, what breaks if I change
    X, where does a new X go, where is X, who owns X, how do I add X, how do I run it, what does
    X mean, where do I start, what is untested, where is sensitive data. X is a part's name, a
    path or a few words. full lists everything rather than the first dozen of each."""
    return _say(atlas, ask.answer(atlas.doc, question, _limit(full)))


@TOOLS.register("atlas_part")
def part(atlas: AtlasFile, part: str, full: bool = False) -> str:
    """Everything the map says about one part: what it is, how and why it works that way, rules to
    keep, known risks, what is inside, what uses it, what it uses, its tests and flows. Call this
    before reading or editing a part's files. part is a name, an id or a path. full lists
    everything rather than the first dozen of each."""
    found = match(atlas.doc, part)
    if found.id is None:
        return _say(atlas, _several(atlas, part, found.others))
    out = ask.describe(atlas.graph, found.id, _limit(full))
    if not found.exact:
        out.more.append(f"'{part}' was taken to mean this")
    if found.others:
        out.more.append(f"it could also mean {', '.join(found.others)}")
    return _say(atlas, out)


@TOOLS.register("atlas_impact")
def impact(
    atlas: AtlasFile,
    parts: list[str],
    when: Literal["changed", "down"] = "changed",
    full: bool = False,
) -> str:
    """What a change reaches: callers to check, flows to try, tests to run and rules to keep. Call
    this with the paths you are about to edit, or have edited. With when="down": what stops and
    who notices when the parts stop running. parts are paths, names or ids. full lists everything
    rather than the first dozen of each."""
    graph = atlas.graph
    found: list[str] = []
    missing: list[str] = []
    guessed: list[str] = []
    for text in parts:
        hit = match(atlas.doc, text)
        if hit.id is None:
            missing.append(text)
            continue
        if not hit.exact:
            guessed.append(f"'{text}' was taken to mean {graph.label(hit.id)}")
        if hit.id not in found:
            found.append(hit.id)
    if not found:
        return _say(atlas, _several(atlas, ", ".join(parts), []))
    # A part inside another one asked about is already counted.
    found = [i for i in found if not set(graph.ancestors(i)) & set(found)]
    out = ask.impact_of(graph, found, lost=when == "down", limit=_limit(full))
    names = ", ".join(graph.label(i) for i in found)
    verb = "goes" if len(found) == 1 else "go"
    changes = "changes" if len(found) == 1 else "change"
    out.asked = f"If {names} {f'{verb} down' if when == 'down' else changes}"
    out.path = out.entity = None
    out.more = guessed + out.more
    if missing:
        out.more.append(f"not on the map: {', '.join(missing)}")
    return _say(atlas, out)


@TOOLS.register("atlas_changes")
def changes(atlas: AtlasFile, what: str = "", full: bool = False) -> str:
    """What a branch touches on the map, and what that reaches: the parts it changed, their callers
    to check, tests to run, flows to try and rules to keep. Call this before you say a change is
    done, or to review one. With no arguments: this branch since it left the default one, with
    what is not committed. what can be another branch, a tag or commit to start from, a..b, "work"
    for only what is not committed, or "map" for what changed since the map was made. full lists
    everything rather than the first dozen of each."""
    made = atlas.changes
    try:
        if not what:
            offers = made.offers()
            what = offers[0].spec if offers else "branch"
        # The tools only read, and a pull request would have to be downloaded.
        return _say(atlas, made.of(what, fetch=False, limit=_limit(full)).answer)
    except ChangeError as exc:
        return str(exc)


@TOOLS.register("atlas_flow")
def flow(atlas: AtlasFile, flow: str) -> str:
    """One flow step by step, with the part and path of each step: what happens when an order is
    placed, how a sign-in works. flow is its name, its id or a few words of it."""
    graph = atlas.graph
    exact = (f for f in graph.flows if flow.lower() in (f["id"].lower(), f["name"].lower()))
    told = next(exact, None) or ask.find_flow(atlas.doc, flow)[0]
    if told is None:
        out = Answer(flow, "how", False)
        out.add("Flows on this map", [Line(f["name"], flow=f["id"]) for f in graph.flows], None)
        return _say(atlas, out)
    return _say(atlas, ask.tell(atlas.doc, told))


def _several(atlas: AtlasFile, text: str, others: list[str]) -> Answer:
    out = Answer(text, "part", False)
    fits = [Line(f"{atlas.graph.label(i)} ({i})", entity=i) for i in others]
    out.add("Several parts fit. Ask about one of them", fits, None)
    if not fits:
        tries = "; ".join(examples()[:4])
        out.more = [f"Nothing on the map by that name. Try atlas_overview, or ask: {tries}"]
    return out
