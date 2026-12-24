"""A change set in words: plain text for a terminal, Markdown for a pull request."""

from __future__ import annotations

import re
from collections.abc import Callable

from ..registry import Registry
from ..team.graph import Graph
from .changeset import TITLES, ChangeSet, PartChange, labels, summary

#: How a change set can be written, for ``codeatlas changes --format``.
FORMATS: Registry[Callable[[ChangeSet, Graph], str]] = Registry(
    "change format", group="codeatlas.change_formats", tolerant=True
)
#: The diagram names at most this many changed parts, and parts they reach.
DRAWN = 12
#: With more links than this it says nothing at a glance, so it draws less, or nothing.
LINKS = 24
STATUS = {status: title.lower() for status, title in TITLES.items()}


@FORMATS.register("text")
def text(changes: ChangeSet, graph: Graph) -> str:
    return changes.answer.text(graph.place)


@FORMATS.register("markdown")
def markdown(changes: ChangeSet, graph: Graph) -> str:
    """For ``$GITHUB_STEP_SUMMARY`` or a comment: a small map, then a table, then the rest."""
    answer = changes.answer
    out = [f"### {_md(changes.title)}", "", f"{summary(changes)}."]
    if changes.parts:
        names = labels(graph, (p.id for p in changes.parts))
        if diagram := mermaid(changes, graph) or mermaid(changes, graph, reach=False):
            out += ["", "```mermaid", diagram, "```"]
        out += ["", "| Part | | Files | Lines |", "|---|---|---|---|"]
        shown = changes.parts[: DRAWN * 2]
        out += [
            f"| **{_md(names[p.id])}** | {STATUS[p.status]} | {_files(p)} "
            f"| +{p.added} −{p.removed} |"
            for p in shown
        ]
        if len(changes.parts) > len(shown):
            out.append(f"| and {len(changes.parts) - len(shown)} more | | | |")
    for section in answer.sections:
        if section.title in TITLES.values():
            continue
        rest = section.total - len(section.lines)
        lines = [_md(x.text) for x in section.lines] + ([f"and {rest} more"] if rest else [])
        body = [", ".join(lines)] if section.inline else [f"- {x}" for x in lines]
        out += ["", f"<details><summary>{section.title} ({section.total})</summary>", "", *body]
        out += ["", "</details>"]
    if answer.ask:
        out += ["", f"Ask {_md('; '.join(answer.ask))}."]
    if answer.checked:
        out += ["", f"<sub>What a change reaches is {answer.checked}.</sub>"]
    return "\n".join(out)


def mermaid(changes: ChangeSet, graph: Graph, *, reach: bool = True) -> str:
    """The changed parts and what uses them, as a diagram GitHub and GitLab draw.

    ``reach`` False keeps to the changed parts. Empty when there is nothing to draw, or too much.
    """
    changed = {p.id: p.status for p in changes.parts[:DRAWN]}
    links: dict[tuple[str, str], None] = {}
    reached: dict[str, None] = {}
    for ident in changed:
        users = {t.id for t in graph.users(ident)}
        for tie in graph.leaning(ident, lost=False):
            if tie.id not in changed:
                known = tie.id in reached or len(reached) < DRAWN
                if not reach or tie.id not in changes.reached or not known:
                    continue
                reached[tie.id] = None
            # Its users point at it; it points at what it makes or tells.
            links[(tie.id, ident) if tie.id in users else (ident, tie.id)] = None
    if not links or len(links) > LINKS:
        return ""
    names = {ident: f"n{i}" for i, ident in enumerate([*changed, *reached])}
    said = labels(graph, names)
    out = ["flowchart LR"]
    out += [f'  {n}["{_quoted(said[i])}"]' for i, n in names.items()]
    out += [f"  {names[a]} --> {names[b]}" for a, b in links]
    out.append("  classDef changed fill:#f5a524,stroke:#8a5a00,color:#1a1200")
    out.append(f"  class {','.join(names[i] for i in changed)} changed")
    return "\n".join(out)


def _files(part: PartChange) -> str:
    names = ", ".join(_md(f.path.rsplit("/", 1)[-1]) for f in part.files[:3])
    return f"{names} and {len(part.files) - 3} more" if len(part.files) > 3 else names


def _md(words: str) -> str:
    """Words as words: names from the code cannot turn into markup, links or mentions."""
    return re.sub(r"([\\`*_\[\]<>|#~])", r"\\\1", words).replace("@", "@<!-- -->")


def _quoted(words: str) -> str:
    return re.sub(r'[<>"&#;`]', " ", words)
