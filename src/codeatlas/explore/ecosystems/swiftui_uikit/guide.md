# Field guide: Apple apps (SwiftUI, UIKit, AppKit)

Assumed: iOS 15 to 18 and macOS 12 to 15 conventions, SwiftUI app life cycle, UIKit scenes, WidgetKit, App Intents, SwiftData. Written from memory, not checked against current docs.

## What the files mean

- **`Info.plist` is the app's contract with the system**: URL schemes (`uri-scheme`), background modes, permitted background task ids (`job`), the main storyboard, and for an extension its extension point and principal class.
- **`*.entitlements` are capabilities**: app groups (`apple-app-group`, the container an app and its extensions share), associated domains (universal links to a web site), push (`aps-environment`), iCloud.
- **`.storyboard` and `.xib` are scenes.** `customClass` names the view controller or view behind each one, and resolves to its file. Segue identifiers (`apple-segue`) join a storyboard to the code that calls `performSegue`.
- **`.xcdatamodeld` (Core Data) and `@Model` classes (SwiftData) are local stores**: one `datastore` runtime row each, entities as `tables` findings.

## Where execution starts

- **`app`**: the `struct` conforming to `App`. Its `body` lists the scenes, and the first `WindowGroup` holds the root view.
- **`app-delegate`**: UIKit and AppKit launch here (`didFinishLaunchingWithOptions`). Under a SwiftUI `App` with `@UIApplicationDelegateAdaptor` it is a helper for push and third-party SDK setup, not a second start.
- **`scene-delegate`** and **`main-storyboard`**: the first window. The storyboard's initial view controller is in the entry's `detail`.
- **`app-extension`** (from Info.plist) and **`widget`**: separate programs with their own start. **`app-intent`**: Siri, Shortcuts or a widget button calls `perform()`.
- **`push-handler`**, **`background-task`**, **`deep-link`**: the system calls in. These are events, not launches.
- `body`, `viewDidLoad`, `onAppear` and `scenePhase` changes are callbacks on every screen. A flow passes through them.

## Links a regex cannot see

- SwiftUI navigation (`NavigationLink`, `.sheet`, `navigationDestination`) and view composition are type names: found only by name. Coordinators and routers decide the next screen at run time.
- `@EnvironmentObject`, `@Environment`, `@Observable` and Combine publishers: a view redraws when state changes, with no call. Write `notifies` from the model to the view.
- Target-action and outlets wired in a storyboard (`<action selector=...>`), `NotificationCenter` names, delegates and KVO.
- `@objc` and selectors, `NSClassFromString`, dependency containers (Swinject, Factory, Resolver).

## Story skeleton

launch -> `App` or `AppDelegate` -> first scene or window (root view, or the main storyboard's initial view controller) -> navigation (links, sheets, segues, coordinators) -> view model -> service -> network or local store -> background and foreground (`scenePhase`, background tasks, push) -> extension entry (widget timeline, share sheet, intent), reading shared data from the app group.

## Traps

- An app and its widget do not call each other. They share an app group container or a store. Link them through that store, not with `calls`.
- A URL scheme or associated domain is an inbound edge from outside: the caller is another app or a web page.
- Several Core Data model versions exist side by side. Only the current one is listed.
- Previews (`#Preview`, `PreviewProvider`) and UI tests are not flows.
