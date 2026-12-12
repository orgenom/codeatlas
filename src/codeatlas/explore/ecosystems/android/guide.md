# Field guide: Android

True of every Android codebase, and not something the survey can decide for you. Read the `jvm` guide first: modules, imports and build output are there. Assumes Android Gradle Plugin 7 to 8 (`namespace` in the build file), Kotlin or Java, Jetpack Navigation 2.x, Compose 1.x, Hilt 2.x, Koin 3.x, Room 2.x, Retrofit 2, WorkManager 2.x. Written from knowledge of those tools, not checked against their current documentation.

## What the files mean

- **A module is what its plugin says.** `com.android.application` builds an installable app, `com.android.library` an `.aar` other modules use, `com.android.dynamic-feature` a part of the app delivered on demand (it depends on the app, not the reverse). The survey gives each an `android-app`, `android-library` or `android-dynamic-feature` unit beside the `gradle-project` unit of the same folder. They are one thing: make one entity, with the Android unit's `detail` (application id, SDK levels, `build_types`, `flavors`, `features`, `uses`) as its facts.
- **A variant is a build type times a flavor** (`freeDebug`). `src/<name>/` folders listed in `source_sets` hold code and resources for one of them, merged over `src/main`. One app, several builds: not several entities.
- **`AndroidManifest.xml` lists everything the system can start**: activities (screens), services (work with no screen), broadcast receivers (reactions to system or app events), content providers (data offered by URI), and the `Application` class. A class not in the merged manifest cannot be started from outside. Library manifests are merged into the app's at build time, so a component may be declared in another module or in a dependency.
- **`res/` is declarative**: `layout/*.xml` are view trees, `navigation/*.xml` are graphs of destinations (fragments, activities) joined by actions, `values/*.xml` are strings, colors and themes. Qualified folders (`layout-land`, `values-de`) are alternatives of the same resource.
- **View binding and data binding** generate `ActivityMainBinding` from `activity_main.xml`. Data-binding layouts (`<layout>` root) name their view model in `<variable type=...>`.
- **Compose** replaces layouts with `@Composable` functions. `setContent { }` is where an activity hands over its window, `NavHost` with `composable("route")` is the navigation graph in code.
- **Kotlin Multiplatform**: `src/androidMain` is the Android source set of a shared module, `commonMain` holds `expect` declarations and `androidMain` the `actual` ones. It may have its own manifest. Treat it as a platform face of one module.

## Where execution starts

- **The process starts for any component**, not only the icon: a push message, a broadcast, a scheduled worker. Each time, content providers are created first (`androidx.startup` initializers run here), then `Application.onCreate` (entry `android-application`), then the component.
- **`android-launcher`** is the activity with a MAIN/LAUNCHER filter: where a person starts. `android-deep-link` and `android-intent-activity` are other doors into the UI. `android-service`, `android-receiver`, `android-provider`, `message-listener` (FCM), `background-work` (WorkManager) and `schedule` (AlarmManager) start with no screen.
- `onCreate`, `onStart`, `onResume` and `@Composable` functions are callbacks a flow passes through, not entry points.

## Links between parts

- **Visible:** imports (`jvm`), manifest class names, `tools:context`, custom view tags, fragment and activity names in navigation graphs, `R.layout.x` and `@layout/x`, `XBinding` to its layout (`basis: name`).
- **Screen to screen is not an import.** `startActivity(Intent(this, X::class.java))`, `findNavController().navigate(R.id.action_...)` and `navController.navigate("route")` are the navigation links. Write them as `navigates_to`-style links, citing the call and the graph. Literals `android-nav-route` list both ends of string routes.
- **Invisible: dependency injection.** With Hilt, `@HiltAndroidApp` on the Application generates the container, `@AndroidEntryPoint` injects `@Inject` fields into an activity or fragment, `@HiltViewModel` builds view models, and `@Module` + `@InstallIn` classes (`@Provides`, `@Binds`) say which implementation an interface gets. Plain Dagger does the same with hand-written `@Component` interfaces. Koin is a runtime lookup: `module { single { } viewModel { } }` registered in `startKoin`, fetched with `by inject()` / `koinViewModel()`. No line connects the user to the provider: open the `di-wiring` entries and link the consumer to what the module binds.
- **Also invisible:** implicit intents and broadcasts (paired by action string: literals `android-action`), `ViewModel` to UI through `StateFlow`/`LiveData` observation, Room and Retrofit implementations (generated or proxied from the annotated interface), type-safe navigation routes (`composable<Home>`), manifest placeholders, components merged in from dependencies.
- **Outside:** Retrofit `@GET("path")` and `baseUrl` (`http-call` literals) are the backend this app calls. FCM topics, deep-link URLs and permissions are its other contracts. A Room `@Database` is a `datastore` runtime row (sqlite inside the app), its `@Entity` classes are `tables` findings with store `room`.

## Story skeleton

Launch (icon tap, link or push) -> process created -> `Application.onCreate` (DI container, logging, WorkManager setup) -> launcher activity `onCreate` -> `setContent` or layout inflated -> view model loads state from a repository (Room, then Retrofit) -> navigation to further screens -> background work continues without UI (worker, service, alarm receiver) -> the system kills the process while in the background -> on return the activity stack is recreated: state comes back only from `onSaveInstanceState` / `SavedStateHandle` / `rememberSaveable` and from stores, not from memory.

## Traps

- **Do not make an entity per activity, fragment or composable.** Group by feature or screen flow. Name the launcher, the Application class and the few screens that carry the story.
- **Single-activity apps** have one activity and many destinations: the screens are in the navigation graph or `NavHost`, not in the manifest.
- **`exported` components are the app's attack and integration surface.** The unit's `detail.exported` lists them. Non-exported ones are reachable only from inside.
- **Convention plugins** (`build-logic`, `buildSrc`) can apply the Android plugin, Compose and Hilt to a module whose own build file shows none of it. The survey recognises a plugin id that ends in `android.application` or `android.library`. Otherwise a module with an `android { }` block or a manifest is an `android-module`: open the convention plugin.
- **Values in variables are not read**: `minSdk = libs.versions.minSdk.get().toInt()`, a route held in a constant, a table name in a `const val`.
- Resource languages are counted by conventional file names only. `detail.resources` is the exact count by folder.
- React Native, Flutter and Unity projects contain an `android/` folder with a manifest: there it is a thin host, and the story is in the other stack.
