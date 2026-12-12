"""The unity pack: structure that lives in assets, resolved through ``.meta`` GUIDs."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems
from codeatlas.explore.survey import survey_source


def _guid(n: int) -> str:
    return f"{n:032x}"


G_MANAGER, G_HEALTH, G_ITEM, G_ENEMY, G_BOOT, G_LEVEL, G_NET, G_CORE, G_SWORD = map(
    _guid, range(1, 10)
)
BUILT_IN = "0000000000000000f000000000000000"


def _meta(guid: str) -> str:
    return f"fileFormatVersion: 2\nguid: {guid}\nMonoImporter:\n  serializedVersion: 2\n"


def _script(guid: str) -> str:
    return f"  m_Script: {{fileID: 11500000, guid: {guid}, type: 3}}\n"


BUILD_SETTINGS = f"""%YAML 1.1
--- !u!1045 &1
EditorBuildSettings:
  m_Scenes:
  - enabled: 0
    path: Assets/Scenes/Old.unity
    guid: {_guid(99)}
  - enabled: 1
    path: Assets/Scenes/Start.unity
    guid: {G_BOOT}
  - enabled: 1
    path: Assets/Scenes/Level1.unity
    guid: {G_LEVEL}
  m_configObjects:
    path: not-a-scene
"""

MANAGER = """using UnityEngine;
using UnityEngine.SceneManagement;

public class GameManager : MonoBehaviour
{
    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
    static void Boot() { }

    void Awake() { DontDestroyOnLoad(gameObject); }
    void Start()
    {
        var menu = Resources.Load<GameObject>("UI/Menu");
        var best = PlayerPrefs.GetInt("highscore");
        Addressables.LoadAssetAsync<GameObject>("enemy");
        var hp = GetComponent<Health>();
        Invoke("Tick", 1f);
    }
    void Update() { if (Input.GetButtonDown("Jump")) SceneManager.LoadScene("Level1"); }
    void Restart() { SceneManager.LoadScene(0); }
}
"""

EDITOR = """using UnityEditor;

[InitializeOnLoad]
public static class BuildMenu
{
    [MenuItem("Tools/Build/Windows")]
    static void Windows() { BuildPipeline.BuildPlayer(null, "Builds/game.exe", 0, 0); }

    [MenuItem("Tools/Build/Linux")]
    static void Linux() { }
}

