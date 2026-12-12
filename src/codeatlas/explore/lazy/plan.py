"""The plan: a fixed token budget, spent on folders in order of importance.

Without a budget, cost grows with the codebase. With one, it grows with what
you choose to spend, and the plan says exactly what that buys: which folders get
a full packet, which get the short look-alike packet, and which stay as the
script left them until somebody opens them.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

from .interface import Digest
from .packet import INSTRUCTIONS, build_packet, digests_of, estimate_tokens
from .pattern import families
from .rank import Context, rank
from .skeleton import Skeleton

#: Most interface tokens one folder may take, and what a look-alike gets of its own need.
FOLDER_CAP = 8500
ALIKE_SHARE = 0.35
#: Output tokens one folder is expected to cost, thinking included, before anything is
#: measured. The answer itself is about 1,400; a model that thinks first adds the rest.
ANSWER_TOKENS = 4000


@dataclass
class Stop:
    """One folder of the plan."""

    folder: str
    score: float
    why: dict[str, float]
    #: ``full``, ``alike`` (short packet, says what differs from ``exemplar``) or ``skeleton``
    #: (no model: over budget, or nothing to read).
    mode: str
    allowance: int = 0
    #: Estimated input tokens of its packet, instructions included.
    tokens: int = 0
    exemplar: str | None = None
    files: int = 0
    loc: int = 0


@dataclass
class Plan:
    source: str
    under: str
    budget: int
    stops: list[Stop] = field(default_factory=list)

    @property
    def spent(self) -> int:
        return sum(s.tokens for s in self.stops if s.mode != "skeleton")

    def by_mode(self, mode: str) -> list[Stop]:
        return [s for s in self.stops if s.mode == mode]

    def to_dict(self) -> dict[str, Any]:
        return {"source": self.source, "under": self.under, "budget": self.budget,
                "spent": self.spent, "stops": [asdict(s) for s in self.stops]}  # fmt: skip

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Plan:
        stops = [Stop(**s) for s in data.get("stops", [])]
        return cls(data["source"], data.get("under", ""), data["budget"], stops)


def make_plan(
    sk: Skeleton,
    under: str = "",
    budget: int = 500_000,
    folder_cap: int = FOLDER_CAP,
    weights: dict[str, float] | None = None,
    churn: dict[str, int] | None = None,
    patterns: bool = True,
) -> tuple[Plan, dict[str, list[Digest]]]:
    """Rank the folders under ``under`` and spend ``budget`` input tokens on them in order.

    Returns the plan and the digests it made, so packets need not read the files again.
    """
    folders = sk.folders(under)
    digests = {f: digests_of(sk, f) for f in folders}
    ctx = Context(digests=digests, churn=churn or {})
    ranked = rank(sk, folders, ctx, weights)

    alike_of: dict[str, str] = {}
    if patterns:
        markers = {f: {m for d in ds for m in d.markers} for f, ds in digests.items()}
        for family in families([r.folder for r in ranked], markers):
            for folder in family.alikes:
                alike_of[folder] = family.exemplar

    fixed = estimate_tokens(INSTRUCTIONS)
    plan = Plan(sk.source, under.strip("/"), budget)
    left = budget
    for r in ranked:
        ds = digests[r.folder]
        need = sum(len(d.text) for d in ds)
        stop = Stop(r.folder, r.score, r.why, "skeleton", files=len(ds),
                    loc=sk.folder_loc(r.folder))  # fmt: skip
        if need:
            exemplar = alike_of.get(r.folder)
            want = min(folder_cap, estimate_tokens("x" * need))
            if exemplar:
                want = max(400, int(want * ALIKE_SHARE))
            # The exemplar's answer is not known yet; a stand-in of typical size is priced in.
            stand_in = (exemplar, {"summary": "x" * 3000}) if exemplar else None
            tokens = build_packet(sk, r.folder, want, ds, stand_in).tokens
            if tokens <= left or tokens <= fixed + 400:
                stop.mode = "alike" if exemplar else "full"
                stop.exemplar, stop.allowance, stop.tokens = exemplar, want, tokens
                left -= tokens
        plan.stops.append(stop)
    return plan, digests
