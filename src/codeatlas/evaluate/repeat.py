"""Repeatability: how alike are two or more atlases of the same code?

Two runs of the exploration over the same code should give the same map. This
module measures how close they come, without trusting ids: an id is one of the
things being measured, so parts are matched by what they account for instead.

Matching, in order (each pass only looks at parts no earlier pass matched):

1. **Own files.** The set of folders and files an entity's ``source`` claims
   (citations with ``lines`` or ``find`` are not claims).
2. **Anchor.** The deepest folder those claims share, when only one part on
   each side has it.
3. **Same id.** Canonical ids are made from paths: the same id and kind family on
   both sides is the same part, whatever else its claims say.
4. **Likeness.** For the rest (interfaces, tables, outside services, actors,
   regions): same kind family, the files they cite, their name's words, and
   whether their parents matched. Pairs are taken best first; ties break by id,
   so the result never depends on file order.

Each pair of atlases is then scored on ten dimensions, each 0 to 1:

==============  ================================================================
``parts``       Jaccard of the parts (regions left out): matched / union.
``ids``         Matched parts that carry the same id.
``kinds``       Matched parts of the same kind.
``roles``       Matched parts with a ``role:*`` tag on either side that agree.
``nesting``     Matched parts whose nearest non-region container matches.
``regions``     Adjusted Rand index of region membership over matched parts:
                1 when both runs group the parts the same way, 0 at chance.
``links``       Jaccard of relationships, by matched ends and direction.
``link_kinds``  Of the links both sides have, those of the same kind.
``flows``       Jaccard of the parts flows start at.
``landmarks``   Jaccard of the parts with ``layout.importance`` of 0.6 or more.
==============  ================================================================

``score`` is their mean. For three or more atlases every pair is scored and
each dimension reports the mean and the worst pair.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from itertools import combinations
from pathlib import Path
from typing import Any

DIMENSIONS = (
    "parts", "ids", "kinds", "roles", "nesting", "regions", "links", "part_links",
    "link_kinds", "flows", "part_flows", "landmarks",
)  # fmt: skip
#: Short plain-language meaning of each dimension, for the text report.
MEANING = {
    "parts": "same parts found",
    "ids": "same ids",
    "kinds": "same kind",
    "roles": "same role tag",
    "nesting": "same container",
    "regions": "same region grouping",
    "links": "same links, end to end",
    "part_links": "same links between top-level parts",
    "link_kinds": "same link kinds",
    "flows": "same flow starts",
    "part_flows": "flows start in the same top-level part",
    "landmarks": "same landmarks",
}
REGION_KINDS = frozenset({"cluster"})
#: Kinds that hold everything else; never compared as parts.
TOP_KINDS = frozenset({"system", "repository"})
#: Kinds that may stand for the same thing when two runs disagree on the label.
KIND_FAMILY = {
    "datastore": "service",
    "broker": "service",
    "external_service": "service",
    "package": "code",
    "module": "code",
    "component": "code",
    "interface": "interface",
    "table": "table",
    "actor": "actor",
    "artifact": "artifact",
    "cluster": "region",
}
LANDMARK = 0.6
WORD = re.compile(r"[a-z0-9]+")


def _norm_path(path: str) -> str:
    path = path.replace("\\", "/").strip()
    while path.endswith(("/**", "/*")):
        path = path.rsplit("/", 1)[0]
    return path.strip("/") or "."


def _claims(entity: dict[str, Any]) -> frozenset[tuple[str, str]]:
    """The folders and files an entity says are its own."""
    out = set()
    for ref in entity.get("source") or []:
        if not isinstance(ref, dict) or ref.get("lines") is not None or ref.get("find"):
            continue
        if ref.get("source") and ref.get("path") is not None:
            out.add((str(ref["source"]), _norm_path(str(ref["path"]))))
    return frozenset(out)


def _cited(entity: dict[str, Any]) -> frozenset[str]:
    out = set()
    for ref in entity.get("source") or []:
        if isinstance(ref, dict) and (ref.get("lines") is not None or ref.get("find")):
            out.add(_norm_path(str(ref.get("path", ""))))
    for note in entity.get("notes") or []:
        for ref in (note or {}).get("evidence") or []:
            if isinstance(ref, dict) and ref.get("path"):
                out.add(_norm_path(str(ref["path"])))
    return frozenset(out)


def _anchor(claims: frozenset[tuple[str, str]]) -> tuple[str, str] | None:
    """The deepest folder every claim sits in (a single file stands for itself)."""
    if not claims:
        return None
    sources = {s for s, _ in claims}
    if len(sources) != 1:
        return None
    parts = [p.split("/") for _, p in claims]
    if len(parts) == 1:
        return (next(iter(sources)), "/".join(parts[0]))
    common: list[str] = []
    for bits in zip(*parts, strict=False):
        if len(set(bits)) != 1:
            break
        common.append(bits[0])
    return (next(iter(sources)), "/".join(common) or ".")


def _words(text: str) -> frozenset[str]:
    return frozenset(WORD.findall(text.lower()))


def _jaccard(a: set[Any] | frozenset[Any], b: set[Any] | frozenset[Any]) -> float:
    if not a and not b:
        return 1.0
    return len(a & b) / len(a | b)


def _role(entity: dict[str, Any]) -> str | None:
    for tag in entity.get("tags") or []:
        if isinstance(tag, str) and tag.startswith("role:"):
            return tag
    return None


@dataclass
class _View:
    """One atlas, indexed for matching."""

    doc: dict[str, Any]
    entities: dict[str, dict[str, Any]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        for entity in self.doc.get("entities") or []:
            if isinstance(entity, dict) and entity.get("id"):
                self.entities[str(entity["id"])] = entity

    def kind(self, eid: str) -> str:
        return str(self.entities.get(eid, {}).get("kind", ""))

    def is_part(self, eid: str) -> bool:
        kind = self.kind(eid)
        return kind not in REGION_KINDS and kind not in TOP_KINDS

    def ancestors(self, eid: str) -> list[str]:
        out: list[str] = []
        seen = {eid}
        parent = self.entities.get(eid, {}).get("parent")
        while isinstance(parent, str) and parent in self.entities and parent not in seen:
            out.append(parent)
            seen.add(parent)
            parent = self.entities[parent].get("parent")
        return out

    def container(self, eid: str) -> str | None:
        for anc in self.ancestors(eid):
            if self.kind(anc) not in REGION_KINDS:
                return anc
        return None

    def top_part(self, eid: str) -> str:
        """The outermost part holding ``eid`` (itself when it sits right under a region)."""
        top = eid
        for anc in self.ancestors(eid):
            if self.is_part(anc):
                top = anc
        return top

    def region(self, eid: str) -> str | None:
        """The outermost region a part sits in (its top-level working region)."""
        found = None
        for anc in self.ancestors(eid):
            if self.kind(anc) in REGION_KINDS:
                found = anc
        return found


def match(a: dict[str, Any], b: dict[str, Any]) -> dict[str, str]:
    """Pair the entities of ``a`` with those of ``b``: a map from ``a`` id to ``b`` id."""
    va, vb = _View(a), _View(b)
    pairs: dict[str, str] = {}

    def free_a() -> list[str]:
        return sorted(i for i in va.entities if i not in pairs)

    def free_b() -> list[str]:
        taken = set(pairs.values())
        return sorted(i for i in vb.entities if i not in taken)

    # The top: repositories and systems pair by id, else by their only one.
    for kind in TOP_KINDS:
        tops_a = [i for i in free_a() if va.kind(i) == kind]
        tops_b = [i for i in free_b() if vb.kind(i) == kind]
        for i in tops_a:
            if i in tops_b:
                pairs[i] = i
        tops_a = [i for i in tops_a if i not in pairs]
        tops_b = [i for i in tops_b if i not in pairs.values()]
        if len(tops_a) == 1 and len(tops_b) == 1:
            pairs[tops_a[0]] = tops_b[0]

    def by_key(key: Any) -> None:
        index_a: dict[Any, list[str]] = {}
        index_b: dict[Any, list[str]] = {}
        for i in free_a():
            k = key(va.entities[i])
            if k:
                index_a.setdefault(k, []).append(i)
        for i in free_b():
            k = key(vb.entities[i])
            if k:
                index_b.setdefault(k, []).append(i)
        for k, ids in index_a.items():
            other = index_b.get(k, [])
            if len(ids) == 1 and len(other) == 1:
                pairs[ids[0]] = other[0]

    by_key(_claims)
    by_key(lambda e: _anchor(_claims(e)))
    # Canonical ids are made from paths, so the same id with the same kind family is the
    # same part even when the two runs worded its claims differently (one folder or two).
    by_key(lambda e: (e.get("id"), KIND_FAMILY.get(str(e.get("kind")), str(e.get("kind")))))

    # Likeness, best first.
    candidates: list[tuple[float, str, str]] = []
    for i in free_a():
        ea = va.entities[i]
        fam_a = KIND_FAMILY.get(str(ea.get("kind")), str(ea.get("kind")))
        if _claims(ea):
            continue  # Parts with files of their own were matched by them or are new.
        for j in free_b():
            eb = vb.entities[j]
            if _claims(eb):
                continue
            fam_b = KIND_FAMILY.get(str(eb.get("kind")), str(eb.get("kind")))
            if fam_a != fam_b:
                continue
            words = _jaccard(
                _words(str(ea.get("name", ""))) | _words(i.rsplit("/", 1)[-1]),
                _words(str(eb.get("name", ""))) | _words(j.rsplit("/", 1)[-1]),
            )
            cited_a, cited_b = _cited(ea), _cited(eb)
            cites = _jaccard(cited_a, cited_b) if cited_a and cited_b else 0.0
            parent = 1.0 if pairs.get(str(ea.get("parent"))) == eb.get("parent") else 0.0
            if fam_a == "region":
                members_a = {
                    pairs[c] for c, e in va.entities.items()
                    if e.get("parent") == i and c in pairs
                }  # fmt: skip
                members_b = {c for c, e in vb.entities.items() if e.get("parent") == j}
                score = 0.5 * words + 0.5 * _jaccard(members_a, members_b)
            else:
                score = 0.45 * words + 0.35 * cites + 0.2 * parent
            if score >= 0.4:
                candidates.append((-score, i, j))
    candidates.sort()
    taken_b: set[str] = set(pairs.values())
    for _neg, i, j in candidates:
        if i in pairs or j in taken_b:
            continue
        pairs[i] = j
        taken_b.add(j)
    return pairs


@dataclass
class PairResult:
    """How alike two atlases are."""

    a: str
    b: str
    counts: dict[str, int]
    dims: dict[str, float]
    diffs: dict[str, list[str]]

    @property
    def score(self) -> float:
        return sum(self.dims.values()) / len(self.dims)

    def to_dict(self) -> dict[str, Any]:
        return {
            "a": self.a,
            "b": self.b,
            "score": round(self.score, 3),
            "dims": {k: round(v, 3) for k, v in self.dims.items()},
            "counts": self.counts,
            "diffs": self.diffs,
        }


def _adjusted_rand(
    items: list[str], left: dict[str, str | None], right: dict[str, str | None]
) -> float:
    """Adjusted Rand index of two groupings of ``items`` (1 = same grouping, 0 = chance).

    A part outside every region counts as a group of its own. Plain agreement over
    pairs flatters many small regions (most pairs are "apart" on both sides), so the
    chance level is taken out.
    """
    from math import comb

    if len(items) < 2:
        return 1.0
    lab_l: dict[str, str] = {i: left[i] or f"~{i}" for i in items}
    lab_r: dict[str, str] = {i: right[i] or f"~{i}" for i in items}
    table: dict[tuple[str, str], int] = {}
    for i in items:
        table[(lab_l[i], lab_r[i])] = table.get((lab_l[i], lab_r[i]), 0) + 1
    rows: dict[str, int] = {}
    cols: dict[str, int] = {}
    for (a, b), n in table.items():
        rows[a] = rows.get(a, 0) + n
        cols[b] = cols.get(b, 0) + n
    index = sum(comb(n, 2) for n in table.values())
    sum_rows = sum(comb(n, 2) for n in rows.values())
    sum_cols = sum(comb(n, 2) for n in cols.values())
    expected = sum_rows * sum_cols / comb(len(items), 2)
    best = (sum_rows + sum_cols) / 2
    if best == expected:
        return 1.0
    return max(0.0, (index - expected) / (best - expected))


def compare_pair(
    a: dict[str, Any], b: dict[str, Any], label_a: str = "a", label_b: str = "b"
) -> PairResult:
    """Score how alike ``a`` and ``b`` are. See the module docstring for the dimensions."""
    va, vb = _View(a), _View(b)
    pairs = match(a, b)
    parts_a = {i for i in va.entities if va.is_part(i)}
    parts_b = {i for i in vb.entities if vb.is_part(i)}
    matched = sorted(i for i in parts_a if pairs.get(i) in parts_b)
    diffs: dict[str, list[str]] = {}
    union = len(parts_a) + len(parts_b) - len(matched)
    dims: dict[str, float] = {"parts": len(matched) / union if union else 1.0}
    diffs["parts"] = sorted(
        [f"only in {label_a}: {i}" for i in parts_a if i not in pairs or pairs[i] not in parts_b]
        + [f"only in {label_b}: {j}" for j in parts_b if j not in set(pairs.values())]
    )

    def share(test: Any, name: str, pool: list[str] | None = None) -> None:
        pool = matched if pool is None else pool
        bad = [i for i in pool if not test(i)]
        dims[name] = 1 - len(bad) / len(pool) if pool else 1.0
        diffs[name] = [f"{i} ~ {pairs[i]}" for i in bad]

    share(lambda i: i == pairs[i], "ids")

    def kind_line(i: str) -> bool:
        return va.kind(i) == vb.kind(pairs[i])

    share(kind_line, "kinds")
    diffs["kinds"] = [f"{i} [{va.kind(i)}] ~ {pairs[i]} [{vb.kind(pairs[i])}]" for i in matched
                      if not kind_line(i)]  # fmt: skip
    roled = [i for i in matched if _role(va.entities[i]) or _role(vb.entities[pairs[i]])]
    share(lambda i: _role(va.entities[i]) == _role(vb.entities[pairs[i]]), "roles", roled)

    def same_container(i: str) -> bool:
        ca, cb = va.container(i), vb.container(pairs[i])
        return (ca is None and cb is None) or (ca is not None and pairs.get(ca) == cb)

    share(same_container, "nesting")
    left = {i: va.region(i) for i in matched}
    right_raw = {i: vb.region(pairs[i]) for i in matched}
    # Name the right side's regions by their partner on the left, so the index compares groupings.
    back = {v: k for k, v in pairs.items()}
    right = {i: (back.get(r, r) if r else None) for i, r in right_raw.items()}
    dims["regions"] = _adjusted_rand(matched, left, right)
    diffs["regions"] = sorted(
        f"{i}: {left[i]} ~ {right_raw[i]}" for i in matched if left[i] != right[i]
    )

    def links(
        view: _View, doc: dict[str, Any], to_a: dict[str, str]
    ) -> dict[tuple[str, str], set[str]]:
        out: dict[tuple[str, str], set[str]] = {}
        for rel in doc.get("relationships") or []:
            f, t = str(rel.get("from")), str(rel.get("to"))
            f, t = to_a.get(f, "?" + f), to_a.get(t, "?" + t)
            out.setdefault((f, t), set()).add(str(rel.get("kind")))
        return out

    links_a = links(va, a, {i: i for i in va.entities})
    links_b = links(vb, b, back)
    dims["links"] = _jaccard(set(links_a), set(links_b))
    both = sorted(set(links_a) & set(links_b))
    dims["link_kinds"] = (
        sum(1 for k in both if links_a[k] & links_b[k]) / len(both) if both else 1.0
    )
    diffs["links"] = sorted(
        [f"only in {label_a}: {f} -> {t}" for f, t in set(links_a) - set(links_b)]
        + [f"only in {label_b}: {f} -> {t}" for f, t in set(links_b) - set(links_a)]
    )

    # The same links and flow starts once both sides are lifted to their top-level parts:
    # what is left when two runs only drew a link from a different file of the same part.
    def lifted(view: _View, keys: Any, to_a: dict[str, str]) -> set[Any]:
        def up(eid: str) -> str:
            raw = eid[1:] if eid.startswith("?") else eid
            if raw not in view.entities:
                return eid
            top = view.top_part(raw)
            return to_a.get(top, "?" + top)

        if isinstance(keys, dict):
            return {(up(rev_a(view, f)), up(rev_a(view, t))) for f, t in keys}
        return {up(rev_a(view, k)) for k in keys}

    def rev_a(view: _View, eid: str) -> str:
        """Back from the a-space id a pair was written in to ``view``'s own id."""
        if view is va or not eid or eid.startswith("?"):
            return eid
        return pairs.get(eid, eid)

    self_a = {i: i for i in va.entities}
    pl_a = {(f, t) for f, t in lifted(va, links_a, self_a) if f != t}
    pl_b = {(f, t) for f, t in lifted(vb, links_b, back) if f != t}
    dims["part_links"] = _jaccard(pl_a, pl_b)

    def starts(doc: dict[str, Any], to_a: dict[str, str]) -> set[str]:
        out = set()
        for flow in doc.get("flows") or []:
            steps = flow.get("steps") or []
            if steps and steps[0].get("at"):
                at = str(steps[0]["at"])
                out.add(to_a.get(at, "?" + at))
        return out

    starts_a, starts_b = starts(a, {i: i for i in va.entities}), starts(b, back)
    dims["flows"] = _jaccard(starts_a, starts_b)
    dims["part_flows"] = _jaccard(lifted(va, starts_a, self_a), lifted(vb, starts_b, back))
    diffs["flows"] = sorted(
        [f"only in {label_a}: {s}" for s in starts_a - starts_b]
        + [f"only in {label_b}: {s}" for s in starts_b - starts_a]
    )

    def marks(view: _View, to_a: dict[str, str]) -> set[str]:
        out = set()
        for eid, entity in view.entities.items():
            imp = (entity.get("layout") or {}).get("importance")
            if isinstance(imp, (int, float)) and imp >= LANDMARK:
                out.add(to_a.get(eid, "?" + eid))
        return out

    marks_a, marks_b = marks(va, {i: i for i in va.entities}), marks(vb, back)
    dims["landmarks"] = _jaccard(marks_a, marks_b)
    diffs["landmarks"] = sorted(
        [f"only in {label_a}: {s}" for s in marks_a - marks_b]
        + [f"only in {label_b}: {s}" for s in marks_b - marks_a]
    )
    counts = {
        "parts_a": len(parts_a),
        "parts_b": len(parts_b),
        "matched": len(matched),
        "regions_a": sum(1 for i in va.entities if va.kind(i) in REGION_KINDS),
        "regions_b": sum(1 for i in vb.entities if vb.kind(i) in REGION_KINDS),
        "links_a": len(links_a),
        "links_b": len(links_b),
        "flows_a": len(a.get("flows") or []),
        "flows_b": len(b.get("flows") or []),
    }
    return PairResult(label_a, label_b, counts, {k: dims[k] for k in DIMENSIONS}, diffs)


