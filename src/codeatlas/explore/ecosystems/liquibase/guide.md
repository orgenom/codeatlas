# Field guide: Liquibase

Assumes Liquibase 4.x with XML, YAML, JSON or formatted SQL changelogs. See `codeatlas guide datastore`.

## What the files mean

- **A changelog** is a file whose top element is `databaseChangeLog` (formatted SQL starts with `--liquibase formatted sql`). One such file, under any name, or a `liquibase.properties`, switches the pack on. It holds **change sets**, each identified by `id`, `author` and the file path, and it may **include** other changelogs: `include file=` for one, `includeAll path=` for a folder in name order.
- **The root changelog** is the one nothing else includes, usually `db.changelog-master.*` or `db.changelog-root.*`. Spring Boot looks for `classpath:/db/changelog/db.changelog-master.yaml` unless `spring.liquibase.change-log` says otherwise. The survey makes each root a unit of kind `liquibase-changelog`. `detail.order` is the included files in the order they are applied, `change_sets` the total.
- **`liquibase.properties`** configures the command-line tool: `changeLogFile` and `url` (a JDBC URL, listed as a `datastore` row when it is a literal).
- `createTable` change sets give `tables` findings. In formatted SQL the `CREATE TABLE` lines do.

## Where execution starts

- **Inside the application**: Spring Boot with `liquibase-core` on the classpath updates at start-up. Nothing in the code calls it.
- **As a step**: `liquibase update` on the command line, a Maven or Gradle plugin goal, or a container in a pipeline.
The survey names each root changelog as a `migration` entry candidate, with the change set count.

## Links

- Visible: includes between changelogs (exact references), `sqlFile path=` to a `.sql` file, table names, the JDBC URL.
- Invisible: the order inside `includeAll` (file name order, decided at run time), `context` and `labels` attributes that switch change sets on per environment, preconditions, and `property` substitution (`${schema}`).
- The store records what ran in `DATABASECHANGELOG`. That table is Liquibase's.

## Story skeleton

application starts (or the pipeline runs `liquibase update`) -> root changelog -> included changelogs in order -> each change set not yet in `DATABASECHANGELOG` runs -> the application serves requests.

## Traps

- Order is the order of includes and of change sets in the file, never the `id`. Ids are labels and need not sort.
- A change set that ran must not be edited (checksum). Later change sets alter or drop earlier tables: only `createTable` is collected, so check for `dropTable` and `renameTable` before naming a table.
- Several root changelogs mean several stores or schemas, or one of them is for tests (`src/test/resources`).
- Include paths are often classpath paths. The survey resolves them by their tail, and gives up when two files share that tail.
- A file is recognised as a changelog only when `databaseChangeLog` appears near its top.
