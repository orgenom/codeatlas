"""The Team phase's script half: everything a model needs to propose team knowledge.

``codeatlas team scan`` reads each source and the assembled atlas and lists, per source:

* homes: folders whose files share a format and a naming shape, with how many follow it,
  leaving out folders an existing home already covers;
* terms: words from glossary files (with their meaning) and words entity names repeat;
* decisions: ADRs read, and which are not linked to code yet;
* tours: CodeTour files that were read as guides;
* assets: asset sets with counts, unused files and what names them;
* recipes: folders where adding a file keeps changing the same other files (needs git);
* unowned: the highest entities with source files and no owner;
* stage and sensitivity hints: files with deprecation markers, and files whose names or
  text look like secrets, payments or personal data.

It decides nothing. The model gives the candidates meaning and writes
``.codeatlas/team.proposed.toml``; a person moves what they agree with into ``team.toml``.
"""

from __future__ import annotations

import re
from collections import Counter
from pathlib import Path, PurePosixPath
from typing import Any

from ..paths import covers
from . import adr, assets, cochange, componentowners, glossary, homes, tours

#: Parts of a reviewers-per-component file the text scan prints in full.
OWNER_PARTS_SHOWN = 2
#: Rows of one decision log printed by the scan; the rest are counted.
LOG_SHOWN = 5

#: Most candidates listed per kind and source, so the output stays readable.
LIMIT = 25

_DEPRECATED = re.compile(
    r"@deprecated|@Deprecated|\[Obsolete|DeprecationWarning|#\[deprecated|\bdeprecated\(|"
    r"warnings\.deprecated|\bDEPRECATED\b"
)
_HINTS = {
    "secret": re.compile(
        r"(secret|credential|passw(or)?d|api[_-]?key|private[_-]?key|token)s?\b", re.I
    ),
    "payment": re.compile(
        r"\b(payment|invoice|billing|stripe|paypal|card[_-]?number|iban|payout)s?\b", re.I
    ),
    "pii": re.compile(
        r"\b(email|phone|address|birth[_-]?date|ssn|passport|first[_-]?name|last[_-]?name|gdpr)s?\b",
        re.I,
    ),
}
_CODE = {
    "py",
    "ts",
    "tsx",
    "js",
    "jsx",
    "mjs",
    "cs",
    "gd",
    "go",
    "rs",
    "java",
    "kt",
    "rb",
    "php",
    "cpp",
    "cc",
    "c",
    "h",
    "hpp",
    "swift",
    "scala",
    "lua",
    "sql",
}
_MAX_READ = 512 * 1024


def _deepest(entities: list[dict[str, Any]], source: str, path: str) -> str | None:
    best: tuple[int, str] | None = None
    for entity in entities:
        for ref in entity.get("source", []):
            if ref.get("source") == source and covers(ref.get("path", ""), path):
                depth = len(ref.get("path", ""))
                if best is None or depth > best[0]:
                    best = (depth, entity["id"])
    return best[1] if best else None


def _homes(doc: dict[str, Any], source: str, files: list[str]) -> list[dict[str, Any]]:
    have = [h for h in doc.get("homes", []) if h.get("source") in (None, source)]
    bases = {homes.base(h["where"]) for h in have}
    out = []
    for c in homes.candidates(files):
        if homes.base(c.where) in bases:
            continue
        out.append(c.to_dict())
    return out[:LIMIT]


def _terms(doc: dict[str, Any], root: Path, files: list[str]) -> dict[str, Any]:
    known = [t["term"] for t in doc.get("terms", [])] + [
        a for t in doc.get("terms", []) for a in t.get("aliases", [])
    ]
    on_disk = [p.name for p in root.glob("*") if p.is_file()] + [
        f"docs/{p.name}" for p in (root / "docs").glob("*") if p.is_file()
    ]
    read = [
        f.to_dict()
        for f in glossary.read(root, sorted(set(files) | set(on_disk)))
        if f.term.lower() not in {k.lower() for k in known}
    ]
    names = [e.get("name", "") for e in doc.get("entities", [])] + [
        e.get("id", "").rsplit("/", 1)[-1] for e in doc.get("entities", [])
    ]
    repeated = [f.to_dict() for f in glossary.repeated(names, known + [r["term"] for r in read])]
    return {"read": read[:LIMIT], "repeated": repeated[:LIMIT]}


