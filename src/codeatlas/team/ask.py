"""Answering plain questions from the atlas alone, with no model.

These question shapes cover what people ask a shared map most::

    where do I start             -> a flow to play, the ways in, what everything leans on
    what is untested             -> code no test on the map checks
    where is sensitive data      -> parts tagged with what they handle
    where does <thing> go        -> a home, or the part most like it
    where is <thing>             -> an entity, by name, id, path or glossary term
    who owns <thing>             -> teams and how to reach them
    what uses <thing>            -> what links to it or to anything in it
    what does <thing> use        -> what it links to
    how does <thing> work        -> the flow that shows it, step by step
    what breaks if <thing> ...   -> what a change or an outage reaches
    how do I add <thing>         -> a recipe, or the home's recipe
    how do I run <it|thing>      -> the run-it commands
    what does <word> mean        -> the glossary

The patterns are in ``questions.json`` (:mod:`codeatlas.team.grammar`), finding the part a
phrase names is :mod:`codeatlas.team.find`, and following links and flows is
:mod:`codeatlas.team.graph`. Every answer ends in a place, a person and a next step (rule 3),
says when it is a guess, and comes out as text or JSON, so the command line, coding agents
(``codeatlas mcp``) and the viewer show the same thing (rule 9). The viewer's own copy is
``viewer/src/team/ask.ts``; ``npm run gen:check`` asks both the same questions.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from functools import cached_property
from typing import Any

from . import homes as home_rules
from .find import Match, holds, looks_like_path, match, roots, words
from .grammar import grammar, loses, parse
from .graph import Graph, Tie, Visit
from .resolve import who


@dataclass
class Line:
    """One line of a section, with what it points at so a reader or an agent can go there."""

    text: str
    entity: str | None = None
    flow: str | None = None
    #: The step of the flow, from 1.
    step: int | None = None

    def to_dict(self) -> dict[str, Any]:
        return {k: v for k, v in self.__dict__.items() if v is not None}


@dataclass
class Section:
    """A titled list in an answer: "Hit first", "Steps". ``total`` counts the lines left out too."""

    title: str
    lines: list[Line]
    total: int
    #: Short names that read best on one line.
    inline: bool = False

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"title": self.title, "lines": [x.to_dict() for x in self.lines]}
        if self.total > len(self.lines):
            out["total"] = self.total
        if self.inline:
            out["inline"] = True
        return out


@dataclass
class Answer:
    asked: str
    shape: str
    found: bool
    #: What it is about: an entity id, a home id, a term.
    subject: str | None = None
    #: Where: an entity id, and a path on disk.
    entity: str | None = None
    path: str | None = None
    #: How to name it, for a home.
    name_it: str | None = None
    #: The next step: a recipe, a command, a list of users.
    then: list[str] = field(default_factory=list)
    #: Who to ask: team names with their contact.
    ask: list[str] = field(default_factory=list)
    #: How well the code follows it, for a home.
    health: str | None = None
    #: Agreed by a person, read from a file, or proposed.
    checked: str | None = None
    more: list[str] = field(default_factory=list)
    #: Longer answers, in titled lists.
    sections: list[Section] = field(default_factory=list)
    #: The flow that shows it best, to play or to read in full.
    flow: str | None = None

    def add(
        self, title: str, lines: list[Line], limit: int | None, *, inline: bool = False
    ) -> None:
        if lines:
            self.sections.append(Section(title, lines[:limit], len(lines), inline))

    def to_dict(self) -> dict[str, Any]:
        out = {k: v for k, v in self.__dict__.items() if v not in (None, [], "")}
        if self.sections:
            out["sections"] = [s.to_dict() for s in self.sections]
        return out

    def text(self, place: Callable[[str], str] | None = None) -> str:
        """As plain text. ``place`` says where a part is, to put after each line that names one."""
        if not self.found:
            lines = [self.asked, *(f"  {m}" for m in self.more)]
            if self.more or not self.sections:
                lines.insert(1, "  No answer in this atlas.")
            return "\n".join(lines + self._lists(place))
        lines = [self.asked]
        if self.path:
            lines.append(f"  Place  {self.path}" + (f"  (in {self.entity})" if self.entity else ""))
        elif self.entity:
            lines.append(f"  Place  {self.entity}")
        if self.name_it:
            lines.append(f"  Name   {self.name_it}")
        lines += [f"  Then   {t}" for t in self.then]
        lines += self._lists(place)
        lines += [f"  Ask    {a}" for a in self.ask]
        if self.health:
            lines.append(f"  Health {self.health}")
        if self.checked:
            lines.append(f"  Checked {self.checked}")
        lines += [f"  Also   {m}" for m in self.more]
        return "\n".join(lines)

    def _lists(self, place: Callable[[str], str] | None) -> list[str]:
        lines = []
        for section in self.sections:
            rest = section.total - len(section.lines)
            texts = [x.text for x in section.lines]
            if place and not section.inline:
                # The part asked about is already placed at the top.
                texts = [
                    f"{x.text} [{place(x.entity)}]"
                    if x.entity and x.entity != self.entity
                    else x.text
                    for x in section.lines
                ]
            texts += [f"... and {rest} more"] if rest else []
            lines.append(f"  {section.title}")
            lines += [f"    {', '.join(texts)}"] if section.inline else [f"    {t}" for t in texts]
        return lines


STATUS_WORDS = {
    "agreed": "agreed by a person",
    "read": "read from the team's files",
    "proposed": "proposed, not agreed yet",
}


def team_lines(doc: dict[str, Any], owners: list[dict[str, Any]]) -> list[str]:
    teams = {t["id"]: t for t in doc.get("teams", [])}
    out = []
    for o in owners:
        team = teams.get(o.get("team", ""), {})
        name = team.get("name", o.get("team", "?"))
        share = f" ({o['share']:.0%})" if o.get("share", 1) < 1 else ""
        contact = team.get("contact")
        out.append(f"{name}{share}" + (f", {contact}" if contact and contact != name else ""))
    return out


#: How many lines a section shows. `limit=None` shows every one.
LIMIT = 12
#: How many parts to read first a newcomer is given.
READ_FIRST = 5
#: What a guess says about itself.
GUESS = "worked out from the map's links and flows, not tested"


@dataclass
class Asked:
    """A question on its way to an answer."""

    doc: dict[str, Any]
    text: str
    subject: str
    limit: int | None = LIMIT

    @cached_property
    def graph(self) -> Graph:
        return Graph(self.doc)

    def match(self, least: float = 0.5) -> Match:
        return match(self.doc, self.subject, least)

    def owners(self, entity: str | None) -> list[str]:
        e = self.graph.entities.get(entity or "", {})
        return team_lines(self.doc, e.get("owners", []))

    def path(self, entity: str) -> str | None:
        return self.graph.path(entity)

    def unknown(self, shape: str, found: Match) -> Answer:
        """No answer, with the parts the words could mean when there are several."""
        out = Answer(self.text, shape, False, self.subject)
        fits = [Line(f"{self.graph.label(i)} ({i})", entity=i) for i in found.others]
        out.add("Several parts fit. Ask about one of them", fits, None)
        return out

    def also(self, found: Match) -> list[str]:
        """Says when the part was picked by some of its words, or shares its name."""
        out = []
        if found.id and not found.exact:
            out.append(f"'{self.subject}' was taken to mean {self.graph.label(found.id)}")
        # A part inside the one picked, or around it, is already in the answer.
        near = {*self.graph.inside(found.id or ""), *self.graph.ancestors(found.id or "")}
        others = [i for i in found.others if i not in near]
        if others:
            names = ", ".join(f"{self.graph.label(i)} ({i})" for i in others)
            out.append(f"it could also mean {names}")
        return out


def answer(doc: dict[str, Any], question: str, limit: int | None = LIMIT) -> Answer:
    """Answer a question. ``limit`` caps each list; None gives them whole."""
    shape, subject = parse(question)
    return ANSWERS[shape](Asked(doc, question, subject, limit))


# -- lines ---------------------------------------------------------------------------------


def _tie_line(graph: Graph, tie: Tie, subject: str) -> Line:
    """ "service gateways in frontend (calls main.go; gRPC)"."""
    how = ", ".join(tie.kinds).replace("_", " ")
    if tie.inner:
        inner = [graph.name(i) for i in tie.inner]
        how += f" {', '.join(inner[:3])}" + (f" and {len(inner) - 3} more" if inner[3:] else "")
    if tie.labels:
        how += f"; {', '.join(tie.labels[:3])}"
    return Line(f"{graph.label(tie.id, subject)} ({how})", entity=tie.id)


def _visit_line(visit: Visit) -> Line:
    """ "An order is placed, step 9 of 16: Payment validates the card."."""
    flow, first, last = visit.flow, visit.steps[0], visit.steps[-1]
    where = f"step {first}" if first == last else f"steps {first} to {last}"
    step = flow["steps"][first - 1]
    text = f"{flow['name']}, {where} of {len(flow['steps'])}: {step['caption']}"
    return Line(text, entity=step["at"], flow=flow["id"], step=first)


def part_line(graph: Graph, ident: str, seen_from: str | None = None) -> Line:
    summary = graph.entities[ident].get("summary")
    label = graph.label(ident, seen_from)
    return Line(f"{label}: {summary}" if summary else label, entity=ident)


def _clause(text: str) -> str:
    """A sentence made to sit inside another: no capital, no full stop. "API key" keeps its own."""
    text = text.strip().rstrip(".")
    return text[:1].lower() + text[1:] if text[1:2].islower() or text[1:2] == " " else text


def _notes(graph: Graph, ident: str, aspect: str) -> list[Line]:
    notes = graph.entities[ident].get("notes", [])
    return [Line(n["text"], entity=ident) for n in notes if n.get("aspect") == aspect]


# -- where things go -----------------------------------------------------------------------


def _go(q: Asked) -> Answer:
    found = home_rules.where(q.doc.get("homes", []), q.subject)
    holder = holds(q.doc, q.subject)
    like = Match(holder, 1, True) if holder else q.match(1 / 3)
    if found:
        best, home = found[0]
        # A home a person agreed on always answers. One that only half fits gives way to a part
        # that fits better.
        if home.get("status") == "agreed" or best >= 0.7 or like.id is None or like.score <= best:
            return _home(q, found)
    if like.id is None:
        out = q.unknown("go", like)
        out.more.insert(
            0, "No home matches. Homes are written under [[home]] in .codeatlas/team.toml."
        )
        return out
    return _beside(q, like, [h for _, h in found[:2]])


def _home(q: Asked, found: list[tuple[float, dict[str, Any]]]) -> Answer:
    home = found[0][1]
    entity = home.get("entity")
    owner = [{"team": home["owner"]}] if home.get("owner") else []
    ask = team_lines(q.doc, owner) if owner else q.owners(entity)
    then = []
    if home.get("recipe"):
        guide = next((g for g in q.doc.get("guides", []) if g["id"] == home["recipe"]), None)
        if guide:
            then.append(f"Recipe '{guide['name']}': {len(guide.get('beats', []))} steps")
    if home.get("template"):
        then.append(f"Copy {home['template']}")
    elif home.get("example"):
        then.append(f"Like {home['example']}")
    limits = home.get("limits") or {}
    name = home.get("name")
    if name and limits.get("max_kb"):
        name += f", at most {limits['max_kb']:g} KB"
    health = home.get("health")
    follow = None
    if health and health["files"]:
        s = "" if health["files"] == 1 else "s"
        follow = f"{health['follow']} of {health['files']} file{s} follow it"
    return Answer(
        q.text, "go", True, home["id"], entity, home["where"], name, then, ask, follow,
        STATUS_WORDS.get(home.get("status", "proposed")),
        [f"or {h['for']}: {h['where']}" for _, h in found[1:3]],
    )  # fmt: skip


def _beside(q: Asked, like: Match, homes: list[dict[str, Any]]) -> Answer:
    """No home says where it goes, so point at the part most like it and how that is wired."""
    graph, near = q.graph, like.id or ""
    out = Answer(q.text, "go", True, near, near, q.path(near), ask=q.owners(near))
    children = graph.children.get(near, [])
    if graph.grouping(near):
        out.then = [f"Beside the parts already in {graph.name(near)}"]
        out.add("Already there", [part_line(graph, c, near) for c in children], q.limit)
    else:
        busiest = max(
            children, key=lambda c: (len(graph.users(c)) + len(graph.needs(c)), c), default=near
        )
        out.then = [f"Start from {graph.name(busiest)}" + (
            f" ({path})" if (path := q.path(busiest)) else "")]  # fmt: skip
        tie = lambda t: _tie_line(graph, t, near)  # noqa: E731
        out.add("Reached from", [tie(t) for t in graph.users(near)], q.limit)
        out.add("It uses", [tie(t) for t in graph.needs(near)], q.limit)
        out.add("Flows to extend", [_visit_line(v) for v in graph.visits(near)], q.limit)
        out.add("Tests to extend", [tie(t) for t in graph.tests(near)], q.limit)
    out.checked = "a guess: the part most like it. No home is written for this"
    out.more = q.also(like) + [f"or {h['for']}: {h['where']}" for h in homes]
    return out


# -- places and people ---------------------------------------------------------------------


def _where(q: Asked) -> Answer:
    found = q.match()
    if found.id is None:
        return q.unknown("where", found)
    e = q.graph.entities[found.id]
    path = next((r.get("path") for r in e.get("source", [])), None)
    then = [e["summary"]] if e.get("summary") else []
    return Answer(q.text, "where", True, found.id, found.id, path, then=then,
                  ask=q.owners(found.id), more=q.also(found))  # fmt: skip


def _who(q: Asked) -> Answer:
    found = q.match()
    if found.id is None and not looks_like_path(q.subject):
        out = q.unknown("who", found)
        out.more.insert(0, "No owner is known.")
        return out
    # A file may have a rule of its own, so ask about the file, not the part it is in.
    result = who(q.doc, q.subject if found.path else found.id or q.subject)
    if not result.teams:
        return Answer(
            q.text, "who", False, q.subject, entity=result.entity, more=["No owner is known."]
        )
    rule = result.rule or {}
    where = f"{rule['file']}:{rule['line']}" if rule.get("line") else rule.get("file")
    checked = f"decided by {where}" if where else None
    return Answer(q.text, "who", True, found.id or q.subject, result.entity, checked=checked,
                  ask=team_lines(q.doc, result.teams), more=q.also(found))  # fmt: skip


# -- links ---------------------------------------------------------------------------------


def _uses(q: Asked) -> Answer:
    found = q.match()
    if found.id is None:
        return q.unknown("uses", found)
    graph, entity = q.graph, found.id
    out = Answer(q.text, "uses", True, entity, entity, ask=q.owners(entity), more=q.also(found))
    for title, ties in (
        ("Used by", graph.users(entity)),
        ("Tested by", graph.tests(entity)),
        ("Made or told by", graph.makers(entity)),
    ):
        out.add(title, [_tie_line(graph, t, entity) for t in ties], q.limit)
    if not graph.users(entity):
        out.then = ["Nothing in the atlas uses it."]
        for holder in graph.ancestors(entity):
            ties = [] if graph.grouping(holder) else graph.users(holder)
            if ties:
                out.then.append(f"It is part of {graph.name(holder)}, which is used:")
                out.add(
                    f"Used by, for {graph.name(holder)}",
                    [_tie_line(graph, t, holder) for t in ties],
                    q.limit,
                )
                break
    return out


def _needs(q: Asked) -> Answer:
    found = q.match()
    if found.id is None:
        return q.unknown("needs", found)
    graph, entity = q.graph, found.id
    out = Answer(q.text, "needs", True, entity, entity, ask=q.owners(entity), more=q.also(found))
    out.add("Uses", [_tie_line(graph, t, entity) for t in graph.needs(entity)], q.limit)
    if not out.sections:
        out.then = ["It links to nothing outside itself in the atlas."]
    return out


def _breaks(q: Asked) -> Answer:
    found = q.match()
    if found.id is None:
        return q.unknown("breaks", found)
    said = loses(q.text, q.subject)
    entity = q.graph.entities[found.id]
    lost = said if said is not None else entity["kind"] in grammar()["runs"]
    out = impact(q.graph, found.id, lost=lost, limit=q.limit)
    out.asked, out.path, out.ask = q.text, q.path(found.id), q.owners(found.id)
    out.more = q.also(found) + out.more
    if said is None:
        out.more.append(
            f"read as {'it stops running' if lost else 'its code changes'}; "
            f"ask 'what breaks if {'I change ' + q.subject if lost else q.subject + ' goes down'}' "
            "for the other"
        )
    return out


#: The notes a part is described with, and what each is called.
NOTES = (
    ("How", "how"),
    ("Why", "why"),
    ("When", "when"),
    ("Rules to keep", "rule"),
    ("Known risks", "risk"),
)
#: Sections about the parts asked about themselves, so their own lines stay.
KEPT = ("Rules to keep", "Known risks")


def impact(graph: Graph, ident: str, *, lost: bool, limit: int | None = LIMIT) -> Answer:
    """What a part's change reaches, or its loss at run time (``lost``)."""
    out = Answer("", "breaks", True, ident, ident, checked=GUESS)
    ties = graph.leaning(ident, lost=lost)
    visits = graph.visits(ident, running=lost)
    out.add("Hit first" if lost else "Look at first",
            [_tie_line(graph, t, ident) for t in ties], limit)  # fmt: skip
    out.add("Flows that stop" if lost else "Flows to try", [_visit_line(v) for v in visits], limit)
    if lost:
        quiet = [
            Line(f"{graph.label(reader)}, nothing new in {graph.name(store)}", entity=reader)
            for reader, store in graph.starved(ident)
        ]
        out.add("Goes quiet", quiet, limit)
    else:
        tests = graph.tests(ident)
        out.add("Tests to run", [_tie_line(graph, t, ident) for t in tests], limit)
        out.add("Rules to keep", _notes(graph, ident, "rule"), limit)
    if not (ties or visits or out.sections):
        out.then = ["Nothing in the atlas leans on it."]
    stories = graph.stories(v.flow["id"] for v in visits)
    out.add("Who notices", [Line(f"{s['actor']}: {s['name']}") for s in stories], limit)
    further = graph.further(ident, [t.id for t in ties], lost=lost)
    out.add("Further out", [Line(graph.label(i), entity=i) for i in further], limit,
            inline=True)  # fmt: skip
    out.add("Known risks", _notes(graph, ident, "risk"), limit)
    if lost and ties:
        out.more = ["the map does not know which callers retry or carry on without it"]
    return out


