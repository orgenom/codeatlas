# Field guide: JVM (Java, Kotlin; Maven and Gradle)

True of every Maven or Gradle codebase, and not something the survey can decide for you. Assumes Maven 3, Gradle 7 or 8 (Groovy or Kotlin DSL), Java 8 to 21, Kotlin 1.x or 2.x. Written from knowledge of those tools, not checked against their current documentation.

## What the files mean

- **`pom.xml` is one Maven module.** `<modules>` lists the child folders an aggregator builds, `<parent>` is where settings are inherited from (not a dependency), `<packaging>pom</packaging>` means the module holds no code. The survey makes each a `maven-module` unit, and a `<dependency>` on another module's `artifactId` becomes a `project` dependency.
- **`settings.gradle(.kts)` lists a Gradle build's projects.** `include(":lib:core")` is the folder `lib/core`. Each `build.gradle(.kts)` is a `gradle-project` unit, and `project(":lib:core")` in a dependency block is a `project` dependency. `gradle/libs.versions.toml` is the version catalog: `libs.some.name` in a build script is the alias `some-name` there. The survey resolves these to `group:artifact`.
- **Source roots.** `src/main/java` and `src/main/kotlin` are production code, `src/test/...` is tests, `src/main/resources` is packaged with the code (configuration, templates, SQL). The folders under a source root spell the package.
- **`target/`, `build/`, `.gradle/` and `out/` are build output.** The survey leaves them out and says so: `target`, `build` and `out` only beside a build file, so a source package with one of those names is kept.

## Where execution starts

- `public static void main(String[] args)` in Java, top-level `fun main` in Kotlin (compiled to a class named `<File>Kt`). The unit's `main_class` detail, when the build file states it, says which of several mains is the shipped one.
- A module with no `main` is a library: it starts nothing, it is called. A framework may start the code instead (a servlet container, a test runner, a framework pack's entries). A WAR's `WEB-INF/web.xml` names the servlets the container starts: each `<servlet-class>` is an `http-app` candidate, and its `init-param`s say which application code it loads.
- Tests under `src/test` are run by the build (`mvn test`, `gradle test`). Tag them `minor-entry` at most.

## Links between parts

- **Module to module:** the survey's dependencies of kind `project`. These are the trustworthy coarse edges. Draw them first.
- **File to file:** `import a.b.C` resolves to the file declaring `a.b.C` (`basis: path`). The package comes from the file's own `package` line, so Kotlin files whose folder or name differs from what they declare still resolve.
- **Same package needs no import.** Classes in one package use each other by bare name. The survey links these from the `package` line when the name appears in the file (`basis: name`). So do wildcard imports (`import a.b.*`). Usually right, but open one before relying on it.
- **Invisible to the survey:** reflection (`Class.forName`, `ServiceLoader` with `META-INF/services/*`), dependency injection, annotation processors and generated code (Lombok, MapStruct, kapt/KSP output lives in the ignored build folder), Gradle convention plugins in `buildSrc` or an included build that add dependencies to every project, Gradle type-safe accessors (`projects.lib.core`), and fully qualified names used inline with no import. When a class has no incoming reference, suspect one of these before calling it dead.
- An `interface` and its implementation are linked only from the implementation to the interface. Callers import the interface. To follow a call, find who implements it (`implements X`, `: X`).

## Story skeleton

`main` -> parse arguments or load configuration -> build the object graph (by hand or by a framework) -> the work loop or request handling -> a store or an outside service -> the result returned or written. For a library module: a public API type -> internal packages -> the lower module it depends on.

## Traps

- **One package split over several modules** (`com.acme.core` in both `core` and `core-testing`) is legal. When two files declare the same full name the survey links only the one in the importing file's own module, else none.
- **Package-by-layer versus package-by-feature.** `controller/`, `service/`, `repository/` folders are layers. Folders named after business nouns are features, each with all layers inside. Follow what the repository does. Do not force layers onto features.
- **Do not make an entity per class.** Group by package, and name the few classes that carry the story.
- **A Maven profile or a Gradle `if` can add modules and dependencies.** The survey reads profile dependencies and every `include`, whatever the condition.
- **Multi-line declarations are missed.** A Gradle dependency split across lines, or an `artifactId` given as `${property}`, will not match by name.
- Scala and Groovy files are counted and their mains listed, but their imports are not resolved.
