"""The style cascade, path matching, and third-party packs."""

from __future__ import annotations

import json

import pytest

from codeatlas.cli import main
from codeatlas.model import Atlas
from codeatlas.paths import covers, ignored
from codeatlas.style import StyleResolver
from codeatlas.validate import validate
from codeatlas.vocab import load_registry

from .conftest import EXAMPLES


def test_cascade_merges_by_param(registry) -> None:
    atlas = Atlas.model_validate(json.loads((EXAMPLES / "tiny" / "tiny.atlas.json").read_text()))
    resolver = StyleResolver(atlas, registry)
    index = {e.id: i for i, e in enumerate(atlas.entities)}

    def resolve(ident: str):
        return resolver.resolve(atlas.entities[index[ident]], f"/entities/{index[ident]}")

    models = resolve("todo/server/models").main
    assert models.shape == "block"  # kind default
    assert models.params["surface"] == "hologram"  # from the generated-code rule
    assert models.params["height"].bind == "metrics.loc"  # kept from the earlier module rule

    service = resolve("todo/server/service").main
    assert service.shape == "hub" and service.params["spokes"] == 4  # the entity's own visual wins
    assert resolve("todo/server").expanded.params == {"padding": 1}
    assert resolve("todo/server/mailer").main.params["animation"] == "pulse"  # matched by group


@pytest.mark.parametrize(
    ("pattern", "path", "expected"),
    [
        ("app", "app/api.py", True),
        ("app/api.py", "app/api.py", True),
        ("app/api.py", "app/api.pyc", False),
        ("ap", "app/api.py", False),
        ("app/*.py", "app/api.py", True),
        ("app/*.py", "app/sub/api.py", False),
        ("**/*.g.cs", "Acme.Api/Models/Auth.g.cs", True),
        ("Acme.*", "Acme.Api/Models/Auth.g.cs", True),
        (".", "anything/at/all", True),
    ],
)
def test_covers(pattern: str, path: str, expected: bool) -> None:
    assert covers(pattern, path) is expected


def test_ignored() -> None:
    assert ignored(["node_modules", "*.pyc"], "web/node_modules/x/index.js")
    assert ignored(["*.pyc"], "a/b/c.pyc")
    assert ignored(["docs/**"], "docs/a/b.md")
    assert not ignored(["bin"], "src/binary.py")


def test_third_party_pack(tmp_path) -> None:
    pack = tmp_path / "neon"
    (pack / "shapes").mkdir(parents=True)
    (pack / "pack.json").write_text(json.dumps({"name": "neon", "version": "1.0"}))
    (pack / "kinds.json").write_text(
        json.dumps(
            {
                "entity_kinds": {
                    "shader": {"tier": 3, "meaning": "A shader.", "default_shape": "neon:spire"}
                }
            }
        )
    )
    (pack / "shapes" / "spire.shape.json").write_text(
        json.dumps(
            {
                "name": "spire",
                "category": "node",
                "meaning": "Tall and thin.",
                "fallback": "block",
                "params": {"twist": {"type": "number", "default": 0, "min": 0, "max": 1}},
            }
        )
    )
    doc = {
        "atlas_version": "0.1.0",
        "meta": {"title": "t"},
        "extensions": [{"pack": "neon"}],
        "entities": [
            {
                "id": "a",
                "kind": "neon:shader",
                "name": "A",
                "visual": {"params": {"twist": 0.5, "color": "accent-2"}},
            }
        ],
    }

    without = validate(doc, registry=load_registry(entry_points=False))
    assert without.ok and "W301" in without.codes()
    undeclared = validate({**doc, "extensions": []}, registry=load_registry(entry_points=False))
    assert "W302" in undeclared.codes()

    loaded = load_registry([pack], entry_points=False)
    assert not validate(doc, registry=loaded).codes() & {"W301", "W302", "E302", "E303"}
    doc["entities"][0]["visual"]["params"]["twist"] = 7
    assert "E305" in validate(doc, registry=loaded).codes()


def test_cli(capsys) -> None:
    tiny = str(EXAMPLES / "tiny" / "tiny.atlas.json")
    assert main(["validate", tiny, "--strict"]) == 0
    bad = str(EXAMPLES / "invalid" / "E202-unknown-parent.atlas.json")
    capsys.readouterr()
    assert main(["validate", bad, "--format", "json"]) == 1
    payload = json.loads(capsys.readouterr().out)
    assert payload["ok"] is False and payload["diagnostics"][0]["code"] == "E202"
    warned = str(EXAMPLES / "invalid" / "W403-no-notes.atlas.json")
    assert main(["validate", warned]) == 0 and main(["validate", warned, "--strict"]) == 2
    assert main(["shapes", "list"]) == 0
    root = f"tinytodo={EXAMPLES / 'tiny' / 'project'}"
    assert main(["coverage", tiny, "--root", root, "--fail-under", "100"]) == 0


def test_role_vocabulary_is_shared_and_checked() -> None:
    from codeatlas.explore.lazy.packet import ROLES
    from codeatlas.explore.stylesheet import TAGS

    core = load_registry(entry_points=False).packs["core"]
    pack_roles = {name for name, tag in core.tags.items() if tag.family == "role"}
    assert len(pack_roles) == 28
    assert {name for name in TAGS if name.startswith("role:")} == pack_roles
    assert {f"role:{r}" for r in ROLES} == pack_roles

    base = json.loads((EXAMPLES / "invalid" / "valid-base.atlas.json").read_text())
    base["entities"][2]["tags"] = ["role:none"]
    assert "W483" not in validate(base).codes()
    base["entities"][2]["tags"] = ["role:bogus"]
    assert "W483" in validate(base).codes()
