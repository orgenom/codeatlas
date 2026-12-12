"""The skeleton: what a script-built atlas already knows, indexed by folder.

Lazy exploration starts from an atlas made without a model (folders, files and
the links between files). This reads one source out of it and answers the
questions a plan asks: which files are in a folder, how big they are, who leans
on them and what they lean on.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


def parent_of(path: str) -> str:
    return path.rpartition("/")[0]


@dataclass
class Skeleton:
    """One source of a skeleton atlas, by path. Paths are POSIX, relative to the source."""

    source: str
    root: Path
    #: path -> entity id, for folders and files alike.
    ids: dict[str, str] = field(default_factory=dict)
    #: file path -> lines.
    loc: dict[str, int] = field(default_factory=dict)
    #: folder -> the files directly in it.
    files: dict[str, list[str]] = field(default_factory=lambda: defaultdict(list))
    #: folder -> the folders directly in it.
    children: dict[str, list[str]] = field(default_factory=lambda: defaultdict(list))
    #: file -> how many files in other folders link to it.
    fan_in: Counter[str] = field(default_factory=Counter)
    #: folder -> folder -> links, both ways.
    out: dict[str, Counter[str]] = field(default_factory=lambda: defaultdict(Counter))
    into: dict[str, Counter[str]] = field(default_factory=lambda: defaultdict(Counter))

    @classmethod
    def from_atlas(cls, atlas: dict[str, Any], source: str, root: Path) -> Skeleton:
        """Read one source. An entity with child entities or a folder on disk is a folder."""
        sk = cls(source, root)
        path_of: dict[str, str] = {}
        parents: set[str] = set()
        for entity in atlas.get("entities", []):
            if entity.get("parent"):
                parents.add(entity["parent"])
            for ref in entity.get("source") or []:
                if ref.get("source") == source and ref.get("path"):
                    path_of[entity["id"]] = ref["path"].strip("/")
                    break
        for entity in atlas.get("entities", []):
            path = path_of.get(entity["id"])
            if path is None:
                continue
            sk.ids[path] = entity["id"]
            if entity["id"] in parents or entity.get("kind") == "package":
                sk.children[parent_of(path)].append(path)
                sk.files.setdefault(path, [])
            else:
                sk.files[parent_of(path)].append(path)
                sk.loc[path] = int((entity.get("metrics") or {}).get("loc") or 0)
        for rel in atlas.get("relationships", []):
            a, b = path_of.get(rel.get("from", "")), path_of.get(rel.get("to", ""))
            if a is None or b is None:
                continue
            fa = parent_of(a) if a in sk.loc else a
            fb = parent_of(b) if b in sk.loc else b
            if fa == fb:
                continue
            weight = int(rel.get("weight") or 1)
            if b in sk.loc:
                sk.fan_in[b] += 1
            sk.out[fa][fb] += weight
            sk.into[fb][fa] += weight
        return sk

    def folders(self, under: str = "") -> list[str]:
        """Every folder that holds files, at or below ``under``."""
        under = under.strip("/")
        return sorted(
            f
            for f, files in self.files.items()
            if files and (not under or f == under or f.startswith(under + "/"))
        )

    def folder_loc(self, folder: str) -> int:
        return sum(self.loc.get(f, 0) for f in self.files.get(folder, []))

    def folder_fan_in(self, folder: str) -> int:
        return sum(self.fan_in.get(f, 0) for f in self.files.get(folder, []))

    def read(self, path: str, limit: int = 2_000_000) -> str:
        """A file's text, or nothing if it cannot be read or is too big to be source."""
        file = self.root / path
        try:
            if file.stat().st_size > limit:
                return ""
            return file.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return ""