def _hints(
    root: Path, files: list[str], entities: list[dict[str, Any]], source: str
) -> dict[str, Any]:
    deprecated: Counter[str] = Counter()
    sensitive: dict[str, dict[str, str]] = {}
    for path in files:
        ext = PurePosixPath(path).suffix[1:].lower()
        name_hit = next(
            (k for k, rx in _HINTS.items() if rx.search(PurePosixPath(path).stem)), None
        )
        if name_hit:
            sensitive.setdefault(path, {"hint": name_hit, "why": "file name"})
        if ext not in _CODE:
            continue
        try:
            if (root / path).stat().st_size > _MAX_READ:
                continue
            text = (root / path).read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        n = len(_DEPRECATED.findall(text))
        if n:
            deprecated[path] = n
        if path not in sensitive:
            counts = {k: len(rx.findall(text)) for k, rx in _HINTS.items()}
            kind, hits = max(counts.items(), key=lambda kv: kv[1])
            if hits >= 3:
                word = _HINTS[kind].search(text)
                sensitive[path] = {
                    "hint": kind,
                    "why": f"{hits} mentions, such as '{word.group(0) if word else kind}'",
                }

    def place(path: str) -> str | None:
        return _deepest(entities, source, path)

    return {
        "deprecated": [
            {"file": p, "markers": n, "entity": place(p)} for p, n in deprecated.most_common(LIMIT)
        ],
        "sensitive": [
            {"file": p, **v, "entity": place(p)} for p, v in sorted(sensitive.items())[:LIMIT]
        ],
    }


def _unowned(doc: dict[str, Any]) -> list[str]:
    entities = doc.get("entities", [])
    if not doc.get("teams"):
        return []
    by_id = {e["id"]: e for e in entities}
    bare = {e["id"] for e in entities if e.get("source") and not e.get("owners")}
    top = [i for i in bare if by_id[i].get("parent") not in bare]
    return sorted(top)[:LIMIT]


def _component_owners(root: Path) -> dict[str, Any] | None:
    found = componentowners.read(root)
    if not found or not found[1]:
        return None
    file, components = found
    return {
        "file": file,
        "components": [{"path": c.path, "people": len(c.handles)} for c in components],
        "proposal": componentowners.proposal(file, components),
    }


def scan_source(doc: dict[str, Any], source: str, root: Path, files: list[str]) -> dict[str, Any]:
    entities = doc.get("entities", [])
    found_assets = assets.scan(root, files)
    covered = [e["id"] for e in entities if e.get("kind") == "asset_set"]
    every = homes.home_files(root, next(
        (s for s in doc.get("sources", []) if s.get("id") == source), {}
    ))  # fmt: skip
    records = adr.read(root, every) + adr.read_logs(root, every)
    linked = {d["id"] for d in doc.get("decisions", []) if d.get("affects")}
    tour_files = tours.files_of(files, root)
    return {
        "source": source,
        "homes": _homes(doc, source, files),
        "terms": _terms(doc, root, files),
        "decisions": [
            {**r.decision(source), "linked": r.decision(source)["id"] in linked} for r in records
        ],
        "tours": tour_files,
        "assets": [
            {
                **s.to_dict(),
                "entity": _deepest(entities, source, s.folder + "/x") if s.folder else None,
            }
            for s in found_assets[:LIMIT]
        ],
        "asset_entities": covered,
        "recipes": [r.to_dict() for r in cochange.recipes(root, files)[:LIMIT]],
        "unowned": _unowned(doc),
        "component_owners": _component_owners(root),
        **_hints(root, files, entities, source),
    }


