"""The registry: every loaded pack, with one way to look a name up."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from importlib import metadata, resources
from pathlib import Path
from typing import Literal

from .pack import AspectDef, KindDef, Pack, ParamDef, ShapeDef, load_pack

CORE = "core"
Section = Literal[
    "entity_kinds", "relationship_kinds", "group_kinds", "aspects", "shapes", "tags", "lenses"
]
Lookup = Literal["found", "unknown", "unknown_pack"]


def split_name(name: str) -> tuple[str, str]:
    """Split ``pack:name`` into its parts. Unprefixed names belong to core."""
    pack, sep, local = name.partition(":")
    return (pack, local) if sep else (CORE, name)


@dataclass
class Registry:
    """All vocabulary an atlas may use."""

    packs: dict[str, Pack] = field(default_factory=dict)

    def add(self, pack: Pack) -> None:
        self.packs[pack.name] = pack

    def _find(self, section: Section, name: str) -> tuple[Lookup, object | None]:
        pack_name, local = split_name(name)
        pack = self.packs.get(pack_name)
        if pack is None:
            return "unknown_pack", None
        item = getattr(pack, section).get(local)
        return ("found", item) if item is not None else ("unknown", None)

    def status(self, section: Section, name: str) -> Lookup:
        return self._find(section, name)[0]

    def entity_kind(self, name: str) -> KindDef | None:
        return self._find("entity_kinds", name)[1]  # type: ignore[return-value]

    def relationship_kind(self, name: str) -> KindDef | None:
        return self._find("relationship_kinds", name)[1]  # type: ignore[return-value]

    def group_kind(self, name: str) -> KindDef | None:
        return self._find("group_kinds", name)[1]  # type: ignore[return-value]

    def aspect(self, name: str) -> AspectDef | None:
        return self._find("aspects", name)[1]  # type: ignore[return-value]

    def shape(self, name: str) -> ShapeDef | None:
        return self._find("shapes", name)[1]  # type: ignore[return-value]

    def shape_params(self, name: str) -> dict[str, ParamDef]:
        """Every param a shape accepts: its category's shared params plus its own."""
        shape = self.shape(name)
        if shape is None:
            return {}
        pack = self.packs[split_name(name)[0]]
        shared = (
            dict(self.packs[CORE].common_params.get(shape.category, {}))
            if CORE in self.packs
            else {}
        )
        shared.update(pack.common_params.get(shape.category, {}))
        shared.update(shape.params)
        return shared

    def param_known_in_category(self, category: str, param: str) -> bool:
        for pack in self.packs.values():
            if param in pack.common_params.get(category, {}):  # type: ignore[arg-type]
                return True
            if any(s.category == category and param in s.params for s in pack.shapes.values()):
                return True
        return False

    def theme_tokens(self) -> set[str]:
        return {t for pack in self.packs.values() for t in pack.theme_tokens}

    def names(self, section: Section) -> list[str]:
        out: list[str] = []
        for pack in self.packs.values():
            prefix = "" if pack.name == CORE else f"{pack.name}:"
            out.extend(f"{prefix}{n}" for n in getattr(pack, section))
        return out


def core_pack_dir() -> Path:
    return Path(str(resources.files("codeatlas") / "packs" / "core"))


def load_registry(extra_packs: Iterable[str | Path] = (), *, entry_points: bool = True) -> Registry:
    """Build a registry from core, installed packs and any extra directories.

    Installed packs advertise a directory through the ``codeatlas.packs`` entry
    point group: the entry point resolves to a callable returning the pack path.
    """
    registry = Registry()
    registry.add(load_pack(core_pack_dir()))
    if entry_points:
        for ep in metadata.entry_points(group="codeatlas.packs"):
            registry.add(load_pack(ep.load()()))
    for directory in extra_packs:
        registry.add(load_pack(directory))
    return registry
