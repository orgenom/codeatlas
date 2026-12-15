"""Answering plain questions from the atlas alone, with no model.

Seven question shapes cover what people ask a shared map most::

    where does <thing> go      -> a home: the folder, how to name it, who to ask
    where is <thing>           -> an entity, by name, id or glossary term
    who owns <thing>           -> teams and how to reach them
    what uses <thing>          -> what links to it
    how do I add <thing>       -> a recipe, or the home's recipe
    how do I run <it|thing>    -> the run-it commands
    what does <word> mean      -> the glossary

Every answer ends in a place, a person and a next step (rule 3), and the same answer
comes out as text or JSON, so the command line and coding agents get what the viewer
shows (rule 9). The viewer has its own copy of this grammar in ``team/ask.ts``; the two
are tested against the same questions.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from . import homes as home_rules
from .resolve import who

SHAPES: list[tuple[str, re.Pattern[str]]] = [
    (
        "go",
        re.compile(
            r"^(?:where\s+(?:do(?:es)?|should|would|can)\s+(?:i\s+put\s+|we\s+put\s+)?(?:an?\s+|the\s+|my\s+|new\s+)*(?P<x>.+?)\s+go|where\s+(?:do\s+i\s+|to\s+)put\s+(?:an?\s+|the\s+|new\s+)*(?P<y>.+?))\??$",
            re.I,
        ),
    ),
    (
        "where",
        re.compile(
            r"^where\s+(?:is|are|lives?|do\s+i\s+find)\s+(?:the\s+|an?\s+)?(?P<x>.+?)\??$", re.I
        ),
    ),
    (
        "who",
        re.compile(
            r"^(?:who\s+(?:owns|looks\s+after|maintains|reviews|do\s+i\s+ask\s+about)|owner\s+of)\s+(?:the\s+|an?\s+)?(?P<x>.+?)\??$",
            re.I,
        ),
    ),
    (
        "uses",
        re.compile(
            r"^what\s+(?:uses|calls|loads|reads|depends\s+on|needs)\s+(?:the\s+|an?\s+)?(?P<x>.+?)\??$",
            re.I,
        ),
    ),
    (
        "add",
        re.compile(
            r"^how\s+(?:do|can|should)\s+(?:i|we)\s+(?:add|make|create)\s+(?:an?\s+|the\s+|new\s+)*(?P<x>.+?)\??$",
            re.I,
        ),
    ),
    (
        "run",
        re.compile(
            r"^how\s+(?:do|can)\s+(?:i|we)\s+(?:run|start|build|test|set\s+up|setup)\s*(?:it|this|the\s+project)?\s*(?P<x>.*?)\??$",
            re.I,
        ),
    ),
    (
        "means",
        re.compile(
            r"^what\s+(?:does|do|is|are)\s+(?:an?\s+|the\s+)?(?P<x>.+?)(?:\s+mean)?\??$", re.I
        ),
    ),
]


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

    def to_dict(self) -> dict[str, Any]:
        return {k: v for k, v in self.__dict__.items() if v not in (None, [], "")}

    def text(self) -> str:
        if not self.found:
            return f"{self.asked}\n  No answer in this atlas." + "".join(
                f"\n  {m}" for m in self.more
            )
        lines = [self.asked]
        if self.path:
            lines.append(f"  Place  {self.path}" + (f"  (in {self.entity})" if self.entity else ""))
        elif self.entity:
            lines.append(f"  Place  {self.entity}")
        if self.name_it:
            lines.append(f"  Name   {self.name_it}")
        lines += [f"  Then   {t}" for t in self.then]
        lines += [f"  Ask    {a}" for a in self.ask]
        if self.health:
            lines.append(f"  Health {self.health}")
        if self.checked:
            lines.append(f"  Checked {self.checked}")
        lines += [f"  Also   {m}" for m in self.more]
        return "\n".join(lines)


STATUS_WORDS = {
    "agreed": "agreed by a person",
    "read": "read from the team's files",
    "proposed": "proposed, not agreed yet",
}


def parse(question: str) -> tuple[str, str]:
    """The question's shape and its subject. Anything else is a `where is` search."""
    text = question.strip()
    for shape, pattern in SHAPES:
        match = pattern.match(text)
        if match:
            subject = next((v for v in match.groupdict().values() if v), "")
            return shape, subject.strip()
    return "where", text.rstrip("?")


