# Field guide: Flutter

True of every Flutter project, and not something the survey can decide for you. Read the `dart` guide first. Assumes Flutter 3.x, go_router 6 to 14, auto_route 7+, provider 6, Riverpod 2, bloc 8, FlutterFire with `firebase_options.dart`. Written from knowledge of those versions, not checked against current docs.

## How a Flutter app is put together

- **One app, several shells.** `lib/` is the whole product, in Dart. `android/`, `ios/`, `web/`, `macos/`, `windows/`, `linux/` are small host projects written by `flutter create`: each boots the engine and hands the screen to Dart. They are listed in the unit's `detail.shells`. Model them as one entity ("platform shells") or one per platform inside the app, never as separate apps.
- **Other packs switch on for the shells**: `jvm`/android for Gradle and `MainActivity`, xcode for `Runner.xcodeproj`, `cpp` for the `CMakeLists.txt` and `main.cpp` of `windows/` and `linux/`. Their units and `program` entries (`wWinMain`, `main` in `runner/`) are the same app starting, not more programs. Keep them only where real native code lives (channel handlers, widgets, extensions).
- **Units.** The dart pack makes the unit for every pubspec. The flutter pack adds `flutter-app` (a `lib/` file calls `runApp`) or `flutter-plugin` (`flutter: plugin:`) at the same path with shells, assets, fonts, flavors and plugin classes: one entity, two rows of facts.
- **Everything on screen is a widget.** `build(BuildContext)` returns a tree of other widgets; `StatefulWidget` + `State` hold local state. `build`, `initState`, `dispose` are framework callbacks on every widget: steps a flow passes through, never entries. Group widgets by feature or screen.
- **Plugins.** A `flutter-plugin` pairs a Dart API with native code per platform: `pluginClass` names the Kotlin/Swift class the generated registrant instantiates. Federated plugins split that over packages: the app-facing one names `default_package` per platform, each implementation says `implements:`. `example/` is a `flutter-app` that exists to try the plugin: tag it `minor-entry`.
- **Assets and fonts** are declared in the pubspec and bundled. The survey links pubspec -> files and Dart -> asset (`Image.asset('...')`). Leave art out of the map unless a flow loads a data file.

## Entry points

- `flutter-app`: `main()` -> `runApp(root widget)`. Several (`main_dev.dart`, `main_prod.dart`) are flavors of one app picked with `-t`: one entity, tag the extras `minor-entry`.
- `ui-routes`: where screens are named. One candidate per router file; each route is a screen the user or a deep link can open. Paths are `route` literals; a child `GoRoute` path is relative to its parent.
- `background-entry` (`@pragma('vm:entry-point')`): called by the engine with no Dart caller: push handlers, workmanager, home-screen widgets. Often on a separate isolate that shares no state with the UI.
- `message-listener`: Dart receiving calls or events from native code over a channel.

## Links, and the ones a pattern cannot see

- **Platform channels** are the only bridge to native code, matched by a string. `channel` literals carry it from Dart (`consumer`) and from Kotlin, Java, Swift, Objective-C and C++ (`producer`), with `detail.type`. Pair equal names and write `calls` from the Dart file to the native handler, label = channel name. The method (`invokeMethod('getLevel')` vs `call.method == "getLevel"`) is a second string to check by reading. Names held in constants, and Pigeon / FFI (`dart:ffi`, `DynamicLibrary.open`) bridges, are not collected.
- **State management is invisible wiring.** provider: `ChangeNotifierProvider(create: ...)` high in the tree, `context.watch<T>()` / `Consumer<T>` far below, `notifyListeners()` rebuilds them. Riverpod: a global `final xProvider = ...`, read by `ref.watch(xProvider)`; the import shows the dependency, the rebuild does not show. bloc: `bloc.add(Event)` in a widget, `on<Event>` in the bloc, `emit(State)`, `BlocBuilder` rebuilds. Draw widget -> state holder as `notifies`/`depends_on` with the provider or event name as label, citing both ends.
- **Navigation by name**: `context.go('/cart')`, `Navigator.pushNamed(context, '/cart')` reach a screen through the route table, not an import. auto_route's table lives in the generated `*.gr.dart`.
- **Build-time configuration**: `dart-define` literals (Dart reads as `consumer`, scripts and CI passing `--dart-define=X=` as `producer`), `flutter-flavor` literals (Android `productFlavors`, `--flavor`). `--dart-define-from-file` and iOS schemes are not read.
- **Firebase**: `firebase_options.dart` (or `google-services.json`) gives one `external-service` runtime row with the project id. Which products are used (auth, firestore, messaging) is in the pubspec dependencies.

## Story skeleton

User taps the icon -> platform shell (`MainActivity`, `AppDelegate`, `runner/main.cpp`) boots the engine -> `main()` (bindings, Firebase, DI) -> `runApp` -> root widget (`MaterialApp.router`) -> router picks the route -> screen widget builds -> user acts -> state change (notifier / provider / bloc event) -> repository -> HTTP call or `MethodChannel.invokeMethod` -> native handler -> result -> new state -> widgets rebuild.

## Traps

- `*.g.dart` and friends are generated (see the dart guide). `generated_plugin_registrant.*` and `GeneratedPluginRegistrant.*` in the shells are too: they list the plugins, nothing else.
- `Pods/`, `.symlinks/`, `ephemeral/` and `.flutter-plugins*` are ignored. `build/` is output.
- `web/` is a shell only if it sits beside a Flutter pubspec; elsewhere it is somebody's website.
- A `routes:` named argument and `path:` at the start of a line are matched by shape: open the file before calling a `route` literal a screen.
- A Flutter package with neither `runApp` nor `plugin:` (a design system, a feature module) is only a `dart-package`.