def describe(graph: Graph, ident: str, limit: int | None = LIMIT) -> Answer:
    """Everything the atlas says about one part, for a reader about to work on it."""
    e = graph.entities[ident]
    out = Answer(graph.label(ident), "part", True, ident, ident, graph.path(ident))
    out.then = [e["summary"]] if e.get("summary") else []
    out.ask = team_lines(graph.doc, e.get("owners", []))
    about = [e["kind"], *e.get("tech", [])]
    out.more = [", ".join(about)]
    if holders := graph.ancestors(ident):
        out.more.append(f"part of {' < '.join(graph.name(i) for i in holders)}")
    for title, aspect in NOTES:
        out.add(title, _notes(graph, ident, aspect), limit)
    inside = graph.children.get(ident, [])
    out.add("Inside", [part_line(graph, c, ident) for c in inside], limit)
    for title, ties in (
        ("Used by", graph.users(ident)),
        ("Uses", graph.needs(ident)),
        ("Tested by", graph.tests(ident)),
        ("Made or told by", graph.makers(ident)),
    ):
        out.add(title, [_tie_line(graph, t, ident) for t in ties], limit)
    out.add("In flows", [_visit_line(v) for v in graph.visits(ident)], limit)
    return out


def impact_of(graph: Graph, idents: list[str], *, lost: bool, limit: int | None = LIMIT) -> Answer:
    """What changing, or losing, several parts reaches, without the parts themselves."""
    if len(idents) == 1:
        return impact(graph, idents[0], lost=lost, limit=limit)
    own = {i for ident in idents for i in graph.inside(ident)}
    out = Answer("", "breaks", True, checked=GUESS)
    titles: dict[str, tuple[dict[str, Line], bool]] = {}
    for ident in idents:
        one = impact(graph, ident, lost=lost, limit=None)
        out.more += [m for m in one.more if m not in out.more]
        for section in one.sections:
            lines, _ = titles.setdefault(section.title, ({}, section.inline))
            # Flow lines are about a step, so a step in one of the parts still counts.
            fresh = (
                x for x in section.lines if x.flow or x.entity not in own or section.title in KEPT
            )
            for line in fresh:
                # One line per flow, however many of the parts it passes.
                lines.setdefault(line.flow or line.text, line)
    first = {
        x.entity for t in ("Hit first", "Look at first") for x in titles.get(t, ({}, 0))[0].values()
    }
    for title, (lines, inline) in titles.items():
        rest = [x for x in lines.values() if title != "Further out" or x.entity not in first]
        out.add(title, rest, limit, inline=inline)
    if not out.sections:
        out.then = ["Nothing else in the atlas leans on them."]
    return out


