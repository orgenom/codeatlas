"""The unreal pack: descriptors, modules, targets, config start keys and asset paths."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems
from codeatlas.explore.survey import survey_source

BINARY = "\x00\x01binary asset\x00"

UPROJECT = """{
	"FileVersion": 3,
	"EngineAssociation": "5.4",
	"Modules": [
		{ "Name": "MyGame", "Type": "Runtime", "LoadingPhase": "Default" },
		{ "Name": "MyGameCore", "Type": "Runtime", "LoadingPhase": "PreDefault" }
	],
	"Plugins": [
		{ "Name": "Loot", "Enabled": true },
		{ "Name": "GameplayAbilities", "Enabled": true },
		{ "Name": "OldThing", "Enabled": false }
	]
}
"""

UPLUGIN = """{
	"FileVersion": 3,
	"VersionName": "1.2",
	"FriendlyName": "Loot Tables",
	"CanContainContent": true,
	"Modules": [
		{ "Name": "Loot", "Type": "Runtime", "LoadingPhase": "PostEngineInit" }
	]
}
"""

GAME_BUILD = """using UnrealBuildTool;

public class MyGame : ModuleRules
{
	public MyGame(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new string[] {
			"Core", "CoreUObject", "Engine",
			"MyGameCore" // "Commented"
		});
		PrivateDependencyModuleNames.AddRange(new string[] { "Loot", "EnhancedInput" });
		if (Target.bBuildEditor) { PrivateDependencyModuleNames.Add("UnrealEd"); }
	}
}
"""

CORE_BUILD = """using UnrealBuildTool;

public class MyGameCore : ModuleRules
{
	public MyGameCore(ReadOnlyTargetRules Target) : base(Target)
	{
		PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject" });
	}
}
"""

LOOT_BUILD = """using UnrealBuildTool;

public class Loot : ModuleRules
{
	public Loot(ReadOnlyTargetRules Target) : base(Target)
	{
		PublicDependencyModuleNames.AddRange(new string[] { "Core", "MyGameCore" });
	}
}
"""

GAME_TARGET = """using UnrealBuildTool;

public class MyGameTarget : TargetRules
{
	public MyGameTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Game;
		ExtraModuleNames.AddRange(new string[] { "MyGame" });
	}
}
"""

EDITOR_TARGET = GAME_TARGET.replace("MyGameTarget", "MyGameEditorTarget").replace(
    "TargetType.Game", "TargetType.Editor"
)

GAME_CPP = """#include "MyGame.h"
#include "Modules/ModuleManager.h"

IMPLEMENT_PRIMARY_GAME_MODULE(FDefaultGameModuleImpl, MyGame, "MyGame");
"""

CORE_CPP = """#include "Modules/ModuleManager.h"

class FMyGameCoreModule : public IModuleInterface
{
public:
	virtual void StartupModule() override {}
	virtual void ShutdownModule() override {}
};

IMPLEMENT_MODULE(FMyGameCoreModule, MyGameCore)
"""

LOOT_CPP = """#include "Modules/ModuleManager.h"

IMPLEMENT_MODULE(FDefaultModuleImpl, Loot)
"""

HERO_H = """#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Character.h"
#include "Hero.generated.h"

struct FItem;

UCLASS(Blueprintable)
class MYGAME_API AHero : public ACharacter
{
	GENERATED_BODY()

public:
	UFUNCTION(BlueprintCallable, Category = "Server")
	void Heal(float Amount);

	UFUNCTION(Server, Reliable)
	void ServerFire();

	UFUNCTION(NetMulticast, Unreliable)
	void MulticastHit();

	UFUNCTION(Exec)
	void GiveAll();

	virtual void BeginPlay() override;
	virtual void Tick(float DeltaSeconds) override;

	void Pick(const FItem& Item);
};
"""

HERO_CPP = """#include "Hero.h"
#include "Inventory.h"
#include "Kismet/GameplayStatics.h"

static TAutoConsoleVariable<int32> CVarGodMode(TEXT("mygame.GodMode"), 0, TEXT("No damage."));

