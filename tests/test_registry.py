"""The shared Registry, and that every registry is listed by `codeatlas plugins`."""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

from codeatlas import plugins
from codeatlas.registry import Registry, UnknownName

SRC = Path(__file__).parent.parent / "src" / "codeatlas"


def test_register_get_and_decorator() -> None:
    reg: Registry[int] = Registry("test number")
    reg.register("one", 1)

    @reg.register("two")
    def two() -> int:
        return 2

    assert reg.get("one") == 1
    assert reg.get("two") is two
    assert reg.names() == ["one", "two"]
    assert "one" in reg and "three" not in reg
    assert reg.find("three") is None


def test_unknown_name_says_what_is_known_and_what_is_close() -> None:
    reg: Registry[int] = Registry("test colour")
    reg.register("purple", 1)
    reg.register("orange", 2)
    with pytest.raises(UnknownName) as exc:
        reg.get("purpel")
    message = str(exc.value)
    assert "No test colour called 'purpel'" in message
    assert "Did you mean 'purple'" in message
    assert "orange" in message


def test_lazy_entries_import_on_first_use() -> None:
    reg: Registry[object] = Registry("test lazy")
    reg.register_lazy("dumps", "json:dumps")
    import json

    assert reg.get("dumps") is json.dumps


def test_isolated_drops_what_was_added_inside() -> None:
    reg: Registry[int] = Registry("test isolated")
    reg.register("kept", 1)
    with reg.isolated():
        reg.register("gone", 2)
        assert "gone" in reg
    assert reg.names() == ["kept"]


def test_builtins_load_once_before_the_first_lookup() -> None:
    calls = []
    reg: Registry[int] = Registry(
        "test builtins", builtins=lambda: calls.append(reg.register("a", 1))
    )
    assert calls == []
    assert reg.names() == ["a"] and reg.names() == ["a"]
    assert len(calls) == 1


def _defines_registry(file: Path) -> bool:
    tree = ast.parse(file.read_text(encoding="utf-8"))
    # `Registry("what", ...)`: the vocabulary's own `Registry()` takes no name and is not one.
    return any(
        isinstance(node, ast.Call) and getattr(node.func, "id", None) == "Registry" and node.args
        for node in ast.walk(tree)
    )


def test_every_module_with_a_registry_is_listed_by_the_plugins_command() -> None:
    found = set()
    for file in SRC.rglob("*.py"):
        if file.name in {"registry.py", "plugins.py"} and file.parent == SRC:
            continue
        if _defines_registry(file):
            parts = file.relative_to(SRC.parent).with_suffix("").parts
            module = ".".join(parts[:-1] if parts[-1] == "__init__" else parts)
            found.add(module)
    missing = sorted(found - set(plugins.MODULES))
    assert not missing, f"add to plugins.MODULES: {missing}"


def test_every_registry_has_a_group_or_a_reason() -> None:
    for what, registry in plugins.registries().items():
        if what.startswith("test "):
            continue
        assert registry.group or what in plugins.NO_GROUP, f"{what}: give it a group or a reason"


def test_plugins_report_lists_the_built_ins() -> None:
    rows = {row["registry"]: row for row in plugins.report()}
    assert "health" in rows["gate"]["entries"]
    assert "mermaid" in rows["exporter"]["entries"]
    assert "otlp" in rows["live adapter"]["entries"]
    assert "claude" in rows["skill profile"]["entries"]
    assert "python" in rows["ecosystem pack"]["entries"]
    assert rows["check"]["entries"]


def test_command_groups_keep_their_order_and_a_plugin_can_add_one() -> None:
    from codeatlas.cli import build_parser, main
    from codeatlas.commands import COMMANDS, CliContext

    assert COMMANDS.names()[:10] == [
        "map", "core", "team", "changes", "export", "explore", "live", "skill", "ecosystem", "eval"
    ]  # fmt: skip
    seen: list[dict[str, object]] = []

    def register(sub: object, ctx: CliContext) -> None:
        p = sub.add_parser("probe")  # type: ignore[attr-defined]
        p.add_argument("file")
        ctx.add_roots(p)
        ctx.add_pack(p)

        def run(args: object) -> int:
            seen.append({"file": args.file, "roots": ctx.work_roots(args)})  # type: ignore[attr-defined]
            return 7

        p.set_defaults(func=run)

    with COMMANDS.isolated():
        COMMANDS.register("probe", register)
        assert "probe" in build_parser().format_help()
        assert main(["probe", "a.json", "--root", "app=src"]) == 7
    assert seen == [{"file": "a.json", "roots": {"app": Path("src")}}]
    assert "probe" not in build_parser().format_help()


def test_context_rejects_a_root_without_an_id() -> None:
    from codeatlas.commands import CONTEXT

    with pytest.raises(SystemExit, match="--root expects"):
        CONTEXT.roots(["src"])