# -- behaviour -----------------------------------------------------------------------------


def find_flow(doc: dict[str, Any], subject: str) -> tuple[dict[str, Any] | None, float]:
    """The flow a phrase tells ("placing an order"), and how much of the phrase it fits."""
    want = roots(subject)
    best: tuple[float, int, dict[str, Any]] | None = None
    for flow in doc.get("flows", []) if want else []:
        name = roots(flow["name"])
        rest = roots(f"{flow.get('summary') or ''} {flow['trigger']}") - name
        score = (len(want & name) + 0.5 * len(want & rest)) / len(want)
        if score >= 0.5 and (best is None or (score, -len(name)) > best[:2]):
            best = (score, -len(name), flow)
    return (best[2], best[0]) if best else (None, 0.0)


def _how(q: Asked) -> Answer:
    found = q.match()
    flow, fits = find_flow(q.doc, q.subject)
    if flow and not found.exact and fits >= found.score:
        return _tell(q, flow)
    if found.id is None:
        return q.unknown("how", found)
    graph, entity = q.graph, found.id
    e = graph.entities[entity]
    out = Answer(q.text, "how", True, entity, entity, q.path(entity), ask=q.owners(entity),
                 then=[e["summary"]] if e.get("summary") else [], more=q.also(found))  # fmt: skip
    out.add("How", _notes(graph, entity, "how"), q.limit)
    want = roots(q.subject)
    visits = sorted(
        graph.visits(entity),
        key=lambda v: (-len(v.steps), not want & roots(f"{v.flow['name']} {v.flow['trigger']}")),
    )
    if visits:
        main = visits[0]
        out.flow = main.flow["id"]
        # From the step that hands over to it, to the step it hands on to.
        first, last = max(1, main.steps[0] - 1), min(len(main.flow["steps"]), main.steps[-1] + 1)
        out.add(f"In '{main.flow['name']}'", _steps(graph, main.flow, first, last), None)
        out.add("Also in", [_visit_line(v) for v in visits[1:]], q.limit)
    else:
        inside = [part_line(graph, c, entity) for c in graph.children.get(entity, [])]
        out.add("Inside", inside, q.limit)
        out.add("Used by", [_tie_line(graph, t, entity) for t in graph.users(entity)],
                q.limit)  # fmt: skip
        out.add("Uses", [_tie_line(graph, t, entity) for t in graph.needs(entity)], q.limit)
    out.add("Why", _notes(graph, entity, "why"), q.limit)
    return out


