"""Turn stored answers into an atlas fragment, keeping only what the skeleton backs.

The model was asked closed questions. This is where the closing is enforced: a
role outside the list is dropped, a link to a folder that is not a neighbour is
dropped, a part naming a file that is not in the folder loses that file, text
over budget is cut. Everything dropped is reported, never silently lost.

The fragment only adds to entities the skeleton already has, by id, so it merges
with ``codeatlas assemble`` like any other fragment.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from ..propose.rules import PROTOCOLS, engine_family, normalize_engine, set_prov
from .packet import LINK_KINDS, ROLES
from .skeleton import Skeleton

ASPECTS = ("why", "how", "when", "rule", "risk")
TRIGGERS = ("person", "request", "timer", "event", "pipeline", "lifecycle")
_VALID_PROTOCOLS = frozenset(PROTOCOLS)


@dataclass
class Applied:
    fragment: dict[str, Any]
    dropped: list[str] = field(default_factory=list)


def _cut(text: Any, limit: int) -> str:
    text = " ".join(str(text or "").split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "part"


def apply_answers(sk: Skeleton, answers: dict[str, dict[str, Any]]) -> Applied:
    """One fragment for every stored answer whose folder the skeleton knows."""
    entities: list[dict[str, Any]] = []
    relationships: list[dict[str, Any]] = []
    dropped: list[str] = []
    for folder, record in sorted(answers.items()):
        answer = record.get("answer") or {}
        folder_id = sk.ids.get(folder)
        if folder_id is None:
            dropped.append(f"{folder}: not in the skeleton")
            continue
        names = {p.rpartition("/")[2]: p for p in sk.files.get(folder, [])}
        entity: dict[str, Any] = {"id": folder_id}
        if summary := _cut(answer.get("summary"), 160):
            entity["summary"] = summary
        tags = []
        if (role := answer.get("role")) in ROLES:
            tags.append(f"role:{role}")
        elif role:
            dropped.append(f"{folder}: role '{role}' is not one of the roles")
        if answer.get("confidence") in ("low", "medium", "high"):
            entity["attrs"] = {"lazy_confidence": answer["confidence"],
                               "lazy_model": record.get("model", "")}  # fmt: skip
        model_src = f"model:{record.get('model') or 'lazy'}"
        attrs = entity.setdefault("attrs", {})
        if (proto := str(answer.get("protocol") or "").strip().lower()) in _VALID_PROTOCOLS:
            attrs["protocol"] = proto
            set_prov(entity, "attrs.protocol", "lazy", model_src)
        if schedule := _cut(answer.get("schedule"), 80):
            attrs["schedule"] = schedule
            set_prov(entity, "attrs.schedule", "lazy", model_src)
        if eng_raw := str(answer.get("store_engine") or "").strip():
            eng = normalize_engine(eng_raw)
            attrs["engine"] = eng
            set_prov(entity, "attrs.engine", "lazy", model_src)
            if fam := engine_family(eng):
                attrs["family"] = fam
                set_prov(entity, "attrs.family", "lazy", model_src)
        if prov_name := _cut(answer.get("provider"), 40):
            attrs["provider"] = prov_name.lower()
            set_prov(entity, "attrs.provider", "lazy", model_src)
        if stage := _cut(answer.get("stage"), 40):
            attrs["stage"] = stage.lower()
            set_prov(entity, "attrs.stage", "lazy", model_src)
        if not attrs:
            entity.pop("attrs", None)
        notes = []
        for note in (answer.get("notes") or [])[:4]:
            if not isinstance(note, dict) or note.get("aspect") not in ASPECTS:
                dropped.append(f"{folder}: a note with no known aspect")
                continue
            made: dict[str, Any] = {"aspect": note["aspect"], "text": _cut(note.get("text"), 240)}
            if path := names.get(str(note.get("file", "")).rpartition("/")[2]):
                made["evidence"] = [{"source": sk.source, "path": path}]
            notes.append(made)
        if notes:
            entity["notes"] = notes
        if tags:
            entity["tags"] = tags
        entities.append(entity)

        for part in (answer.get("parts") or [])[:6]:
            files = [names[f] for f in part.get("files") or [] if f in names]
            if missing := [f for f in part.get("files") or [] if f not in names]:
                dropped.append(f"{folder}: part '{part.get('name')}' names {', '.join(missing)}")
            label = _cut(part.get("name"), 40)
            for path in files:
                entities.append({"id": sk.ids[path], "summary": _cut(part.get("summary"), 160),
                                 "tags": [f"part:{_slug(label)}"]})  # fmt: skip

        neighbours = set(sk.out.get(folder, {})) | set(sk.into.get(folder, {}))
        for link in (answer.get("links") or [])[:6]:
            to = str(link.get("to", "")).strip("/")
            if to not in neighbours or to not in sk.ids or link.get("kind") not in LINK_KINDS:
                dropped.append(f"{folder}: link to '{to}' ({link.get('kind')}) has no backing")
                continue
            relationships.append({
                "id": f"{folder_id}--{link['kind']}--{_slug(to)}",
                "kind": link["kind"], "from": folder_id, "to": sk.ids[to],
                "summary": _cut(link.get("why"), 100), "tags": ["lazy"],
            })  # fmt: skip

        for entry in (answer.get("entries") or [])[:6]:
            path = names.get(str(entry.get("file", "")).rpartition("/")[2])
            if not path:
                dropped.append(f"{folder}: entry '{entry.get('name')}' names no file here")
                continue
            added: dict[str, Any] = {
                "id": sk.ids[path],
                "tags": ["entry-point"],
                "notes": [{
                    "aspect": "when",
                    "text": _cut(f"{entry.get('name')}: {entry.get('trigger')}", 240),
                    "evidence": [{"source": sk.source, "path": path}],
                }],
            }
            trigger = str(entry.get("trigger") or "").strip().lower()
            if trigger in TRIGGERS:
                added["attrs"] = {"trigger": trigger}
                set_prov(added, "attrs.trigger", "lazy", model_src)
            entities.append(added)
    return Applied({"entities": entities, "relationships": relationships}, dropped)
