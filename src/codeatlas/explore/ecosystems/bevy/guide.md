# Field guide: Bevy

For Bevy 0.11 or later (`add_systems(Schedule, systems)`, `add_plugins`). On when a `Cargo.toml` names `bevy`. Read the Rust guide first. A unit whose `tech` lists `bevy` is a Bevy crate, and `detail.bevy_plugins` names its plugins (folded into the crate's unit: `detail.also` says `bevy-game`).

## How a Bevy game is put together

- **The App is the composition root.** `App::new().add_plugins(DefaultPlugins).add_plugins(MyPlugin).add_systems(Update, tick).run()` is the whole program. The survey lists it as `game-app`. Nothing runs that is not added here or by a plugin added here.
- **Plugins are the modules.** `impl Plugin for X { fn build(&self, app: &mut App) }` adds that feature's systems, resources and events. Follow the tree: App -> plugin -> the plugins it adds. One entity per plugin (or per group of them) is usually the right size.
- **ECS splits data from behaviour.** Components (`#[derive(Component)]`) are data on entities. Resources (`#[derive(Resource)]`) are global singletons. Systems are plain functions whose arguments say what they read and write: `Query<&mut Transform, With<Player>>`, `Res<Time>`, `ResMut<Score>`, `Commands`.
- **Schedules say when.** `Startup` runs once. `Update` runs every frame. `FixedUpdate` runs on a fixed step. `OnEnter(State::X)` and `OnExit` run on state changes. `.run_if(in_state(...))`, `.before()`, `.after()`, `.chain()` and system sets order and gate systems.
- **States are the game's modes.** `#[derive(States)]` with `init_state` (menu, playing, paused) decides which systems are live. They are the best top-level grouping after plugins.
- **Assets are loaded by path.** `asset_server.load("sprites/x.png")` is relative to the `assets/` folder beside `Cargo.toml`. Scenes and data files there can drive behaviour.

## Entry points

- `program` and `game-app` are the same start: `fn main` builds the App and `run()` never returns. Make them one entry.
- `Startup` systems are the first story: what is spawned before the first frame.
- Systems in `Update` are not entry points. A flow passes through them: "each frame, the engine runs `move_player`".
- Input, window and timer events arrive through resources and event readers (`Res<ButtonInput<KeyCode>>`, `EventReader<T>`): they are the person and timer triggers.

## Links a regex cannot see

- **System to system.** Systems never call each other. They are coupled through what they share: a system that writes a component or resource feeds every system that reads it. Write the link between the two with the type's name as `label`, and cite both function signatures.
- **Events.** `EventWriter<T>` in one system and `EventReader<T>` in another is a `notifies` link labelled with `T`. Observers (`add_observer`, `Trigger<T>`, 0.15 or later) are the same link in another spelling.
- **Commands are deferred.** `commands.spawn(...)` takes effect later in the frame, so the spawned entity is seen by systems that never appear near the spawn.
- **Change detection and hooks.** `Changed<T>`, `Added<T>` filters and component hooks make a system react to a write made anywhere.
- Order comes from the schedule, not from the order of lines or files.

## Story skeleton

`main` builds the App -> plugins register systems, resources and events -> `Startup` systems spawn the camera, the world and the first entities -> each frame: input systems read devices -> gameplay systems query and mutate components, send events -> reaction systems read those events -> state transitions swap which systems run -> render and audio plugins draw what the components now say.

## Traps

- `DefaultPlugins` is the engine (window, render, input, audio). It is one outside box, not something to map.
- Do not make an entity per system or per component. Group by plugin, and name only the components and resources that several plugins share.
- Systems in a tuple run in parallel unless ordered. Do not read order from `add_systems((a, b, c))` without `.chain()`.
- Bevy's API changes between minor versions. Check the `bevy` version in `Cargo.toml` before trusting a name from memory.
