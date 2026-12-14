"""Profiles: how one host wants the instructions packaged.

A profile is a folder holding ``profile.toml`` and the templates it names.
The TOML says what differs between hosts::

    name = "claude"
    description = "A Claude Code skill folder."
    layout = "skill-folder"                 # a name in the layout registry
    default_target = ".claude/skills/codeatlas"
    subagents = true                        # can the host run sub-agents?

    [tools]                                 # what the host calls its tools
    read = "the Read tool"
    search = "Grep and Glob"
    run = "the Bash tool"
    subagent = "the Agent tool"

    [templates]
    entry = "SKILL.md"

A layout is a function that turns the core instructions and a profile into
files. Two ship: ``skill-folder`` (an entry file plus one file per phase,
loaded on demand) and ``single-file`` (everything in one prompt).

Third parties add profiles through the ``codeatlas.profiles`` entry point
group (each entry is a folder path or a :class:`Profile`), and layouts with
the :func:`layout` decorator.
"""

from __future__ import annotations

import tomllib
from collections.abc import Callable
from dataclasses import dataclass, field
from importlib import metadata
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

from ..registry import Registry
from .render import CoreInstructions, load_core, render_template, vocabulary_values

PROFILES_DIR = Path(__file__).parent / "profiles"


class ProfileError(Exception):
    pass


@dataclass(frozen=True)
class RenderedFile:
    path: str
    text: str


@runtime_checkable
class Profile(Protocol):
    """Anything that can turn the core instructions into installable files."""

    name: str
    description: str
    default_target: str

    def render(self, core: CoreInstructions, *, cli: str = "codeatlas") -> list[RenderedFile]: ...


Layout = Callable[["FolderProfile", CoreInstructions, dict[str, Any]], list[RenderedFile]]
#: Ways a profile's files are laid out. Plugins: ``codeatlas.skill.layouts``.
LAYOUTS: Registry[Layout] = Registry("skill layout", group="codeatlas.skill.layouts")


def layout(name: str) -> Callable[[Layout], Layout]:
    return LAYOUTS.register(name)


@dataclass
class FolderProfile:
    """A profile read from a folder with a ``profile.toml``."""

    folder: Path
    name: str
    description: str
    layout: str
    default_target: str
    subagents: bool = False
    tools: dict[str, str] = field(default_factory=dict)
    templates: dict[str, str] = field(default_factory=dict)

    @classmethod
    def load(cls, folder: Path) -> FolderProfile:
        file = folder / "profile.toml"
        if not file.is_file():
            raise ProfileError(f"{folder} has no profile.toml.")
        data = tomllib.loads(file.read_text(encoding="utf-8"))
        try:
            return cls(
                folder=folder,
                name=data["name"],
                description=data.get("description", ""),
                layout=data["layout"],
                default_target=data["default_target"],
                subagents=bool(data.get("subagents", False)),
                tools=dict(data.get("tools", {})),
                templates=dict(data.get("templates", {})),
            )
        except KeyError as exc:
            raise ProfileError(f"{file} is missing {exc}.") from exc

    def template(self, key: str) -> str:
        name = self.templates.get(key)
        if not name:
            raise ProfileError(f"Profile '{self.name}' names no '{key}' template.")
        return (self.folder / name).read_text(encoding="utf-8")

    def values(self, cli: str) -> dict[str, Any]:
        tools = {"read": "your file reader", "search": "your search tool",
                 "run": "your shell", "subagent": "a sub-agent", **self.tools}  # fmt: skip
        return {
            "cli": cli,
            "profile": self.name,
            "subagents": self.subagents,
            "on_demand": self.layout == "skill-folder",
            # How the phases name the reference: a file of its own, or a section below.
            "reference": (
                "`reference.md`" if self.layout == "skill-folder" else "the Reference section"
            ),
            "tools": tools,
            "vocab": vocabulary_values(),
        }

    def render(self, core: CoreInstructions, *, cli: str = "codeatlas") -> list[RenderedFile]:
        if self.layout not in LAYOUTS:
            raise ProfileError(
                f"Profile '{self.name}' asks for layout '{self.layout}'. "
                f"Known layouts: {', '.join(sorted(LAYOUTS))}."
            )
        return LAYOUTS.get(self.layout)(self, core, self.values(cli))


@layout("skill-folder")
def skill_folder(
    profile: FolderProfile, core: CoreInstructions, values: dict[str, Any]
) -> list[RenderedFile]:
    """An entry file holding the procedure, and one file per phase read on demand."""
    phases = "\n".join(f"- `phases/{d.name}`: {d.title}" for d in core.phases)
    entry_values = {
        **values,
        "procedure": render_template(core.entry.text, values),
        "phase_list": phases,
    }
    files = [
        RenderedFile(
            profile.templates["entry"], render_template(profile.template("entry"), entry_values)
        )
    ]
    files += [
        RenderedFile(f"phases/{d.name}", render_template(d.text, values)) for d in core.phases
    ]
    return files


@layout("single-file")
def single_file(
    profile: FolderProfile, core: CoreInstructions, values: dict[str, Any]
) -> list[RenderedFile]:
    """Everything in one prompt, for hosts that load a single instruction file."""
    body = "\n\n---\n\n".join(render_template(d.text, values) for d in core.phases)
    entry_values = {**values, "procedure": render_template(core.entry.text, values), "phases": body}
    return [
        RenderedFile(
            profile.templates["entry"], render_template(profile.template("entry"), entry_values)
        )
    ]


def _builtin_profiles() -> None:
    for folder in sorted(p for p in PROFILES_DIR.iterdir() if (p / "profile.toml").is_file()):
        loaded = FolderProfile.load(folder)
        PROFILES.register(loaded.name, loaded)


def _profile_entry(registry: Registry[Profile], ep: metadata.EntryPoint) -> None:
    """An entry point names a profile folder's path, or a profile object (or a maker of one)."""
    item: Any = ep.load()
    item = item() if callable(item) and not isinstance(item, Profile) else item
    loaded: Profile = FolderProfile.load(Path(item)) if isinstance(item, (str, Path)) else item
    registry.register(loaded.name, loaded)


#: Agent hosts the skill can be packaged for. Plugins: ``codeatlas.profiles``.
PROFILES: Registry[Profile] = Registry(
    "skill profile",
    group="codeatlas.profiles",
    builtins=_builtin_profiles,
    on_entry_point=_profile_entry,
)


def profiles() -> dict[str, Profile]:
    """Every known profile by name: the built-in ones, then installed ones."""
    return PROFILES.as_dict()


def load_profile(name_or_folder: str) -> Profile:
    """A profile by name, or from a folder path."""
    known = profiles()
    if name_or_folder in known:
        return known[name_or_folder]
    folder = Path(name_or_folder)
    if folder.is_dir():
        return FolderProfile.load(folder)
    raise ProfileError(f"No profile called '{name_or_folder}'. Known: {', '.join(sorted(known))}.")


def install(profile: Profile, target: Path, *, cli: str = "codeatlas") -> list[Path]:
    """Render a profile into a folder. Returns the files written."""
    written: list[Path] = []
    for item in profile.render(load_core(), cli=cli):
        path = target / item.path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(item.text, encoding="utf-8")
        written.append(path)
    return written
