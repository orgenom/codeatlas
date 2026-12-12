# Field guide: Drizzle ORM

On where a `package.json` lists `drizzle-orm` or `drizzle-kit`, or a `drizzle.config.*` exists. Assumes drizzle-kit 0.21 or later (`dialect` in the config); without the config only the tables are listed. See `codeatlas guide datastore`.

## What the files mean

- **`drizzle.config.ts`** is for drizzle-kit, not for the running program. `dialect` proves the engine (`postgresql`, `mysql`, `sqlite`, `turso`, `singlestore`, `mssql`), `schema` names the file or folder of table declarations, `out` the migrations folder (default `drizzle`), and `dbCredentials.url` is usually `process.env.DATABASE_URL` (a `datastore-env` literal). The survey gives one `datastore` row with `proof: drizzle dialect`.
- **Table declarations** are plain TypeScript: `export const users = pgTable("users", {...})`. The string is the table name, the constant is what code imports. Each is a `tables` finding.
- **The migrations folder** holds `0000_name.sql` files and `meta/_journal.json`, which lists them in order. The survey makes it a unit of kind `drizzle-migrations` and one `migration` entry candidate. Snapshots in `meta/` are generated and ignored.
- **The client** is made once: `drizzle(pool, { schema })` or `drizzle(process.env.DATABASE_URL)`. That module is the hub.

## Where execution starts

- `drizzle-kit generate` writes SQL from the schema (a developer step). `drizzle-kit migrate` applies it. `drizzle-kit push` changes the store with no files at all.
- Or the program migrates itself: `migrate(db, { migrationsFolder: "./drizzle" })` at start-up. Search for `migrationsFolder`.

## Links

- Visible: imports of the schema module (the survey resolves relative imports), the `migrationsFolder` string, table names.
- Invisible to a regex: queries name the constant, not the table (`db.select().from(users)`, `db.query.users.findMany()`). Follow the import to the `pgTable` line. `relations()` declares links between tables that exist only in the ORM, not in the store.
- Path aliases (`@/db/schema`) are not resolved by the survey.

## Story skeleton

request -> handler -> `db.select().from(table)` or `db.insert(table)` -> driver (`pg`, `postgres`, `mysql2`, `better-sqlite3`, an HTTP driver on serverless) -> store -> typed rows -> response.

## Traps

- No migrations folder plus a kit config usually means `push` is used: the schema file is then the only record of the tables.
- The same schema file may be imported by a server and by an edge function: two units, one store.
- The SQL files also yield `tables` findings through the `sql` pack. Same name, two lines of evidence: one table.
- Several configs (`drizzle.config.auth.ts`, one per store) are several stores.