void AHero::BeginPlay()
{
	Super::BeginPlay();
	static ConstructorHelpers::FClassFinder<UUserWidget> Hud(TEXT("/Game/UI/WBP_Hud"));
	FSoftObjectPath Table(TEXT("/Loot/Tables/DT_Loot.DT_Loot"));
	FSoftClassPath Mode(TEXT("/Script/MyGame.HeroGameMode"));
	FGameplayTag Stunned = FGameplayTag::RequestGameplayTag(FName("State.Stunned"));
	FString Missing = TEXT("/Game/Nowhere/Nothing");
	FString Url = TEXT("https://example.com/Game/Maps");
	int32 Lives = 0;
	GConfig->GetInt(TEXT("/Script/MyGame.Hero"), TEXT("StartingLives"), Lives, GGameIni);
}

void AHero::GiveAll()
{
	UGameplayStatics::OpenLevel(this, FName("Arena"));
	GetWorld()->ServerTravel(TEXT("/Game/Maps/Menu?listen"));
}
"""

MODE_H = """#pragma once

#include "GameFramework/GameModeBase.h"
#include "HeroGameMode.generated.h"

class AHero;

UCLASS()
class MYGAME_API AHeroGameMode : public AGameModeBase
{
	GENERATED_BODY()

	TSubclassOf<AHero> HeroClass;
};
"""

INSTANCE_H = """#pragma once

#include "Engine/GameInstance.h"
#include "HeroGameInstance.generated.h"

UCLASS()
class UHeroGameInstance : public UGameInstance
{
	GENERATED_BODY()
};
"""

SUBSYSTEM_H = """#pragma once

#include "Subsystems/GameInstanceSubsystem.h"
#include "ScoreSubsystem.generated.h"

UCLASS()
class MYGAME_API UScoreSubsystem : public UGameInstanceSubsystem
{
	GENERATED_BODY()
public:
	virtual void Initialize(FSubsystemCollectionBase& Collection) override;
};
"""

INVENTORY_H = """#pragma once

#include "Inventory.generated.h"

USTRUCT(BlueprintType)
struct FItem
{
	GENERATED_BODY()
};

UENUM(BlueprintType)
enum class ERarity : uint8
{
	Common,
	Rare,
};
"""

ENGINE_INI = """[/Script/EngineSettings.GameMapsSettings]
GameDefaultMap=/Game/Maps/Menu.Menu
EditorStartupMap=/Game/Maps/Arena.Arena
GameInstanceClass=/Script/MyGame.HeroGameInstance
GlobalDefaultGameMode=/Game/Blueprints/BP_HeroGameMode.BP_HeroGameMode_C

[/Script/Engine.Engine]
+ActiveGameNameRedirects=(OldGameName="/Script/TP_Blank",NewGameName="/Script/MyGame")
"""

GAME_INI = """[/Script/GameplayTags.GameplayTagsSettings]
+GameplayTagList=(Tag="State.Stunned",DevComment="")