def _words(text: str) -> set[str]:
    return {w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w
            for w in re.split(r"[^a-z0-9]+", text.lower()) if w}  # fmt: skip


def find_entity(doc: dict[str, Any], subject: str) -> str | None:
    """The entity a phrase names: by id, by name, by a glossary term or alias, then by words."""
    entities = doc.get("entities", [])
    by_id = {e["id"]: e for e in entities}
    if subject in by_id:
        return subject
    low = subject.lower().strip()
    parent = {e["id"]: e.get("parent") for e in entities}

    def depth(ident: str) -> int:
        n = 0
        while (ident := parent.get(ident) or "") and n < 50:
            n += 1
        return n

    exact = [
        e["id"]
        for e in entities
        if (name := e.get("name", "").lower()) in (low, f"{low}.py")
        or name.rsplit(".", 1)[0] == low
    ]
    if exact:
        return min(exact, key=lambda i: (depth(i), i))  # the biggest thing with that name
    for term in doc.get("terms", []):
        names = [term["term"], *term.get("aliases", [])]
        if any(n.lower() == low for n in names):
            target = next((m for m in term.get("maps", []) if m in by_id), None)
            if target:
                return target
    want = _words(subject) - {"the", "a", "an"}
    if not want:
        return None
    best: tuple[float, int, str] | None = None
    for e in entities:
        have = _words(" ".join([e.get("name", ""), e["id"].rsplit("/", 1)[-1], *e.get("tags", [])]))
        score = len(want & have) / len(want)
        if score > 0 and (best is None or (score, -len(e["id"])) > best[:2]):
            best = (score, -len(e["id"]), e["id"])
    return best[2] if best and best[0] >= 0.5 else None


def _team_lines(doc: dict[str, Any], owners: list[dict[str, Any]]) -> list[str]:
    teams = {t["id"]: t for t in doc.get("teams", [])}
    out = []
    for o in owners:
        team = teams.get(o.get("team", ""), {})
        name = team.get("name", o.get("team", "?"))
        share = f" ({o['share']:.0%})" if o.get("share", 1) < 1 else ""
        contact = team.get("contact")
        out.append(f"{name}{share}" + (f", {contact}" if contact and contact != name else ""))
    return out


def answer(doc: dict[str, Any], question: str) -> Answer:
    shape, subject = parse(question)
    fn = {
        "go": _go,
        "where": _where,
        "who": _who,
        "uses": _uses,
        "add": _add,
        "run": _run,
        "means": _means,
    }[shape]
    return fn(doc, question, subject)


def _go(doc: dict[str, Any], asked: str, subject: str) -> Answer:
    found = home_rules.where(doc.get("homes", []), subject)
    if not found:
        return Answer(
            asked,
            "go",
            False,
            subject,
            more=["No home matches. Homes are written under [[home]] in .codeatlas/team.toml."],
        )
    home = found[0][1]
    owner = [{"team": home["owner"]}] if home.get("owner") else []
    entity = home.get("entity")
    if not owner and entity:
        owner = next(
            (e.get("owners", []) for e in doc.get("entities", []) if e["id"] == entity), []
        )
    then = []
    if home.get("recipe"):
        guide = next((g for g in doc.get("guides", []) if g["id"] == home["recipe"]), None)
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
    return Answer(
        asked, "go", True, home["id"], entity, home["where"], name, then,
        _team_lines(doc, owner),
        f"{health['follow']} of {health['files']} files follow it" if health else None,
        STATUS_WORDS.get(home.get("status", "proposed")),
        [f"or {h['for']}: {h['where']}" for _, h in found[1:3]],
    )  # fmt: skip


