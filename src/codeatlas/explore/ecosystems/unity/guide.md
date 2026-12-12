# Field guide: Unity

True of every Unity project (assumed: Unity 2019.4 to Unity 6, text-serialised assets, C# scripts), and not something the survey can decide for you.

## How a Unity game is put together

- **The project is the folder holding `Assets/`, `Packages/` and `ProjectSettings/`.** `ProjectVersion.txt` names the editor version. `Library/`, `Temp/`, `Logs/`, `UserSettings/` and build folders are rebuilt by the editor and left out.
- **Structure lives in assets, not in code.** A `.unity` scene and a `.prefab` are YAML lists of objects with components. A component that is a script reads `m_Script: {fileID: 11500000, guid: ...}`. The GUID is in the script's `.meta` file. The survey reads every `.meta`, leaves them out of the counts, and resolves each `guid:` to a path, so "this scene uses this script, prefab or material" is an exact reference in `refs`.
- **Scripts are components.** A class deriving `MonoBehaviour` does nothing until a scene or prefab holds it. Who creates it, and with which field values, is in the asset: open the scene before saying what a script is wired to.
- **ScriptableObjects are data with a class.** A `.asset` whose `m_Script` names a `ScriptableObject` class is a configuration or content record (items, levels, tuning). Its reference to the script is in `refs`. Treat the folder of assets as a data store and the class as its schema.
- **Assemblies are the build units.** Each `.asmdef` compiles its folder into one assembly and lists the assemblies it may use (by name or `GUID:`). Scripts under no `.asmdef` go to `Assembly-CSharp`, any folder named `Editor` to `Assembly-CSharp-Editor` (never in a player build), `Assets/Plugins` to the first-pass assembly. The survey gives each as a unit with a `scope` of `runtime`, `editor` or `tests`.
- **Packages.** `Packages/manifest.json` lists registry, git and `file:` packages. A folder in `Packages/` with a `package.json` is an embedded package: source that belongs to this repository. Registry packages are not in the source, so GUIDs that point into them resolve to nothing.

## Entry points

- **`first-scene` is the real start**: the first enabled row of `ProjectSettings/EditorBuildSettings.asset`. Trace the scripts on its root objects. `build-scenes` are the other scenes a player can reach.
- `Awake`, `OnEnable`, `Start`, `Update`, `FixedUpdate`, `LateUpdate`, `OnDestroy` are engine messages on nearly every script. They are not entry points. A flow passes through them: "each frame, the engine calls `Update`".
- `runtime-init` (`[RuntimeInitializeOnLoadMethod]`) runs with no scene object. It is often a hidden bootstrap that creates the service objects: check it before the first scene.
- `editor-init`, `editor-menu`, `custom-editor`, `asset-import` and `build-script` start in the editor or on a build machine (`-executeMethod Class.Method` in CI files). Unless the tooling is the product, tag them `minor-entry`.

## Story skeleton

Boot (engine starts, `runtime-init` methods before the scene) -> first scene loads -> its scripts wake (`Awake`, `OnEnable`, then `Start`; a bootstrap marks services `DontDestroyOnLoad`) -> update loop (`Update` per frame, `FixedUpdate` per physics step, input and UI events, coroutines) -> scene change (`SceneManager.LoadScene`, old objects destroyed, survivors carry state) -> quit (`OnApplicationQuit`, `OnDestroy`, saves written).

## Links, and the ones a regex cannot see

- Seen: asset GUIDs, `Resources.Load("path")`, `SceneManager.LoadScene("name" or index)`, Addressables addresses through the group tables, assembly references, C# type names (`basis: name`, open one before relying on it).
- Not seen: **fields wired in the inspector**. A `public` or `[SerializeField]` field holds a reference stored in the scene by `fileID`, and `UnityEvent` (a button's `onClick`) stores target and method name in the asset: search the scene for `m_MethodName`. Also `GetComponent<T>()`, `FindObjectOfType<T>()`, `SendMessage("Name")` and `Invoke("Name")` (collected as `unity-message` literals), strings built at run time, `AssetReference` fields, Addressables labels, and DI containers (Zenject, VContainer) whose bindings live in installer scripts.
- **DOTS/ECS**: systems (`ISystem`, `SystemBase`) are created and run by the world with no scene object and no caller. Order is set by `[UpdateInGroup]`, `[UpdateBefore]` and `[UpdateAfter]`. Components are plain structs, authoring scripts with a `Baker` turn scene objects into entities at build time. Map a system to the component types it queries: those are its links. Only `ICustomBootstrap` is listed as an entry.

## Traps

- Scenes and assets over 512 KB are listed but not read, so their references are missing. Assets saved as binary (`Force Text` off) cannot be read at all: say so in the atlas.
- Generated `*.csproj` and `*.sln` at the project root are editor output, and an embedded package's `package.json` also shows as a `node-package`. Prefer the `unity-assembly` and `unity-package` units over `dotnet-project` and `node-package`.
- Do not make an entity per script or per prefab. Group by assembly and folder, and name the managers, the bootstrap and the few scenes that matter.
- Third-party code in `Assets/Plugins` and asset-store folders is large and not the project's own: add it to `ignore` or draw it as one outside box.
- `Editor` code and test assemblies never ship. Keep them out of runtime flows.
