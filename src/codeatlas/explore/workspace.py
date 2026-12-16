"""The work folder an exploration writes into.

::

    WORKDIR/
      workspace.json      title, local roots, generator details. Local, never shared.
      survey/<id>.json    what ``codeatlas survey`` measured for each source
      fragments/*.json    what the agent writes. Merged in file-name order.
      renames.json        optional: old id -> new id, applied to every fragment (a re-run)

Local paths live here and nowhere else, so the assembled atlas stays portable.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

FILE = "workspace.json"


@dataclass
class Workspace:
    path: Path
    title: str = "Untitled"
    roots: dict[str, Path] = field(default_factory=dict)
    generator: dict[str, str] = field(default_factory=dict)
    #: The atlas of an earlier run, whose ids a new run should keep.
    previous: Path | None = None
    #: Write a simulated environment (``<name>.sim.json``) beside the atlas on each assemble.
    simulate: bool = True
    #: How assemble names entities: ``canonical`` (computed from what each one is, so two
    #: runs over the same code agree) or ``written`` (as the fragments say; older work folders).
    ids: str = "written"

    @property
    def fragments_dir(self) -> Path:
        return self.path / "fragments"

    @property
    def survey_dir(self) -> Path:
        return self.path / "survey"

    def proposed_file(self, source_id: str) -> Path:
        """Where the Team phase writes proposals for a source. Never inside the source."""
        return self.path / "team" / f"{source_id}.proposed.toml"

    def proposed_files(self) -> dict[str, Path]:
        return {sid: f for sid in self.roots if (f := self.proposed_file(sid)).is_file()}

    def fragment_files(self) -> list[Path]:
        return sorted(self.fragments_dir.glob("*.json"))

    def survey_file(self, source_id: str) -> Path:
        return self.survey_dir / f"{source_id}.json"

    def read_survey(self, source_id: str) -> dict[str, Any] | None:
        file = self.survey_file(source_id)
        return json.loads(file.read_text(encoding="utf-8")) if file.is_file() else None

    @property
    def renames_file(self) -> Path:
        return self.path / "renames.json"

    def renames(self) -> dict[str, str]:
        """Old ids and the ids they became, from ``renames.json``. Empty when there is none."""
        file = self.renames_file
        if not file.is_file():
            return {}
        data = json.loads(file.read_text(encoding="utf-8"))
        return {str(k): str(v) for k, v in data.get("rename", {}).items()}

    def read_fragments(self) -> tuple[list[tuple[str, dict[str, Any]]], list[str]]:
        """The fragments in merge order, with ``renames.json`` applied, and any problems."""
        from .fragments import read_fragments
        from .rerun import apply_renames

        fragments, problems = read_fragments(self.fragment_files())
        renames = self.renames()
        return [(name, apply_renames(data, renames)) for name, data in fragments], problems

    def save(self) -> None:
        self.path.mkdir(parents=True, exist_ok=True)
        self.fragments_dir.mkdir(exist_ok=True)
        self.survey_dir.mkdir(exist_ok=True)
        data = {
            "title": self.title,
            "roots": {k: str(v) for k, v in self.roots.items()},
            "generator": self.generator,
            "previous": str(self.previous) if self.previous else None,
            "simulate": self.simulate,
            "ids": self.ids,
        }
        (self.path / FILE).write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")

    @classmethod
    def load(cls, path: str | Path) -> Workspace:
        path = Path(path)
        file = path / FILE
        if not file.is_file():
            raise FileNotFoundError(f"{path} is not a work folder. Run: codeatlas init {path}")
        data = json.loads(file.read_text(encoding="utf-8"))
        return cls(
            path=path,
            title=data.get("title", "Untitled"),
            roots={k: Path(v) for k, v in data.get("roots", {}).items()},
            generator=dict(data.get("generator", {})),
            previous=Path(data["previous"]) if data.get("previous") else None,
            simulate=bool(data.get("simulate", True)),
            ids=str(data.get("ids", "written")),
        )