def _where(doc: dict[str, Any], asked: str, subject: str) -> Answer:
    entity = find_entity(doc, subject)
    if entity is None:
        return Answer(asked, "where", False, subject)
    e = next(x for x in doc["entities"] if x["id"] == entity)
    path = next((r.get("path") for r in e.get("source", [])), None)
    then = [e["summary"]] if e.get("summary") else []
    owners = _team_lines(doc, e.get("owners", []))
    return Answer(asked, "where", True, entity, entity, path, then=then, ask=owners)


def _who(doc: dict[str, Any], asked: str, subject: str) -> Answer:
    entity = find_entity(doc, subject)
    result = who(doc, entity or subject)
    if not result.teams:
        return Answer(
            asked, "who", False, subject, entity=result.entity, more=["No owner is known."]
        )
    rule = result.rule or {}
    where = f"{rule['file']}:{rule['line']}" if rule.get("line") else rule.get("file")
    checked = f"decided by {where}" if where else None
    teams = _team_lines(doc, result.teams)
    return Answer(asked, "who", True, entity or subject, result.entity, ask=teams, checked=checked)


def _uses(doc: dict[str, Any], asked: str, subject: str) -> Answer:
    entity = find_entity(doc, subject)
    if entity is None:
        return Answer(asked, "uses", False, subject)
    names = {e["id"]: e.get("name", e["id"]) for e in doc.get("entities", [])}
    users = sorted(
        {
            f"{names.get(r['from'], r['from'])} ({r['kind']})"
            for r in doc.get("relationships", [])
            if r.get("to") == entity
        }
    )
    owners = next((e.get("owners", []) for e in doc["entities"] if e["id"] == entity), [])
    then = users or ["Nothing in the atlas links to it."]
    return Answer(asked, "uses", True, entity, entity, then=then, ask=_team_lines(doc, owners))


def _add(doc: dict[str, Any], asked: str, subject: str) -> Answer:
    want = _words(subject)
    for guide in doc.get("guides", []):
        if guide.get("kind") == "recipe" and want & _words(guide["name"]):
            steps = [b.get("caption", "") for b in guide.get("beats", [])]
            return Answer(asked, "add", True, guide["id"], then=steps, checked=guide.get("status"))
    go = _go(doc, asked, subject)
    go.shape = "add"
    return go


def _run(doc: dict[str, Any], asked: str, subject: str) -> Answer:
    sources = doc.get("sources", [])
    if subject:
        sources = [
            s for s in sources if subject.lower() in (s["id"] + " " + (s.get("name") or "")).lower()
        ] or sources
    then = []
    for s in sources:
        for c in s.get("commands", []):
            where = f" (in {c['cwd']})" if c.get("cwd") else ""
            then.append(f"{s['id']} {c['does']}: {c['cmd']}{where}")
    needs = [n for s in sources for n in s.get("needs", [])]
    return Answer(asked, "run", bool(then), ", ".join(s["id"] for s in sources), then=then,
                  more=[f"needs {', '.join(needs)}"] if needs else [])  # fmt: skip


def _means(doc: dict[str, Any], asked: str, subject: str) -> Answer:
    low = subject.lower()
    for term in doc.get("terms", []):
        if low in [term["term"].lower(), *(a.lower() for a in term.get("aliases", []))]:
            maps = term.get("maps", [])
            return Answer(asked, "means", True, term["term"], maps[0] if maps else None,
                          then=[term["means"]], more=[f"see {m}" for m in maps[1:]],
                          checked=term.get("status"))  # fmt: skip
    entity = find_entity(doc, subject)
    if entity:
        e = next(x for x in doc["entities"] if x["id"] == entity)
        return Answer(
            asked, "means", True, entity, entity, then=[e.get("summary") or e.get("name", "")]
        )
    return Answer(
        asked,
        "means",
        False,
        subject,
        more=["Not in the glossary. Terms go under [[term]] in team.toml."],
    )