@dataclass
class RepeatReport:
    """Every pair of a set of atlases, and the summary over them."""

    pairs: list[PairResult]

    @property
    def dims(self) -> dict[str, float]:
        if not self.pairs:
            return dict.fromkeys(DIMENSIONS, 1.0)
        return {d: sum(p.dims[d] for p in self.pairs) / len(self.pairs) for d in DIMENSIONS}

    @property
    def worst(self) -> dict[str, float]:
        if not self.pairs:
            return dict.fromkeys(DIMENSIONS, 1.0)
        return {d: min(p.dims[d] for p in self.pairs) for d in DIMENSIONS}

    @property
    def score(self) -> float:
        dims = self.dims
        return sum(dims.values()) / len(dims)

    def to_dict(self) -> dict[str, Any]:
        return {
            "score": round(self.score, 3),
            "dims": {k: round(v, 3) for k, v in self.dims.items()},
            "worst": {k: round(v, 3) for k, v in self.worst.items()},
            "pairs": [p.to_dict() for p in self.pairs],
        }

    def format(self, verbose: bool = False, limit: int = 8) -> str:
        lines = [
            f"Repeatability {self.score:.2f} over {len(self.pairs)} pair(s) (1.00 = identical maps)"
        ]
        dims, worst = self.dims, self.worst
        lines.append(f"  {'dimension':<11} {'mean':>5} {'worst':>6}  meaning")
        for d in DIMENSIONS:
            lines.append(f"  {d:<11} {dims[d]:>5.2f} {worst[d]:>6.2f}  {MEANING[d]}")
        for pair in self.pairs:
            c = pair.counts
            lines.append(
                f"\n{pair.a} vs {pair.b}: {pair.score:.2f}  "
                f"(parts {c['parts_a']}/{c['parts_b']}, matched {c['matched']}, "
                f"regions {c['regions_a']}/{c['regions_b']}, links {c['links_a']}/{c['links_b']}, "
                f"flows {c['flows_a']}/{c['flows_b']})"
            )
            if not verbose:
                continue
            for d in DIMENSIONS:
                items = pair.diffs.get(d) or []
                if not items:
                    continue
                lines.append(f"  {d}: {len(items)} difference(s)")
                for item in items[:limit]:
                    lines.append(f"    {item}")
                if len(items) > limit:
                    lines.append(f"    ... {len(items) - limit} more")
        return "\n".join(lines) + "\n"


def compare_many(docs: list[tuple[str, dict[str, Any]]]) -> RepeatReport:
    """Score every pair of ``docs`` (label, atlas)."""
    return RepeatReport([compare_pair(a, b, la, lb) for (la, a), (lb, b) in combinations(docs, 2)])


def load(path: Path) -> dict[str, Any]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("not a JSON object")
    return data
