"""Named parts that can be added from outside: one registry class for every kind.

Everything CodeAtlas looks up by name (checks, gates, ecosystem packs, resolvers, survey
sections, live adapters, exporters, ...) lives in a :class:`Registry`. The viewer has the same
idea in ``viewer/src/registry.ts``; this is its Python twin, so a part is added the same way
everywhere:

    from codeatlas.textexport import exporters

    @exporters.register("plantuml")
    def plantuml(atlas, options): ...

A registry may name an entry point group. Installed packages add parts through it, and the
group is read once, the first time anything is looked up. By default an entry point's target is
imported: a module registers its parts with the decorator as it is imported, and any other
object (a class, a function) is registered under the entry point's name. A registry whose
plugins need more (a folder to read, say) passes its own ``on_entry_point``.

``codeatlas plugins`` lists every registry, its entry point group and what is in it.
"""

from __future__ import annotations

import difflib
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from importlib import metadata
from types import ModuleType
from typing import Any, ClassVar, Generic, TypeVar, overload

T = TypeVar("T")
F = TypeVar("F")


class UnknownName(KeyError):
    """A name nothing is registered under. The message names what is."""

    def __init__(self, what: str, name: str, known: list[str]) -> None:
        close = difflib.get_close_matches(name, known, n=3)
        hint = f" Did you mean {', '.join(repr(c) for c in close)}?" if close else ""
        many = f"{len(known)} names, see `codeatlas plugins`"
        listing = ", ".join(known) if len(known) <= 40 else many
        super().__init__(f"No {what} called '{name}'.{hint} Known: {listing or 'none'}.")
        self.what, self.name, self.known = what, name, known

    def __str__(self) -> str:  # KeyError quotes its message otherwise
        return str(self.args[0])


class Registry(Generic[T]):
    """Parts of one kind, by name, in the order they were registered."""

    #: Every registry made, by its ``what``, for ``codeatlas plugins`` and its test.
    every: ClassVar[dict[str, Registry[Any]]] = {}

    def __init__(
        self,
        what: str,
        *,
        group: str | None = None,
        builtins: Callable[[], object] | None = None,
        on_entry_point: Callable[[Registry[T], metadata.EntryPoint], None] | None = None,
        after: Callable[[], object] | None = None,
        tolerant: bool = False,
    ) -> None:
        """
        ``what`` names one entry in messages ("gate", "live adapter"). ``group`` is the entry
        point group plugins use. ``builtins`` imports the modules that register the built-in
        parts, when they are not imported already by the time anything is looked up.
        ``after`` runs once the entry points are read, for parts added last (a local folder).
        ``tolerant``: a plugin that fails to load is recorded in :attr:`failed` instead of
        stopping everything, so one broken package cannot take the built-ins with it.
        """
        self.what = what
        self.group = group
        self._entries: dict[str, T] = {}
        self._builtins = builtins
        self._on_entry_point = on_entry_point
        self._after = after
        self._tolerant = tolerant
        self._loaded = group is None and builtins is None
        self._loading = False
        #: ``(entry point, error)`` for each plugin that could not be loaded.
        self.failed: list[tuple[str, str]] = []
        Registry.every[what] = self

    # ------------------------------------------------------------------ adding

    @overload
    def register(self, name: str) -> Callable[[F], F]: ...
    @overload
    def register(self, name: str, value: T) -> T: ...
    def register(self, name: str, value: Any = None) -> Any:
        """Add ``value`` under ``name``, replacing what was there. Without a value, a decorator."""
        if value is not None:
            self._entries[name] = value
            return value

        def wrap(fn: F) -> F:
            self._entries[name] = fn  # type: ignore[assignment]
            return fn

        return wrap

    def register_lazy(self, name: str, target: str) -> None:
        """Add ``module:attr``, imported the first time it is looked up, so a module that pulls
        in something heavy is only imported when it is used."""
        self._entries[name] = _Lazy(target)  # type: ignore[assignment]

    def unregister(self, name: str) -> None:
        self._entries.pop(name, None)

    # ------------------------------------------------------------------ looking up

    def get(self, name: str) -> T:
        """The entry, or :class:`UnknownName` saying what is known."""
        self.load()
        try:
            return self._resolve(name, self._entries[name])
        except KeyError:
            raise UnknownName(self.what, name, self.names()) from None

    def find(self, name: str) -> T | None:
        self.load()
        value = self._entries.get(name)
        return None if value is None else self._resolve(name, value)

    def names(self) -> list[str]:
        self.load()
        return list(self._entries)

    def items(self) -> list[tuple[str, T]]:
        self.load()
        return [(name, self._resolve(name, value)) for name, value in list(self._entries.items())]

    def values(self) -> list[T]:
        return [value for _, value in self.items()]

    def as_dict(self) -> dict[str, T]:
        return dict(self.items())

    def _resolve(self, name: str, value: Any) -> T:
        if isinstance(value, _Lazy):
            value = self._entries[name] = value.load()
        return value

    def __contains__(self, name: object) -> bool:
        self.load()
        return name in self._entries

    def __iter__(self) -> Iterator[str]:
        return iter(self.names())

    def __len__(self) -> int:
        self.load()
        return len(self._entries)

    def __repr__(self) -> str:
        return f"Registry({self.what!r}, group={self.group!r}, {len(self._entries)} entries)"

    # ------------------------------------------------------------------ plugins

    def load(self) -> None:
        """Import the built-ins and read the entry point group, once."""
        if self._loaded or self._loading:
            return
        self._loading = True
        try:
            if self._builtins is not None:
                self._builtins()
            if self.group:
                for ep in metadata.entry_points(group=self.group):
                    try:
                        (self._on_entry_point or _default_entry_point)(self, ep)
                    except Exception as exc:  # noqa: BLE001 - reported, see `tolerant`
                        if not self._tolerant:
                            raise
                        why = f"{type(exc).__name__}: {exc}"
                        self.failed.append((f"{ep.name} = {ep.value}", why))
            if self._after is not None:
                self._after()
            self._loaded = True
        finally:
            self._loading = False

    @contextmanager
    def isolated(self) -> Iterator[Registry[T]]:
        """Entries added inside the block are gone after it (tests)."""
        self.load()
        saved = dict(self._entries)
        try:
            yield self
        finally:
            self._entries = saved

    def reset(self) -> None:
        """Read the entry point group again on the next lookup (tests)."""
        self._loaded = self.group is None and self._builtins is None


class _Lazy:
    def __init__(self, target: str) -> None:
        self.target = target

    def load(self) -> Any:
        import importlib

        module, _, attr = self.target.partition(":")
        loaded: Any = importlib.import_module(module)
        for part in attr.split(".") if attr else []:
            loaded = getattr(loaded, part)
        return loaded


def _default_entry_point(registry: Registry[Any], ep: metadata.EntryPoint) -> None:
    """A module registers itself as it is imported; anything else is the entry, by name."""
    target = ep.load()
    if not isinstance(target, ModuleType):
        registry.register(ep.name, target)