def text(report: list[dict[str, Any]]) -> str:
    """The scan as short lines a person or a model can read."""
    lines: list[str] = []
    for s in report:
        lines.append(f"== {s['source']}")
        lines.append(f"homes ({len(s['homes'])} candidates):")
        for h in s["homes"]:
            name = h["name"] or "(no shared naming)"
            lines.append(
                f"  {h['where']} {name}  {h['follow']}/{h['files']} follow, e.g. {h['example']}"
            )
        terms = s["terms"]
        if terms["read"]:
            lines.append("terms read from glossary files:")
            lines += [
                f"  {t['term']}: {t.get('means', '')}  ({t.get('file')})" for t in terms["read"]
            ]
        if terms["repeated"]:
            lines.append(
                "words entity names repeat: "
                + ", ".join(f"{t['term']} ({t['count']})" for t in terms["repeated"])
            )
        if s["decisions"]:
            lines.append("decisions:")
            by_file: dict[str, list[dict[str, Any]]] = {}
            for d in s["decisions"]:
                by_file.setdefault(d["file"], []).append(d)
            for file, ds in by_file.items():
                if len(ds) > LOG_SHOWN:
                    # A decision log: the newest rows, and how many there are.
                    open_ = sum(not d["linked"] for d in ds)
                    lines.append(
                        f"  {file}: {len(ds)} rows, {ds[0]['id']} to {ds[-1]['id']}, "
                        f"{open_} NOT LINKED; newest:"
                    )
                    ds = ds[-LOG_SHOWN:]
                lines += [
                    f"  {d['id']} {d['title']} [{d.get('status', '?')}]"
                    + ("" if d["linked"] else "  NOT LINKED")
                    for d in ds
                ]
        if s["tours"]:
            lines.append("tours: " + ", ".join(s["tours"]))
        if s["assets"]:
            lines.append("asset sets:")
            for a in s["assets"]:
                by = ", ".join(a["loaded_by"]) or "nothing names them"
                lines.append(
                    f"  {a['folder'] or '(root)'} {a['family']} {a['files']} files "
                    f"{a['bytes'] // 1024} KB, "
                    f"{a['unused']} unused; named by {by}"
                )
        if s["recipes"]:
            lines.append("recipes (adding a file here also changes):")
            for r in s["recipes"]:
                also = ", ".join(f"{x['path']} {x['share']:.0%}" for x in r["also_changes"])
                lines.append(f"  {r['adds_in']} ({r['commits']} commits): {also}")
        if s["unowned"]:
            lines.append("no owner: " + ", ".join(s["unowned"]))
        owners = s.get("component_owners")
        if owners:
            lines.append(
                f"reviewers per component ({owners['file']}, {len(owners['components'])} parts): "
                "one team per part, never one owner per person. Copy what fits into the "
                "proposed team file (an [[owner]] row decides only files no CODEOWNERS line "
                "matches):"
            )
            rows = owners["proposal"].splitlines()
            shown = 1 + 10 * OWNER_PARTS_SHOWN  # the comment, then ten lines a part
            lines += ["  " + row for row in rows[:shown]]
            if len(rows) > shown:
                rest = len(owners["components"]) - OWNER_PARTS_SHOWN
                lines.append(
                    f"  ... and {rest} more parts of the same shape: `team scan --format json` "
                    "has them all under component_owners.proposal"
                )
        if s["deprecated"]:
            lines.append(
                "deprecation markers: "
                + ", ".join(f"{d['file']} ({d['markers']})" for d in s["deprecated"])
            )
        if s["sensitive"]:
            lines.append("sensitivity hints (check before tagging):")
            lines += [f"  {x['hint']}: {x['file']} ({x['why']})" for x in s["sensitive"]]
    return "\n".join(lines)