def tell(doc: dict[str, Any], flow: dict[str, Any]) -> Answer:
    """A whole flow, step by step, and where it can turn off."""
    return _tell(Asked(doc, flow["name"], flow["name"]), flow)


def _tell(q: Asked, flow: dict[str, Any]) -> Answer:
    """A whole flow, for a question about something that happens rather than about a part."""
    graph = q.graph
    start = flow["steps"][0]["at"]
    out = Answer(q.text, "how", True, flow["id"], start, ask=q.owners(start), flow=flow["id"])
    out.then = [t for t in (flow.get("summary"), f"Starts when: {flow['trigger']}") if t]
    out.add(f"In '{flow['name']}'", _steps(graph, flow, 1, len(flow["steps"])), None)
    for other in q.doc.get("flows", []):
        fork = other.get("forks")
        if fork and fork["flow"] == flow["id"]:
            when = _clause(fork["when"])
            out.more.append(f"after step {fork['after']}, when {when}: {other['name']}")
    return out


def _steps(graph: Graph, flow: dict[str, Any], first: int, last: int) -> list[Line]:
    out = []
    for n, step in enumerate(flow["steps"], 1):
        if first <= n <= last:
            when = f" ({_clause(step['condition'])})" if step.get("condition") else ""
            text = f"{n}. {graph.label(step['at'])}: {step['caption']}{when}"
            out.append(Line(text, entity=step["at"], flow=flow["id"], step=n))
    return out