[CustomEditor(typeof(Health))]
public class HealthEditor : Editor { }
"""

UNITY: dict[str, str] = {
    "ProjectSettings/ProjectVersion.txt": "m_EditorVersion: 2022.3.20f1\n",
    "ProjectSettings/ProjectSettings.asset": "PlayerSettings:\n  productName: Demo Game\n",
    "ProjectSettings/EditorBuildSettings.asset": BUILD_SETTINGS,
    "Packages/manifest.json": json.dumps(
        {
            "dependencies": {
                "com.unity.addressables": "1.21.19",
                "com.unity.modules.physics": "1.0.0",
                "com.acme.shared": "file:../../shared",
                "com.acme.ui": "https://example.com/acme/ui.git#v2",
            }
        },
        indent=2,
    ),
    "Packages/com.acme.net/package.json": json.dumps(
        {"name": "com.acme.net", "version": "0.3.0", "unity": "2021.3"}
    ),
    "Packages/com.acme.net/Runtime/Acme.Net.asmdef": '{\n  "name": "Acme.Net"\n}\n',
    "Packages/com.acme.net/Runtime/Acme.Net.asmdef.meta": _meta(G_NET),
    "Packages/com.acme.net/Runtime/Client.cs": "public class NetClient { }\n",
    "Assets/Scripts/Game.Core.asmdef": (
        '{\n    "name": "Game.Core",\n    "references": [\n'
        f'        "GUID:{G_NET}",\n        "Unity.Addressables"\n    ]\n}}\n'
    ),
    "Assets/Scripts/Game.Core.asmdef.meta": _meta(G_CORE),
    "Assets/Scripts/GameManager.cs": MANAGER,
    "Assets/Scripts/GameManager.cs.meta": _meta(G_MANAGER),
    "Assets/Scripts/Health.cs": (
        "using UnityEngine;\npublic class Health : MonoBehaviour\n{\n"
        "    void Awake() { }\n    void Update() { }\n}\n"
    ),
    "Assets/Scripts/Health.cs.meta": _meta(G_HEALTH),
    "Assets/Scripts/ItemData.cs": (
        "using UnityEngine;\n[CreateAssetMenu]\n"
        "public class ItemData : ScriptableObject { public int damage; }\n"
    ),
    "Assets/Scripts/ItemData.cs.meta": _meta(G_ITEM),
    # A source folder that shares its name with a generated one. It must stay.
    "Assets/Scripts/Library/Util.cs": "public static class Util { }\n",
    "Assets/Scripts/Editor/Game.Editor.asmdef": (
        '{\n    "name": "Game.Editor",\n    "references": [\n        "Game.Core"\n    ],\n'
        '    "includePlatforms": [\n        "Editor"\n    ]\n}\n'
    ),
    "Assets/Scripts/Editor/BuildMenu.cs": EDITOR,
    "Assets/Tools/Editor/Fixer.cs": (
        "using UnityEditor;\nclass Fixer : AssetPostprocessor { }\n"
    ),
    "Assets/Plugins/MiniJson.cs": "public static class MiniJson { }\n",
    "Assets/Plugins/Android/libnative.so": "binary\n",
    "Assets/Scenes/Boot.unity": (
        "%YAML 1.1\n--- !u!114 &10\nMonoBehaviour:\n" + _script(G_MANAGER)
        + f"  m_Sprite: {{fileID: 10905, guid: {BUILT_IN}, type: 0}}\n"
        + "--- !u!1001 &20\nPrefabInstance:\n"
        + f"  m_SourcePrefab: {{fileID: 100100000, guid: {G_ENEMY}, type: 3}}\n"
    ),
    "Assets/Scenes/Boot.unity.meta": _meta(G_BOOT),
    "Assets/Scenes/Level1.unity": "%YAML 1.1\n--- !u!114 &10\nMonoBehaviour:\n" + _script(G_HEALTH),
    "Assets/Scenes/Level1.unity.meta": _meta(G_LEVEL),
    "Assets/Prefabs/Enemy.prefab": (
        "%YAML 1.1\n--- !u!114 &1\nMonoBehaviour:\n" + _script(G_HEALTH) + _script(G_HEALTH)
    ),
    "Assets/Prefabs/Enemy.prefab.meta": _meta(G_ENEMY),
    "Assets/Resources/UI/Menu.prefab": "%YAML 1.1\n--- !u!1 &1\nGameObject:\n",
    "Assets/Data/Sword.asset": (
        "%YAML 1.1\n--- !u!114 &11400000\nMonoBehaviour:\n" + _script(G_ITEM) + "  damage: 7\n"
    ),
    "Assets/Data/Sword.asset.meta": _meta(G_SWORD),
    "Assets/AddressableAssetsData/AssetGroups/Default.asset": (
        "MonoBehaviour:\n  m_GroupName: Default\n  m_SerializeEntries:\n"
        f"  - m_GUID: {G_ENEMY}\n    m_Address: enemy\n    m_ReadOnly: 0\n"
    ),
    "Library/ScriptAssemblies/Game.Core.dll": "x\n",
    "Temp/lock.txt": "x\n",
    "Logs/Editor.txt": "x\n",
    "UserSettings/Layout.asset": "x\n",
    "Builds/game.exe": "x\n",
}  # fmt: skip


def _tree_of(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _survey(tmp_path: Path, files: dict[str, str] | None = None) -> dict[str, Any]:
    return survey_source("u", _tree_of(tmp_path, files or UNITY))


def _entries(result: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {e["what"]: e for e in result["entry_points"]}


def test_pack_loads_and_requires_dotnet() -> None:
    pack = ecosystems()["unity"]
    assert pack.requires == ["dotnet"]
    assert pack.guide is not None and len(pack.guide.read_text().splitlines()) <= 45
    assert pack.language_of("Assets/Main.unity").role == "scene"  # type: ignore[union-attr]
    assert pack.language_of("a/Game.asmdef").role == "config"  # type: ignore[union-attr]
    assert pack.language_of("x.cs") is None, "C# belongs to the dotnet pack"


def test_switched_on_by_the_project_marker_only(tmp_path: Path) -> None:
    on = _survey(tmp_path / "on")
    assert {"unity", "dotnet"} <= {e["name"] for e in on["ecosystems"]}
    plain = {
        "App/App.csproj": "<Project />\n",
        "App/Program.cs": "class P { }\n",
        "Library/Helper.cs": "class Helper { }\n",
        "notes/ProjectVersion.txt": "1\n",
    }
    off = _survey(tmp_path / "off", plain)
    assert "unity" not in {e["name"] for e in off["ecosystems"]}
    assert "Library/Helper.cs" in off["files"], "a .NET tree keeps its Library folder"
    assert not any(u["kind"].startswith("unity") for u in off["units"])


def test_a_package_repository_is_unity_by_its_asmdef(tmp_path: Path) -> None:
    package = {
        "package.json": '{"name": "com.acme.kit", "version": "1.2.0"}',
        "package.json.meta": _meta(_guid(50)),
        "Runtime/Acme.Kit.asmdef": '{"name": "Acme.Kit"}',
        "Runtime/Kit.cs": "public class Kit { }\n",
    }
    result = _survey(tmp_path, package)
    assert "unity" in {e["name"] for e in result["ecosystems"]}
    kinds = {(u["kind"], u["name"]) for u in result["units"]}
    assert {("unity-package", "com.acme.kit"), ("unity-assembly", "Acme.Kit")} <= kinds
    assert not any(k == "unity-project" for k, _ in kinds)


def test_ignores_generated_folders_and_meta_files(tmp_path: Path) -> None:
    result = _survey(tmp_path)
    files = result["files"]
    assert not any(f.endswith(".meta") for f in files)
    assert not any(
        f.startswith(("Library/", "Temp/", "Logs/", "UserSettings/", "Builds/")) for f in files
    )
    assert "Assets/Scripts/Library/Util.cs" in files, "only the folders beside Assets are generated"
    rules = {d["path"] for d in result["ignored"] if d["rule"] == "unity pack"}
    assert {"*.meta", "Library/**", "Builds/**"} <= rules


def test_languages_have_roles(tmp_path: Path) -> None:
    languages = {x["language"]: x for x in _survey(tmp_path)["languages"]}
    assert languages["csharp"]["code"]
    assert languages["unity-scene"]["role"] == "scene" and languages["unity-scene"]["files"] == 2
    assert languages["unity-prefab"]["role"] == "scene"
    assert languages["unity-asset"]["role"] == "data" and not languages["unity-asset"]["code"]
    assert languages["unity-assembly"]["role"] == "config"


def test_vfx_graph_files_are_data(tmp_path: Path) -> None:
    # Seen on keijiro/Smrvfx: a project of VFX Graphs and no scripts left them unlisted.
    files = {**UNITY, "Assets/VFX/Lines.vfx": "%YAML 1.1\n", "Assets/VFX/Op.vfxoperator": "x\n"}
    languages = {x["language"]: x for x in _survey(tmp_path, files)["languages"]}
    assert languages["vfx-graph"]["files"] == 2 and languages["vfx-graph"]["role"] == "data"


def test_units_come_from_project_assemblies_and_packages(tmp_path: Path) -> None:
    result = _survey(tmp_path)
    units = {(u["kind"], u["name"]): u for u in result["units"]}
    project = units[("unity-project", "Demo Game")]
    assert project["path"] == "." and project["detail"] == {
        "editor": "2022.3.20f1",
        "engine_modules": 1,
    }
    assert units[("unity-assembly", "Game.Core")]["detail"]["scope"] == "runtime"
    assert units[("unity-assembly", "Game.Core")]["path"] == "Assets/Scripts"
    assert units[("unity-assembly", "Game.Editor")]["detail"] == {
        "scope": "editor",
        "platforms": ["Editor"],
    }
    assert units[("unity-assembly", "Acme.Net")]["path"] == "Packages/com.acme.net/Runtime"
    assert units[("unity-package", "com.acme.net")]["detail"] == {
        "version": "0.3.0",
        "unity": "2021.3",
    }
    # Editor code under no .asmdef: the one loose Editor folder, not the one with an assembly.
    loose = [u for u in result["units"] if u["kind"] == "unity-editor-folder"]
    assert [u["path"] for u in loose] == ["Assets/Tools/Editor"]
    assert loose[0]["detail"]["assembly"] == "Assembly-CSharp-Editor"
    assert units[("unity-plugins", "Assets/Plugins")]["detail"] == {
        "assembly": "Assembly-CSharp-firstpass"
    }


def test_dependencies_between_assemblies_and_on_packages(tmp_path: Path) -> None:
    result = _survey(tmp_path)
    deps = {(d["unit"], d["on"], d["kind"]) for d in result["dependencies"]}
    assert ("Game.Core", "Acme.Net", "assembly") in deps, "a GUID: reference resolves to a name"
    assert ("Game.Core", "Unity.Addressables", "assembly") in deps
    assert ("Game.Editor", "Game.Core", "assembly") in deps
    assert ("Demo Game", "com.unity.addressables", "package") in deps
    assert ("Demo Game", "com.acme.shared", "local-package") in deps
    assert ("Demo Game", "com.acme.ui", "git-package") in deps
    assert ("Assets/Plugins", "libnative.so", "library") in deps
    assert not any("com.unity.modules" in on for _, on, _ in deps)
    line = next(d["line"] for d in result["dependencies"] if d["on"] == "com.unity.addressables")
    assert line == 3


def test_the_first_enabled_build_scene_is_the_start(tmp_path: Path) -> None:
    entries = _entries(_survey(tmp_path))
    first = entries["first-scene"]
    # The disabled scene is skipped, and the stale written path is corrected through the GUID.
    assert first["name"] == "Assets/Scenes/Boot.unity"
    assert first["path"] == "ProjectSettings/EditorBuildSettings.asset" and first["line"] == 8
    assert first["trigger_kind"] == "lifecycle"
    rest = entries["build-scenes"]
    assert rest["count"] == 1 and rest["trigger_kind"] == "event"


def test_code_entry_candidates_and_no_lifecycle_methods(tmp_path: Path) -> None:
    result = _survey(tmp_path)
    entries = _entries(result)
    assert entries["runtime-init"]["path"] == "Assets/Scripts/GameManager.cs"
    assert entries["runtime-init"]["trigger_kind"] == "lifecycle"
    menu = entries["editor-menu"]
    assert menu["path"] == "Assets/Scripts/Editor/BuildMenu.cs"
    assert menu["count"] == 2 and menu["trigger_kind"] == "person", "two menu items, one line"
    assert entries["editor-init"]["trigger_kind"] == "lifecycle"
    assert entries["custom-editor"]["trigger_kind"] == "person"
    assert entries["build-script"]["trigger_kind"] == "pipeline"
    assert entries["asset-import"]["path"] == "Assets/Tools/Editor/Fixer.cs"
    assert entries["asset-import"]["trigger_kind"] == "data"
    # Health.cs has only Awake and Update: every script has them, so it is not an entry.
    assert not any(e["path"] == "Assets/Scripts/Health.cs" for e in result["entry_points"])
    assert all(e["trigger"] and e["trigger_kind"] for e in result["entry_points"])


def test_asset_guids_resolve_to_paths_through_meta_files(tmp_path: Path) -> None:
    rows = {(r[0], r[1]): r for r in _survey(tmp_path)["references"]}
    boot = "Assets/Scenes/Boot.unity"
    assert rows[(boot, "Assets/Scripts/GameManager.cs")][3] == "path"  # m_Script
    assert rows[(boot, "Assets/Prefabs/Enemy.prefab")][3] == "path"  # prefab instance
    enemy = rows[("Assets/Prefabs/Enemy.prefab", "Assets/Scripts/Health.cs")]
    assert enemy[4] == 2, "two components, one reference with a count"
    # A ScriptableObject asset is data whose class is the script it names.
    assert ("Assets/Data/Sword.asset", "Assets/Scripts/ItemData.cs") in rows
    # An Addressables group table names its entries by GUID.
    group = "Assets/AddressableAssetsData/AssetGroups/Default.asset"
    assert (group, "Assets/Prefabs/Enemy.prefab") in rows
    # An engine built-in has no .meta in the source: no reference, and no crash.
    assert len([key for key in rows if key[0] == boot]) == 2
    # Assembly definitions: by GUID and by name.
    core = "Assets/Scripts/Game.Core.asmdef"
    assert (core, "Packages/com.acme.net/Runtime/Acme.Net.asmdef") in rows
    assert ("Assets/Scripts/Editor/Game.Editor.asmdef", core) in rows


def test_strings_in_scripts_resolve_to_assets_and_scenes(tmp_path: Path) -> None:
    rows = {(r[0], r[1]): r[3] for r in _survey(tmp_path)["references"]}
    manager = "Assets/Scripts/GameManager.cs"
    assert rows[(manager, "Assets/Resources/UI/Menu.prefab")] == "path"  # Resources.Load
    assert rows[(manager, "Assets/Scenes/Level1.unity")] == "name"  # LoadScene("Level1")
    assert rows[(manager, "Assets/Scenes/Boot.unity")] == "name"  # LoadScene(0): build index
    assert rows[(manager, "Assets/Prefabs/Enemy.prefab")] == "name"  # Addressables address
    assert rows[(manager, "Assets/Scripts/Health.cs")] == "name"  # a C# type, no import
    editor = "Assets/Scripts/Editor/BuildMenu.cs"
    assert rows[(editor, "Assets/Scripts/Health.cs")] == "name"  # typeof(Health)


def test_literals_that_tie_code_to_the_project(tmp_path: Path) -> None:
    literals = {(x["kind"], x["value"]) for x in _survey(tmp_path)["literals"]}
    assert {
        ("unity-resource", "UI/Menu"),
        ("unity-scene", "Level1"),
        ("unity-addressable", "enemy"),
        ("unity-player-pref", "highscore"),
        ("unity-message", "Tick"),
        ("unity-input-axis", "Jump"),
    } <= literals
    where = {x["path"] for x in _survey(tmp_path)["literals"] if x["value"] == "enemy"}
    assert len(where) == 2, "the address is collected at both ends: the script and the group table"


def test_a_project_one_folder_down(tmp_path: Path) -> None:
    nested = {f"Client/{name}": text for name, text in UNITY.items()}
    nested["server/main.go"] = "package main\n"
    result = _survey(tmp_path, nested)
    project = next(u for u in result["units"] if u["kind"] == "unity-project")
    assert project["path"] == "Client"
    assert _entries(result)["first-scene"]["name"] == "Client/Assets/Scenes/Boot.unity"
    assert not any(f.startswith(("Client/Library/", "Client/Builds/")) for f in result["files"])
    rows = {(r[0], r[1]) for r in result["references"]}
    manager = "Client/Assets/Scripts/GameManager.cs"
    assert (manager, "Client/Assets/Scenes/Boot.unity") in rows
    assert ("Client/Assets/Scenes/Boot.unity", manager) in rows
