"""Fitting what a team wrote to a map it was not written for.

A team file names parts by id, and those ids belong to the atlas the team works with. Another
map of the same code has other ids: ``codeatlas map`` draws its own parts, so ``todo/client``
may not be there. In the team's own atlas such a name is a mistake, and ``validate`` says so.
Here it is expected, so :func:`fit` takes out only the pointer and keeps what was written:

- a tour stop or a recipe step keeps its words and loses its place, as a step of a CodeTour
  that no part covers does (:mod:`.tours`);
- a term, home, lens or decision stays, without the link to what is missing;
- an owner rule goes when a missing part was all it was about.

Every reference ``validate`` checks in these items is covered; a test holds the two together.
"""

from __future__ import annotations

from collections.abc import Container, Iterator
from typing import Any

from ..model.knowledge import LENS_ALIASES
from ..vocab import load_registry

Item = dict[str, Any]


def _beats(beats: list[Item]) -> Iterator[Item]:
    """Every beat, however deep: what ``model.story.walk`` does, before there is a model."""
    for beat in beats:
        yield beat
        for holder in (beat, *beat.get("branches", []), *beat.get("tracks", [])):
            yield from _beats(holder.get("beats", []))


class _Fitter:
    def __init__(self) -> None:
        #: The names that were taken out, in the order met, each once.
        self.missing: dict[str, None] = {}

    def keep(self, item: Item, key: str, known: Container[str]) -> bool:
        """Take ``item[key]``, or what is in its list, out unless ``known``. True if it stayed."""
        value = item.get(key)
        named = value if isinstance(value, list) else [] if value is None else [value]
        gone = [v for v in named if v not in known]
        self.missing.update(dict.fromkeys(gone))
        if gone and isinstance(value, list):
            item[key] = [v for v in value if v in known]
        elif gone:
            del item[key]
        return not gone


def fit(doc: Item) -> list[str]:
    """Take out what the team's items point at and ``doc`` does not have. Returns those names."""

    def ids(*sections: str) -> set[str]:
        return {str(x["id"]) for name in sections for x in doc.get(name, [])}

    fitter = _Fitter()
    keep = fitter.keep
    places, sources = ids("entities", "groups"), ids("sources")
    lenses = ids("lenses") | set(load_registry().names("lenses")) | set(LENS_ALIASES)

    for rule in doc.get("owner_rules", []):
        keep(rule, "entity", ids("entities"))
        keep(rule, "group", ids("groups"))
    if "owner_rules" in doc:
        about = ("path", "entity", "group", "tag")
        doc["owner_rules"] = [r for r in doc["owner_rules"] if any(r.get(k) for k in about)]

    for guide in doc.get("guides", []):
        keep(guide, "for", lenses)
        for beat in _beats(guide.get("beats", [])):
            kind = beat.get("kind")
            flow = beat.get("flow")
            stays = keep(beat, "at", ids("entities") if kind == "moment" else places)
            stays = keep(beat, "flow", ids("flows")) and stays
            keep(beat, "home", ids("homes"))
            if isinstance(beat.get("show"), dict) and not keep(beat["show"], "source", sources):
                del beat["show"]
            for note in beat.get("notes", []):
                cited = note.get("evidence", [])
                note["evidence"] = [ref for ref in cited if keep(ref, "source", sources)]
            if not stays and kind in ("stop", "flow"):  # nowhere to stand: only the words are left
                words = {"kind": "moment", "caption": beat.get("caption") or flow}
                notes = {"notes": beat["notes"]} if beat.get("notes") else {}
                beat.clear()
                beat.update(words | notes)

    for home in doc.get("homes", []):
        keep(home, "source", sources)
        keep(home, "owner", ids("teams"))
        keep(home, "recipe", ids("guides"))
    for term in doc.get("terms", []):
        keep(term, "maps", places)
    for lens in doc.get("lenses", []):
        keep(lens, "from", lenses)
        keep(lens, "start", ids("guides"))
    for decision in doc.get("decisions", []):
        keep(decision, "affects", places)
        keep(decision, "superseded_by", ids("decisions"))
    return list(fitter.missing)
