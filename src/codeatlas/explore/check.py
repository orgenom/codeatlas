"""``codeatlas check``: one run that says whether an atlas is finished, and if not, why."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..coverage import SourceCoverage, measure, shown
from ..model import Atlas
from ..validate import Options, Report, validate_file
from ..vocab import Registry
from .gates import GateContext, GateResult, Thresholds, gates


@dataclass
class CheckResult:
    report: Report
    gates: list[GateResult] = field(default_factory=list)
    coverage: list[SourceCoverage] = field(default_factory=list)
    #: Things worth doing that close no gate.
    advice: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return all(g.passed for g in self.gates)

    def to_dict(self) -> dict[str, object]:
        return {
            "done": self.ok,
            "gates": [g.to_dict() for g in self.gates],
            "advice": self.advice,
            "coverage": [
                {"source": c.source, "percent": shown(c.percent), "total": c.total}
                for c in self.coverage
            ],
            **{k: v for k, v in self.report.to_dict().items() if k != "ok"},
        }

    def format(self, *, verbose: bool = False) -> str:
        lines = []
        for result in self.gates:
            state = "OPEN" if not result.passed else "WARN" if result.warnings else "PASS"
            lines.append(f"{state}  {result.name:<13} {result.summary}")
            lines += [f"        - {item}" for item in result.todo]
            lines += [f"        ! {item}" for item in result.warnings]
        if self.advice:
            lines += ["", "Worth doing:"] + [f"  - {item}" for item in self.advice]
        counts = {s: len(self.report.of(s)) for s in ("error", "warning", "info")}
        hidden = "" if verbose or not counts["info"] else " (info findings are listed with -v)"
        lines.append(f"\nFindings: {counts}{hidden}")
        shown = [d for d in self.report.sorted() if verbose or d.severity == "warning"]
        lines += [d.format() for d in shown]
        lines.append("\nDONE" if self.ok else "\nNOT DONE: work on the open gates above.")
        return "\n".join(lines)


def run_check(
    file: str | Path,
    *,
    roots: dict[str, Path] | None = None,
    registry: Registry | None = None,
    thresholds: Thresholds | None = None,
    surveys: dict[str, dict[str, Any]] | None = None,
    proposed: dict[str, Path] | None = None,
    scaffold: dict[str, Any] | None = None,
) -> CheckResult:
    """Validate, check sources, measure coverage and evaluate every gate."""
    file, roots = Path(file), roots or {}
    options = Options(roots=roots, check_sources=bool(roots), follow=True)
    report = validate_file(file, registry=registry, options=options)
    atlas: Atlas | None = None
    try:
        atlas = Atlas.model_validate(json.loads(file.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        atlas = None
    result = CheckResult(report=report)
    if atlas is not None and roots:
        result.coverage = measure(atlas, roots)
    ctx = GateContext(
        atlas,
        report,
        result.coverage,
        roots,
        thresholds or Thresholds(),
        surveys=surveys or {},
        proposed=proposed or {},
        scaffold=scaffold or {},
    )
    result.gates = [fn(ctx) for fn in gates().values()]
    if atlas is not None and surveys:
        result.advice = uncited_rules(atlas, surveys)
    return result


def uncited_rules(atlas: Atlas, surveys: dict[str, dict[str, Any]]) -> list[str]:
    """Rule files the survey found that no `rule` note cites.

    The repository wrote its rules down. An atlas that never points at them
    has probably not carried them onto the things they govern.
    """
    cited: set[tuple[str, str]] = set()
    owners = [*atlas.entities, *atlas.relationships, *atlas.groups]
    for owner in owners:
        for note in owner.notes:
            if note.aspect == "rule":
                cited |= {(ref.source, ref.path) for ref in note.evidence}
    out: list[str] = []
    for source, survey in surveys.items():
        counted = list(survey.get("files") or {})
        for item in survey.get("guidance", []):
            path = item["path"]
            used = (source, path) in cited or (
                path.endswith("/") and any(s == source and p.startswith(path) for s, p in cited)
            )
            if item.get("role") != "rules" or used:
                continue
            line = f"No `rule` note cites {source}:{item['path']} ({item['reason']})."
            folder = path.rstrip("/") if path.endswith("/") else path.rpartition("/")[0]
            if folder and not any(f.startswith(folder + "/") for f in counted):
                line += (
                    f" Every file in {folder}/ is ignored, so it may govern only files the map "
                    f"leaves out: then there is nothing to attach it to. Say so in your report."
                )
            out.append(line)
    return out
