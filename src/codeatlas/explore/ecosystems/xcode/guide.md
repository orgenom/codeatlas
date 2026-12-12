# Field guide: Xcode projects

Assumed: Xcode 14 to 16 project format (object versions 50 to 77), XcodeGen 2, Tuist 4, CocoaPods 1.x. Written from memory, not checked against current docs.

## What the files mean

- **`*.xcodeproj/project.pbxproj` is the build graph**: targets, the files each compiles, build settings per configuration. Each target is a unit: `xcode-app`, `xcode-framework`, `xcode-library`, `xcode-app-extension`, `xcode-widget-extension`, `xcode-watch-app`, `xcode-app-clip`, `xcode-unit-tests`, `xcode-ui-tests`, `xcode-tool`. `detail` has the bundle id, Info.plist, entitlements, bridging header, configuration names and how many sources sit in which folder.
- **A unit's `path` is the folder shared by the target's source files.** Groups in Xcode need not match folders, and one file may be compiled into two targets (an app and its extension). Check `source_folders` before giving a folder to one entity.
- **`project.yml` (XcodeGen) or `Project.swift` (Tuist) is the truth where present.** The project file beside it is generated and is not read for units.
- **`*.xcworkspace`** lists the projects built together (often the app plus `Pods`).
- **Dependencies**: target to target (`project`), Swift package products, CocoaPods `Podfile` lines under their target, `Cartfile` lines. `Pods/` and `Carthage/` are downloaded code: already ignored.
- **An extension, widget or watch app is its own program** in its own process. The app only embeds it. They share data through an app group, a shared framework or files compiled into both.

## Where execution starts

Not in this pack. The project says what is built. The `swiftui_uikit` pack finds the `@main` App, delegates, storyboards and extension classes inside each target. Match each start to the target whose folder holds it.

## Links

- `import Module` where the module is a framework target here resolves to one file of that target.
- `apple-bundle-id` literals: an extension's id starts with its app's id. The same id appears in push, sign-in and analytics configuration outside this repository.
- Invisible: files added through `.xcconfig`, build settings with `$(VARIABLES)`, script phases that generate code (SwiftGen, Sourcery, protobuf, GraphQL), and `@objc` names used from Objective-C.

## Story skeleton

launch -> App or AppDelegate (app target) -> first scene or window -> navigation into feature modules (framework targets, packages) -> services and stores -> background and foreground changes -> extension entry (a second target, sharing data through an app group).

## Traps

- Debug and Release may differ in bundle id, entitlements and flags. `detail` shows Release, or the first configuration.
- A "Lint" or "Generate" aggregate target builds nothing shipped. Tag it as tooling.
- Test targets name the app they test in `tests_target`. They are not part of the product.
- One app target per platform (iOS, macOS, watchOS) often compiles the same folders: one entity with several build units, not three apps.