# -- the whole map -------------------------------------------------------------------------


def _start(q: Asked) -> Answer:
    """The flow that shows the most, the ways in, and the parts everything leans on."""
    graph = q.graph
    out = Answer(q.text, "start", True)
    main = max(
        (f for f in graph.flows if not f.get("forks")), key=lambda f: len(f["steps"]), default=None
    )
    if main:
        out.flow = main["id"]
        out.then.append(f"Play '{main['name']}': {main.get('summary') or main['trigger']}")
    tours = [g for g in q.doc.get("guides", []) if g.get("kind") == "tour"]
    out.then += [f"Follow the tour '{g['name']}'" for g in tours[:1]]
    doors = [i for i, e in graph.entities.items() if "entry-point" in e.get("tags", [])]
    out.add("Ways in", [part_line(graph, i) for i in doors], q.limit)
    leaned = graph.leaned()
    first: list[str] = []
    for ident in sorted(graph.code(), key=lambda i: (-leaned.get(i, 0), i)):
        near = {*graph.inside(ident), *graph.ancestors(ident)}
        if leaned.get(ident) and not near & set(first):
            first.append(ident)
        if len(first) == READ_FIRST:
            break
    out.add("Most leaned on", [part_line(graph, i) for i in first], None)
    if any(s.get("commands") for s in q.doc.get("sources", [])):
        out.more.append("'How do I run it?' gives the commands")
    out.found = bool(out.then or out.sections)
    return out


