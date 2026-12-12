# Field guide: SQL files

Assumes plain `.sql` files applied by a tool or by hand. Flyway, Liquibase, Prisma and Drizzle folders have their own guides. Read `codeatlas guide datastore` for how stores and tables become entities.

## What the files mean

- **A folder named `migrations`, `migration` or `migrate` holding `.sql` files is a migration set.** The survey makes it a unit of kind `sql-migrations` and one `migration` entry candidate. `detail.ordering` says how the order is written: `timestamp` (`20240131120000_x.sql`), `sequence` (`0001_x.sql`, sorted by number, so 2 comes before 10) or `lexical`. `first` and `last` name the ends.
- **`*.up.sql` and `*.down.sql`** (golang-migrate, also `up.sql` and `down.sql` in one folder per step) are counted apart: `files` is the forward steps and `down_files` the rollbacks.
- **Each `CREATE TABLE` is a `tables` finding** with its line, schema prefix and quotes removed. This holds for any `.sql` file: `schema.sql`, `init.sql`, a dump.
- `.sql` counts as data, not code.

## Where execution starts

Nothing in a `.sql` file starts itself. Look for who applies the set: a Makefile or CI step (`migrate up`, `dbmate up`, `goose up`, `sqlx migrate run`, `supabase db push`), a container's start command, or the application at start-up (an embedded migrator: search the code for the folder name). That caller is the real entry: cite it next to the folder.

## Links

- The folder name written in code or CI is the visible link from the runner to the set.
- A table name in a migration and the same name in a query or model is the link from code to schema. The survey lists the defining end under `tables` and a use (a `table` literal) where a pack reads one. It does not pair them.
- Invisible: which tool tracks what was applied (a `schema_migrations` table in the store itself), and SQL built from strings in code.

## Story skeleton

deploy or start-up -> migration runner -> files in order -> `CREATE` and `ALTER` in the store -> application code reads and writes those tables.

## Traps

- The latest schema is the sum of all files, not the newest one. A table created in step 3 may be renamed or dropped in step 40: only `CREATE TABLE` is collected, so check the late files before naming a table.
- Seed and fixture SQL (`seed.sql`, `testdata`) creates nothing lasting. Do not make it a store.
- `CREATE TABLE` inside a function body or a string is collected like any other.
- One folder per service usually means one store per service. One shared folder used by several services means a shared store: say so.
