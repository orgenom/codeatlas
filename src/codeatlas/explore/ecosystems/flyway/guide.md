# Field guide: Flyway

Assumes Flyway 9 to 11 with SQL migrations in the default naming. See `codeatlas guide sql` and `codeatlas guide datastore`.

## What the files mean

- **`V<version>__<description>.sql`** is a versioned migration, applied once, in version order: `V2` before `V10`, `V1.1` between `V1` and `V2`. **`R__<description>.sql`** is repeatable: applied again whenever its content changes, after all versioned ones (views, functions, reference data). **`U<version>__...`** undoes a version and **`B<version>__...`** is a baseline.
- The default location is `db/migration` on the classpath, so `src/main/resources/db/migration` in a Maven or Gradle module. The survey makes each such folder a unit of kind `flyway-migrations` (`detail.latest_version`, `first`, `last`, counts) and one `migration` entry candidate.
- **`flyway.conf` or `flyway.toml`** configures the command-line tool: `flyway.url` is a JDBC URL, which the survey lists as a `datastore` row when it is a literal. In Spring Boot the URL is `spring.datasource.url` (or `spring.flyway.url`) in `application.properties` or `application.yml`.

## Where execution starts

Two ways. Know which one this codebase uses:
- **Inside the application**: Spring Boot with `flyway-core` on the classpath migrates at start-up, before the first request. Nothing in the code calls it. The proof is the dependency plus the folder.
- **As a step**: `flyway migrate` on the command line, a Maven or Gradle plugin goal, or a container (`flyway/flyway`) in a compose file or pipeline.

## Links

- Visible: the folder, the JDBC URL, `CREATE TABLE` lines as `tables` findings (through the `sql` pack).
- Invisible: start-up migration by auto-configuration, `flyway.locations` pointing elsewhere (not read: files are grouped by their folder), Java-based migrations (`V3__Backfill.java`, a class extending `BaseJavaMigration`), and placeholders (`${schema}`) filled at run time.
- The store records what ran in `flyway_schema_history`. That table is Flyway's, not the application's.

## Story skeleton

application starts (or the pipeline runs `flyway migrate`) -> Flyway reads `flyway_schema_history` -> pending versioned files run in version order -> repeatable files whose checksum changed run -> the application serves requests against the new schema.

## Traps

- An applied versioned file must never change: Flyway checks its checksum. A fix is a new version. So old files show history, not the present schema.
- One module per service, each with its own `db/migration`, means one store or schema per service. Several modules sharing one folder means a shared store.
- Folders per vendor (`db/migration/postgresql`, `db/migration/h2`) hold the same schema twice. The survey groups them as one set: say which engine production uses.
- Test-only migrations under `src/test/resources/db/migration` are a second unit. Do not make it a second store.