def _untested(q: Asked) -> Answer:
    graph = q.graph
    bare = graph.untested()
    if bare is None:
        none = "This map records no tests: it has no verifies links."
        return Answer(q.text, "untested", False, more=[none])
    out = Answer(q.text, "untested", True, checked="read from the map's test links, not measured")
    if not bare:
        out.then = ["Every part of the code on this map has a test."]
    out.add("No test on the map, the most used first", [part_line(graph, i) for i in bare], q.limit)
    return out


def _sensitive(q: Asked) -> Answer:
    graph = q.graph
    out = Answer(q.text, "sensitive", True, checked="as tagged on the map")
    for tag, title in grammar()["sensitive"].items():
        tagged = [i for i, e in graph.entities.items() if tag in e.get("tags", [])]
        out.add(title, [part_line(graph, i) for i in tagged], q.limit)
    if not out.sections:
        return Answer(q.text, "sensitive", False, more=["No sensitive data is marked on this map."])
    return out


# -- doing things --------------------------------------------------------------------------


def _add(q: Asked) -> Answer:
    want = words(q.subject)
    for guide in q.doc.get("guides", []):
        if guide.get("kind") == "recipe" and want & words(guide["name"]):
            steps = [b.get("caption", "") for b in guide.get("beats", [])]
            return Answer(q.text, "add", True, guide["id"], then=steps, checked=guide.get("status"))
    go = _go(q)
    go.shape = "add"
    return go


