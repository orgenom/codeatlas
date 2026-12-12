# Field guide: Swift and SwiftPM

Assumed: Swift 5.5 to 6, SwiftPM manifests with tools version 5.3 or later. Written from memory, not checked against current docs.

## How a Swift codebase is put together

- **A module is the unit of visibility.** Every file of one target sees every type of that target with no import. `import X` only names another module. So inside a target the survey links files by type name (`basis: name`): open one before relying on it.
- **`Package.swift` is code, read as text.** One `swift-package` unit per manifest, with products and target names in `detail`, and one unit per target whose folder exists: `swift-library` (`.target`), `swift-executable`, `swift-tests`, `swift-plugin`, `swift-macro`. The package and its targets are one build: make the package the entity and the targets its children.
- **Layout is convention.** `Sources/<Target>` and `Tests/<Target>`, unless the target sets `path:`. A product (`.library`, `.executable`) is what other packages may use, and names the targets it exposes.
- **Dependencies are in two places.** `.package(url:)` or `.package(path:)` on the package (`path:` is a folder of this repository, kind `project`), and `dependencies:` on each target. `import X` of a target in this repository resolves to one file of that target's folder.
- **Objective-C** (`.m`, `.mm`, with `.h` counted by the cpp pack) links by quoted `#import`. A `*-Bridging-Header.h` lists the Objective-C headers that Swift code sees with no import at all.

## Entry points

- `main.swift`: its top-level code is the program. A target has either this or one `@main` type, never both.
- `@main` on a type with `static func main()`: a `program`. On a `ParsableCommand` (swift-argument-parser): a `cli`, and its `subcommands:` list is the command tree.
- `@main` on an `App`, an application delegate or a widget is an app start: see the `swiftui_uikit` guide.
- Test targets are run by `swift test`. They are not entry points of the product.

## Links a regex cannot see

- Type names used across files of one module are found only when the name is declared at the start of a line in exactly one file. Nested types, extensions, free functions, globals, protocol witnesses and generic dispatch are not seen.
- A protocol and the types that conform to it: the call goes to whichever type was injected. Look for the place that builds the object graph (often the `@main` type or a `Container`).
- Macros, property wrappers and result builders write code at compile time. `@Observable`, `@Published`, Combine and `AsyncSequence` streams carry data with no call in between: write these as `notifies`.
- Targets declared in a loop or from constants in `Package.swift`, and anything behind `#if`, are missed.

## Story skeleton

process start -> `main.swift` or `@main` type -> parse arguments or build the object graph -> call into library targets -> outside services or files -> exit code.

## Traps

- `.build`, `DerivedData` and `.swiftpm` are build output: already ignored.
- A package product and a target may share a name, and a module name replaces `-` with `_`.
- `Package.resolved` pins versions. It is not a list of what the code uses.
- Do not make an entity per type. Group by target, then by folder inside large targets.
