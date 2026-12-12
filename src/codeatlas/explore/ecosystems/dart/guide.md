# Field guide: Dart

True of every Dart repository, and not something the survey can decide for you. Assumes Dart 3.x with pub (pub workspaces need 3.6+), Melos 3 to 7, build_runner 2. Written from knowledge of those versions, not checked against current docs. Flutter, shelf and Dart Frog have their own guides (`flutter`, `dart_shelf`, `dart_frog`).

## How a Dart codebase is put together

- **A package is a `pubspec.yaml`.** Its `name:` is how every other file imports it. Each is a unit: `dart-app` when it has a `main` outside tests (listed in `detail.mains`), else `dart-package`. `detail.sdks` says `flutter` when it depends on the Flutter SDK.
- **The layout is a convention the tools enforce.** `lib/` is the importable library, `lib/src/` is private by agreement (nothing stops an import), `bin/` holds command-line programs, `test/` tests, `tool/` maintenance scripts, `example/` a small app with its own pubspec. Make entities per feature folder or package, not per file.
- **Monorepos.** A root pubspec with `workspace:` (`dart-workspace`, members in `detail.workspace`) or a `melos.yaml` / `melos:` key (`detail.melos`) holds several packages that resolve together. `path:` dependencies and siblings named by version are both `project` dependencies: those are the links between units.
- **Libraries, not files, are the unit of privacy.** `part 'x.dart'` splices a file into the library that names it; `_name` is private to the library. `export` re-publishes another file: `lib/<package>.dart` is usually only exports, the package's public face.
- **Generated files** (`*.g.dart`, `*.freezed.dart`, `*.gr.dart`, `*.mocks.dart`, `*.pb*.dart`) are written by `build_runner` or `protoc` (`codegen` entry; rules in `build.yaml`). They are NOT ignored, because parts and imports land in them and a generated router is the only file that names every page. They are language `dart-generated` (not counted as code) and counted per unit in `generated_files`. Never make an entity for one: it belongs to the file it is a `part of`.

## Entry points

- A top-level `main()` is the only start. `bin/<name>.dart` is a `program` named after the file (`executables:` in the pubspec publishes it as a command). `tool/*.dart` is a `script`. Every test file has a `main` too: none is listed.
- A file whose `main` calls `runApp(` is left to the flutter pack, so the start is said once.
- `Isolate.spawn`, `Isolate.run` and `compute` start work on another thread with no shared memory: a step of a flow that `notifies` by message, not an entry.

## Links, and the ones a pattern cannot see

- **Imports are exact** (`basis: path`): `package:name/x.dart` goes to `lib/x.dart` of the pubspec named `name` in this source, anything else is relative to the file. `dart:` and pub.dev packages resolve to nothing. Conditional imports (`if (dart.library.io) 'x_io.dart'`) link every alternative: one build uses only one.
- **Barrel files hide the real target.** An import of `package:core/core.dart` reaches whatever it `export`s: follow the second hop before drawing a link to a feature.
- **Dependency injection is invisible.** `get_it` (`getIt<Api>()` beside `registerSingleton<Api>(...)` elsewhere), `injectable` (`@injectable` plus a generated `*.config.dart`), and constructor passing in `main`. The registration file is the composition root: read it to learn which implementation stands behind an abstract class.
- **Streams and callbacks** carry work with no call to follow: `controller.add(x)` in one class, `stream.listen(...)` in another. Cite both lines and write `notifies`.
- **Annotations drive generators** (`@JsonSerializable`, `@freezed`, `@riverpod`): the behaviour is in the generated part, the intent in the annotated file.
- `env` literals are `Platform.environment['X']` (run time). `dart-define` literals are `String.fromEnvironment('X')`: fixed when the program is compiled (`-D`, `--dart-define`), not read from the process.

## Story skeleton

CLI or server: `bin/x.dart` `main(args)` -> parse arguments and env -> build clients and services -> run the command or start the listener -> exit code. Library: public file in `lib/` -> `lib/src/` implementation -> (generated part) -> outbound `http`/`dio`/`grpc` call or file access -> result as a `Future` or `Stream`.

## Traps

- Without git, `bin/` is in the survey's fallback ignore list: Dart programs vanish. Bring them back with the source's `include`.
- A folder named `build` anywhere is dropped as build output. `.dart_tool/` is cache.
- `pubspec_overrides.yaml` (often untracked) can repoint a dependency at a local folder that the pubspec does not show.
- Two packages in one source with the same `name:` (a fork, a fixture): `package:` imports go to the first by path.
- `analysis_options.yaml`, `build.yaml` and `pubspec.lock` are settings and data, not architecture.
