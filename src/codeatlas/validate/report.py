"""Diagnostics: what a check reports, and how a run is summarised."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Literal

Severity = Literal["error", "warning", "info"]
_ORDER = {"error": 0, "warning": 1, "info": 2}


@dataclass(frozen=True)
class Diagnostic:
    """One finding.

    ``code`` is stable across releases so tools and agents can key on it.
    ``path`` is a JSON pointer to the offending value. ``hint`` says how to fix it.
    """

    code: str
    severity: Severity
    path: str
    message: str
    hint: str | None = None

    def format(self) -> str:
        text = f"{self.severity:<7} {self.code}  {self.path or '/'}\n        {self.message}"
        return f"{text}\n        hint: {self.hint}" if self.hint else text


def error(code: str, path: str, message: str, hint: str | None = None) -> Diagnostic:
    return Diagnostic(code, "error", path, message, hint)


def warning(code: str, path: str, message: str, hint: str | None = None) -> Diagnostic:
    return Diagnostic(code, "warning", path, message, hint)


def info(code: str, path: str, message: str, hint: str | None = None) -> Diagnostic:
    return Diagnostic(code, "info", path, message, hint)


@dataclass
class Report:
    diagnostics: list[Diagnostic] = field(default_factory=list)

    def extend(self, found: list[Diagnostic]) -> None:
        seen = set(self.diagnostics)
        for diagnostic in found:
            if diagnostic not in seen:
                seen.add(diagnostic)
                self.diagnostics.append(diagnostic)

    def of(self, severity: Severity) -> list[Diagnostic]:
        return [d for d in self.diagnostics if d.severity == severity]

    @property
    def errors(self) -> list[Diagnostic]:
        return self.of("error")

    @property
    def warnings(self) -> list[Diagnostic]:
        return self.of("warning")

    @property
    def ok(self) -> bool:
        return not self.errors

    def codes(self) -> set[str]:
        return {d.code for d in self.diagnostics}

    def sorted(self) -> list[Diagnostic]:
        return sorted(self.diagnostics, key=lambda d: (_ORDER[d.severity], d.code, d.path))

    def to_dict(self) -> dict[str, object]:
        return {
            "ok": self.ok,
            "counts": {s: len(self.of(s)) for s in ("error", "warning", "info")},
            "diagnostics": [asdict(d) for d in self.sorted()],
        }

    def format(self, *, show_info: bool = True) -> str:
        shown = [d for d in self.sorted() if show_info or d.severity != "info"]
        lines = [d.format() for d in shown]
        counts = ", ".join(
            f"{n} {s}" + ("" if n == 1 or s == "info" else "s")
            for s in ("error", "warning", "info")
            for n in [len(self.of(s))]
        )
        lines.append(("OK" if self.ok else "INVALID") + f": {counts}")
        return "\n".join(lines)
