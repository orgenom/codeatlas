# Field guide: Unreal Engine

True of every Unreal project (assumed: UE 4.26 to 5.5 layout and macros, written from memory, not checked against current docs), and not something the survey can decide for you.

## How an Unreal game is put together

- **The project is the folder holding the `.uproject`**, with `Source/` (C++), `Content/` (assets), `Config/` (ini) and `Plugins/`. The `.uproject` is JSON: engine version (`EngineAssociation`), its modules with `Type` (Runtime, Editor, ...) and `LoadingPhase`, and the plugins it enables. `Binaries`, `Intermediate`, `Saved`, `DerivedDataCache` and `.vs` are rebuilt and left out.
- **Modules are the build units.** Each `Source/<Module>/<Module>.Build.cs` is one `unreal-module`. `PublicDependencyModuleNames` and `PrivateDependencyModuleNames` are its real, enforced dependencies (public ones pass on to dependents): the survey lists them, `module` when the target is in the source and `engine-module` when not. A `.uplugin` under `Plugins/` is an `unreal-plugin` with its own modules and `Content`. Each `*.Target.cs` is an `unreal-target`: what gets built (Game, Editor, Server, Client). One entity per module, not per file.
- **`Public/` vs `Private/`.** Headers in `Public/` are what other modules may include. `Private/` is the module's own. `MYGAME_API` on a class or function (module name in capitals) exports it from the module's library: an unmarked type cannot be linked from another module.
- **Reflection macros.** `UCLASS`, `USTRUCT`, `UENUM`, `UINTERFACE`, `UFUNCTION`, `UPROPERTY` feed a generated `X.generated.h` (not in the source, never a reference) and make the type reachable by name: `/Script/<Module>.<Class>` with the `A`/`U`/`F` prefix dropped. `BlueprintCallable`, `BlueprintImplementableEvent` and `BlueprintNativeEvent` mark the C++/Blueprint boundary.
- **Blueprint logic is invisible to the survey.** `.uasset` and `.umap` are binary: counted (`unreal-asset`, `unreal-map`), never read. Whole features may live there. Reason from what text shows: class and asset paths in ini files, the C++ base classes with `Blueprintable`/`BlueprintImplementableEvent` (a Blueprint child implements them), `/Game/...` paths in C++, and names: `BP_` Blueprint class, `WBP_` widget, `DT_` data table, `DA_` data asset, `GA_`/`GE_` ability and effect, `IA_`/`IMC_` input action and mapping context, `L_`/`M_` often maps and materials. Say in the atlas that Blueprint behaviour was not read.

## Entry points

- **The config says where the game starts**: in `Config/DefaultEngine.ini`, `GameDefaultMap` (`default-map`), `GameInstanceClass` (`game-instance`) and `GlobalDefaultGameMode` (`game-mode`). Each entry's `detail` is the header or asset the value resolves to. A value with no `detail` is an engine class or missing. A map may override the game mode in its World Settings (binary, unseen). `EditorStartupMap` is editor-only: `minor-entry`.
- `primary-game-module` (`IMPLEMENT_PRIMARY_GAME_MODULE`) and `engine-module` (`IMPLEMENT_MODULE`, with `StartupModule`/`ShutdownModule`) are module lifecycle. Most `StartupModule` bodies are empty or register things: open before drawing.
- `subsystem` (`UGameInstanceSubsystem`, `UWorldSubsystem`, `ULocalPlayerSubsystem`, `UEngineSubsystem`, `UEditorSubsystem`): the engine creates it with its owner, no code constructs it. Usually the service hubs: reached with `GetSubsystem<T>()`.
- `console-command` (`UFUNCTION(Exec)`, `FAutoConsoleCommand`) starts with a person. `net-rpc` (`Server`, `Client`, `NetMulticast`) starts on another machine: `ServerX` runs on the server when a client calls it. `commandlet` runs from a build machine.
- `BeginPlay`, `Tick`, constructors and `SetupPlayerInputComponent` are engine callbacks on nearly every actor. They are not entry points: a flow passes through them.

## Story skeleton

Launch (the target's executable) -> engine loads modules by `LoadingPhase` (`StartupModule` each) -> `GameInstance::Init` and its subsystems -> default map loads -> the `GameMode` spawns `PlayerController`, default pawn, `PlayerState`, `GameState`, HUD -> `BeginPlay` on actors -> tick (input, `Tick`, timers, replication) -> travel (`OpenLevel`, `ServerTravel`: world destroyed, game instance survives) -> shutdown (`EndPlay`, `GameInstance::Shutdown`, `ShutdownModule`).

## Links, and the ones a regex cannot see

- Seen: quoted includes (cpp pack), Build.cs and descriptor module names, `/Game/...` and `/<Plugin>/...` asset paths in C++ and ini (hard and soft references look the same: `FSoftObjectPath`, `ConstructorHelpers`, `LoadObject`), `/Script/Module.Class`, `OpenLevel("Name")`, reflected and exported type names (`basis: name`: a forward declaration with no include is still a link).
- Not seen: everything set in the editor. `UPROPERTY(EditAnywhere)` and `TSubclassOf` fields get their values in a Blueprint or map; delegates (`AddDynamic`, `BlueprintAssignable`) are bound at run time: write them as `notifies`; `GetWorld()->SpawnActor`, `Cast<T>`, interfaces, `FindObject` by built string; `UPROPERTY(Config)` reads ini by reflection.
- **Gameplay Ability System**: abilities (`UGameplayAbility`), effects and cues are mostly Blueprint assets granted through an `AbilitySystemComponent`; attributes live in a C++ `UAttributeSet`. The glue is gameplay tags (collected as `unreal-gameplay-tag` literals from C++ and ini). **Enhanced Input**: `IA_`/`IMC_` assets hold keys and actions; C++ shows only `BindAction(Action, ETriggerEvent::..., this, &Class::Handler)`, with the action held in a `UPROPERTY` set in the editor.

## Traps

- Build.cs and Target.cs are C#, counted as `csharp`, but not a .NET project. A root `.sln` or `.csproj` is generated: prefer the `unreal-*` units.
- Conditional dependencies (`if (Target.bBuildEditor)`) are listed like the rest. Editor modules and Editor targets never ship: keep them out of runtime flows.
- Assets stored as Git LFS pointers, renamed assets left behind as redirectors, and paths built at run time resolve to nothing or to the wrong file.
- Marketplace plugins and `ThirdParty/` folders are not the project's own: add them to `ignore` or draw one outside box.