def _run(q: Asked) -> Answer:
    sources = q.doc.get("sources", [])
    if low := q.subject.lower():
        sources = [
            s for s in sources if low in (s["id"] + " " + (s.get("name") or "")).lower()
        ] or sources
    then = []
    for s in sources:
        for c in s.get("commands", []):
            where = f" (in {c['cwd']})" if c.get("cwd") else ""
            then.append(f"{s['id']} {c['does']}: {c['cmd']}{where}")
    needs = [n for s in sources for n in s.get("needs", [])]
    return Answer(q.text, "run", bool(then), ", ".join(s["id"] for s in sources), then=then,
                  more=[f"needs {', '.join(needs)}"] if needs else [])  # fmt: skip


def _means(q: Asked) -> Answer:
    low = q.subject.lower()
    for term in q.doc.get("terms", []):
        if low in [term["term"].lower(), *(a.lower() for a in term.get("aliases", []))]:
            maps = term.get("maps", [])
            return Answer(q.text, "means", True, term["term"], maps[0] if maps else None,
                          then=[term["means"]], more=[f"see {m}" for m in maps[1:]],
                          checked=term.get("status"))  # fmt: skip
    found = q.match()
    if found.id:
        e = q.graph.entities[found.id]
        return Answer(q.text, "means", True, found.id, found.id,
                      then=[e.get("summary") or e.get("name", "")], more=q.also(found))  # fmt: skip
    out = q.unknown("means", found)
    out.more.insert(0, "Not in the glossary. Terms go under [[term]] in team.toml.")
    return out


#: What answers each kind of question in ``questions.json``.
ANSWERS: dict[str, Callable[[Asked], Answer]] = {
    "start": _start,
    "untested": _untested,
    "sensitive": _sensitive,
    "go": _go,
    "where": _where,
    "who": _who,
    "uses": _uses,
    "needs": _needs,
    "breaks": _breaks,
    "how": _how,
    "add": _add,
    "run": _run,
    "means": _means,
}