[/Script/Engine.AssetManagerSettings]
+PrimaryAssetTypesToScan=(PrimaryAssetType="Map",Directories=((Path="/Game/Maps")))
"""

UNREAL: dict[str, str] = {
    "MyGame.uproject": UPROJECT,
    "Config/DefaultEngine.ini": ENGINE_INI,
    "Config/DefaultGame.ini": GAME_INI,
    "Source/MyGame.Target.cs": GAME_TARGET,
    "Source/MyGameEditor.Target.cs": EDITOR_TARGET,
    "Source/MyGame/MyGame.Build.cs": GAME_BUILD,
    "Source/MyGame/Public/MyGame.h": '#pragma once\n#include "CoreMinimal.h"\n',
    "Source/MyGame/Public/Hero.h": HERO_H,
    "Source/MyGame/Public/HeroGameMode.h": MODE_H,
    "Source/MyGame/Public/HeroGameInstance.h": INSTANCE_H,
    "Source/MyGame/Public/ScoreSubsystem.h": SUBSYSTEM_H,
    "Source/MyGame/Private/MyGame.cpp": GAME_CPP,
    "Source/MyGame/Private/Hero.cpp": HERO_CPP,
    "Source/MyGame/Private/Saved/SaveSlot.cpp": '#include "Hero.h"\n',
    "Source/MyGameCore/MyGameCore.Build.cs": CORE_BUILD,
    "Source/MyGameCore/Public/Inventory.h": INVENTORY_H,
    "Source/MyGameCore/Private/MyGameCoreModule.cpp": CORE_CPP,
    "Plugins/Loot/Loot.uplugin": UPLUGIN,
    "Plugins/Loot/Source/Loot/Loot.Build.cs": LOOT_BUILD,
    "Plugins/Loot/Source/Loot/Private/LootModule.cpp": LOOT_CPP,
    "Plugins/Loot/Content/Tables/DT_Loot.uasset": BINARY,
    "Plugins/Loot/Intermediate/Build/Loot.generated.h": "// generated\n",
    "Content/Maps/Menu.umap": BINARY,
    "Content/Maps/Arena.umap": BINARY,
    "Content/Blueprints/BP_HeroGameMode.uasset": BINARY,
    "Content/UI/WBP_Hud.uasset": BINARY,
    "Binaries/Win64/MyGame.dll.txt": "built\n",
    "Intermediate/Build/Win64/Hero.generated.h": "// generated\n",
    "Saved/Config/Editor.ini": "[Section]\n",
    "DerivedDataCache/cache.ddc": "x\n",
    ".vs/settings.json": "{}\n",
}


def _tree_of(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _survey(tmp_path: Path, files: dict[str, str] | None = None) -> dict[str, Any]:
    return survey_source("u", _tree_of(tmp_path, files or UNREAL))


def _units(result: dict[str, Any], kind: str) -> dict[str, dict[str, Any]]:
    return {u["name"]: u for u in result["units"] if u["kind"] == kind}


def _entries(result: dict[str, Any], what: str) -> list[dict[str, Any]]:
    return [e for e in result["entry_points"] if e["what"] == what]


def _refs(result: dict[str, Any]) -> dict[tuple[str, str], str]:
    return {(row[0], row[1]): row[3] for row in result["references"]}


def _literals(result: dict[str, Any], kind: str) -> set[str]:
    return {x["value"] for x in result["literals"] if x["kind"] == kind}


def test_pack_loads_and_requires_cpp_only() -> None:
    pack = ecosystems()["unreal"]
    assert pack.requires == ["cpp"]
    assert pack.markers == ["*.uproject", "*.uplugin"]
    assert pack.guide is not None and len(pack.guide.read_text().splitlines()) <= 45


def test_switched_on_by_a_descriptor_only(tmp_path: Path) -> None:
    on = _survey(tmp_path / "on")
    assert {"unreal", "cpp"} <= {e["name"] for e in on["ecosystems"]}
    plain = {k: v for k, v in UNREAL.items() if not k.endswith((".uproject", ".uplugin"))}
    off = _survey(tmp_path / "off", plain)
    assert "unreal" not in {e["name"] for e in off["ecosystems"]}
    assert not [u for u in off["units"] if u["kind"].startswith("unreal-")]
    assert not _entries(off, "primary-game-module") and not _entries(off, "default-map")


def test_a_plugin_only_repository_switches_it_on(tmp_path: Path) -> None:
    files = {
        "Loot.uplugin": UPLUGIN,
        "Source/Loot/Loot.Build.cs": LOOT_BUILD,
        "Source/Loot/Private/LootModule.cpp": LOOT_CPP
        + 'FSoftObjectPath T(TEXT("/Loot/Tables/DT_Loot.DT_Loot"));\n',
        "Content/Tables/DT_Loot.uasset": BINARY,
    }
    result = _survey(tmp_path, files)
    assert "unreal" in {e["name"] for e in result["ecosystems"]}
    plugin = _units(result, "unreal-plugin")["Loot"]
    assert plugin["path"] == "." and plugin["detail"]["version"] == "1.2"
    assert _units(result, "unreal-module")["Loot"]["detail"]["loading_phase"] == "PostEngineInit"
    # The plugin's own mount point is its name.
    assert ("Source/Loot/Private/LootModule.cpp", "Content/Tables/DT_Loot.uasset") in _refs(result)


def test_project_plugin_module_and_target_units(tmp_path: Path) -> None:
    result = _survey(tmp_path)
    project = _units(result, "unreal-project")["MyGame"]
    assert project["path"] == "." and project["manifest"] == "MyGame.uproject"
    assert project["detail"]["engine"] == "5.4"
    assert project["detail"]["modules"][1] == {
        "name": "MyGameCore",
        "type": "Runtime",
        "phase": "PreDefault",
    }
    assert project["detail"]["content"] == {"assets": 2, "maps": 2}

    plugin = _units(result, "unreal-plugin")["Loot"]
    assert plugin["path"] == "Plugins/Loot" and plugin["detail"]["title"] == "Loot Tables"
    assert plugin["detail"]["content"] == {"assets": 1, "maps": 0}

    modules = _units(result, "unreal-module")
    assert set(modules) == {"MyGame", "MyGameCore", "Loot"}
    game = modules["MyGame"]
    assert game["path"] == "Source/MyGame" and game["manifest"] == "Source/MyGame/MyGame.Build.cs"
    assert game["detail"]["api_macro"] == "MYGAME_API"
    assert game["detail"]["public"] == 5 and game["detail"]["private"] == 3
    assert game["detail"]["owner"] == "MyGame" and game["detail"]["loading_phase"] == "Default"
    assert game["detail"]["public_deps"] == ["Core", "CoreUObject", "Engine", "MyGameCore"]
    assert game["detail"]["private_deps"] == ["Loot", "EnhancedInput", "UnrealEd"]
    assert modules["Loot"]["detail"]["owner"] == "Loot"
    assert modules["Loot"]["path"] == "Plugins/Loot/Source/Loot"

    targets = _units(result, "unreal-target")
    assert {name: t["detail"]["type"] for name, t in targets.items()} == {
        "MyGame": "Game",
        "MyGameEditor": "Editor",
    }
    assert targets["MyGameEditor"]["manifest"] == "Source/MyGameEditor.Target.cs"


def test_build_scripts_are_not_a_dotnet_project(tmp_path: Path) -> None:
    result = _survey(tmp_path)
    assert not [u for u in result["units"] if u["kind"] == "dotnet-project"]
    assert not [e for e in result["entry_points"] if e["path"].endswith(".cs")]


def test_module_dependencies(tmp_path: Path) -> None:
    result = _survey(tmp_path)
    deps = {(d["unit"], d["on"]): d for d in result["dependencies"]}
    assert deps[("MyGame", "MyGameCore")]["kind"] == "module"
    assert deps[("MyGame", "MyGameCore")]["path"] == "Source/MyGame/MyGame.Build.cs"
    assert deps[("MyGame", "MyGameCore")]["line"] == 10
    assert deps[("MyGame", "MyGameCore")]["detail"].startswith("public")
    assert deps[("MyGame", "Loot")]["kind"] == "module"
    assert deps[("MyGame", "Loot")]["detail"].startswith("private")
    assert deps[("MyGame", "Engine")]["kind"] == "engine-module"
    assert deps[("MyGame", "UnrealEd")]["line"] == 13
    assert ("MyGame", "Commented") not in deps
    assert deps[("Loot", "MyGameCore")]["kind"] == "module"
    # The project descriptor: its modules and its enabled plugins.
    assert deps[("MyGame", "GameplayAbilities")]["kind"] == "engine-plugin"
    assert ("MyGame", "OldThing") not in deps
    plugin = [
        d for d in result["dependencies"] if d["path"] == "MyGame.uproject" and d["on"] == "Loot"
    ]
    assert [d["kind"] for d in plugin] == ["plugin"]
    target = [d for d in result["dependencies"] if d["path"] == "Source/MyGameEditor.Target.cs"]
    assert [(d["unit"], d["on"], d["kind"]) for d in target] == [
        ("MyGameEditor", "MyGame", "module")
    ]


def test_lifecycle_entries(tmp_path: Path) -> None:
    result = _survey(tmp_path)
    (primary,) = _entries(result, "primary-game-module")
    assert primary["name"] == "MyGame" and primary["path"] == "Source/MyGame/Private/MyGame.cpp"
    assert primary["trigger_kind"] == "lifecycle"
    loaded = {e["name"]: e for e in _entries(result, "engine-module")}
    assert set(loaded) == {"MyGameCore", "Loot"}
    assert (
        loaded["MyGameCore"]["line"] == 10 and loaded["MyGameCore"]["trigger_kind"] == "lifecycle"
    )
    (subsystem,) = _entries(result, "subsystem")
    assert subsystem["name"] == "UScoreSubsystem" and subsystem["trigger_kind"] == "lifecycle"


def test_console_commands_and_rpcs_fold_per_file(tmp_path: Path) -> None:
    result = _survey(tmp_path)
    (command,) = _entries(result, "console-command")
    assert command["path"] == "Source/MyGame/Public/Hero.h" and command["trigger_kind"] == "person"
    (rpc,) = _entries(result, "net-rpc")
    # `Category = "Server"` on a BlueprintCallable is not an RPC: two, not three.
    assert rpc["count"] == 2 and rpc["line"] == 18 and rpc["trigger_kind"] == "event"
    whats = {e["what"] for e in result["entry_points"]}
    assert "program" not in whats  # BeginPlay and Tick are not entries either
    assert len([e for e in result["entry_points"] if e["path"].endswith("Hero.h")]) == 2


def test_config_says_where_the_game_starts(tmp_path: Path) -> None:
    result = _survey(tmp_path)
    ini = "Config/DefaultEngine.ini"
    (first,) = _entries(result, "default-map")
    assert first["name"] == "GameDefaultMap=/Game/Maps/Menu.Menu"
    assert first["detail"] == "Content/Maps/Menu.umap"
    assert (first["path"], first["line"], first["trigger_kind"]) == (ini, 2, "lifecycle")
    (editor,) = _entries(result, "editor-startup-map")
    assert editor["detail"] == "Content/Maps/Arena.umap"
    (instance,) = _entries(result, "game-instance")
    assert instance["name"] == "GameInstanceClass=/Script/MyGame.HeroGameInstance"
    assert instance["detail"] == "Source/MyGame/Public/HeroGameInstance.h"
    (mode,) = _entries(result, "game-mode")
    # A Blueprint game mode: the class path resolves to the binary asset, which is never read.
    assert mode["name"].endswith("BP_HeroGameMode_C")
    assert mode["detail"] == "Content/Blueprints/BP_HeroGameMode.uasset"


def test_references_resolve_to_paths(tmp_path: Path) -> None:
    refs = _refs(_survey(tmp_path))
    hero, ini = "Source/MyGame/Private/Hero.cpp", "Config/DefaultEngine.ini"
    # Asset paths, hard and soft, through the project's and the plugin's mount points.
    assert refs[(hero, "Content/UI/WBP_Hud.uasset")] == "path"
    assert refs[(hero, "Plugins/Loot/Content/Tables/DT_Loot.uasset")] == "path"
    assert refs[(hero, "Content/Maps/Menu.umap")] == "path"  # travel URL, `?listen` cut off
    assert refs[(hero, "Content/Maps/Arena.umap")] == "name"  # OpenLevel by short name
    assert (
        refs[(hero, "Source/MyGame/Public/HeroGameMode.h")] == "name"
    )  # /Script/MyGame.HeroGameMode
    # Config.
    assert refs[(ini, "Content/Maps/Menu.umap")] == "path"
    assert refs[(ini, "Content/Blueprints/BP_HeroGameMode.uasset")] == "path"
    assert refs[(ini, "Source/MyGame/Public/HeroGameInstance.h")] == "name"
    # A folder path gives the assets below it.
    assert ("Config/DefaultGame.ini", "Content/Maps/Arena.umap") in refs
    # Build scripts and descriptors name modules and plugins.
    assert (
        refs[("Source/MyGame/MyGame.Build.cs", "Source/MyGameCore/MyGameCore.Build.cs")] == "name"
    )
    assert (
        refs[("Source/MyGame/MyGame.Build.cs", "Plugins/Loot/Source/Loot/Loot.Build.cs")] == "name"
    )
    assert refs[("Source/MyGame.Target.cs", "Source/MyGame/MyGame.Build.cs")] == "name"
    assert refs[("MyGame.uproject", "Source/MyGame/MyGame.Build.cs")] == "name"
    assert refs[("MyGame.uproject", "Plugins/Loot/Loot.uplugin")] == "name"
    assert refs[("Plugins/Loot/Loot.uplugin", "Plugins/Loot/Source/Loot/Loot.Build.cs")] == "name"
    # Includes are the cpp pack's, counted once.
    row = next(
        r
        for r in _survey(tmp_path)["references"]
        if r[:2] == [hero, "Source/MyGameCore/Public/Inventory.h"]
    )
    assert row[3] == "path"


def test_reflected_types_are_usable_by_name(tmp_path: Path) -> None:
    refs = _refs(_survey(tmp_path))
    # Forward declarations with no include: the name is the only link.
    assert refs[("Source/MyGame/Public/HeroGameMode.h", "Source/MyGame/Public/Hero.h")] == "name"
    assert refs[("Source/MyGame/Public/Hero.h", "Source/MyGameCore/Public/Inventory.h")] == "name"


def test_generated_headers_and_unknown_paths_are_not_references(tmp_path: Path) -> None:
    result = _survey(tmp_path)
    targets = {row[1] for row in result["references"]}
    assert not [t for t in targets if "generated" in t or "Intermediate" in t]
    assert not [t for t in targets if "Nowhere" in t]
    assert all(t in result["files"] or t.endswith((".uasset", ".umap")) for t in targets)


def test_literals(tmp_path: Path) -> None:
    result = _survey(tmp_path)
    assert _literals(result, "unreal-asset-path") == {
        "/Game/UI/WBP_Hud",
        "/Game/Nowhere/Nothing",
        "/Game/Maps/Menu",
    }
    assert _literals(result, "unreal-class-path") == {"MyGame.HeroGameMode", "MyGame.Hero"}
    assert _literals(result, "unreal-level") == {"Arena"}
    assert _literals(result, "unreal-console") == {"mygame.GodMode"}
    assert _literals(result, "config-key") == {"StartingLives"}
    assert [x["role"] for x in result["literals"] if x["kind"] == "config-key"] == ["consumer"]
    tags = [x for x in result["literals"] if x["kind"] == "unreal-gameplay-tag"]
    assert {(x["value"], x["path"]) for x in tags} == {
        ("State.Stunned", "Source/MyGame/Private/Hero.cpp"),
        ("State.Stunned", "Config/DefaultGame.ini"),
    }


def test_binary_assets_are_counted_and_never_read(tmp_path: Path) -> None:
    result = _survey(tmp_path)
    languages = {row["language"]: row for row in result["languages"]}
    assert (languages["unreal-asset"]["files"], languages["unreal-asset"]["role"]) == (3, "data")
    assert (languages["unreal-map"]["files"], languages["unreal-map"]["role"]) == (2, "scene")
    assert languages["unreal-asset"]["loc"] == 0 and not languages["unreal-map"]["code"]
    assert languages["ini"]["role"] == "config" and languages["unreal-project"]["role"] == "config"
    assert "Content/Maps/Menu.umap" not in result["files"]  # no line count: it was not read
    assert not [row for row in result["references"] if row[0].endswith((".uasset", ".umap"))]


def test_generated_folders_are_ignored_and_reported(tmp_path: Path) -> None:
    result = _survey(tmp_path)
    listed = set(result["files"])
    assert not [
        p
        for p in listed
        if p.startswith(("Binaries/", "Intermediate/", "Saved/", "DerivedDataCache/", ".vs/"))
    ]
    assert "Plugins/Loot/Intermediate/Build/Loot.generated.h" not in listed
    assert "Source/MyGame/Private/Saved/SaveSlot.cpp" in listed  # a source folder named Saved stays
    rules = {(d["rule"], d["path"]) for d in result["ignored"]}
    assert {
        ("unreal pack", g)
        for g in (
            "Binaries/**",
            "Intermediate/**",
            "Saved/**",
            "DerivedDataCache/**",
            "Plugins/*/Intermediate/**",
        )
    } <= rules


def test_a_project_in_a_subfolder(tmp_path: Path) -> None:
    result = _survey(tmp_path, {f"Game/{k}": v for k, v in UNREAL.items()})
    assert _units(result, "unreal-project")["MyGame"]["path"] == "Game"
    assert "Game/Intermediate/Build/Win64/Hero.generated.h" not in result["files"]
    (first,) = _entries(result, "default-map")
    assert first["detail"] == "Game/Content/Maps/Menu.umap"
    assert (
        "Game/Source/MyGame/Private/Hero.cpp",
        "Game/Plugins/Loot/Content/Tables/DT_Loot.uasset",
    ) in _refs(result)
