# Field guide: Knex

On where a `package.json` lists `knex`, or a `knexfile.*` exists. Assumes Knex 2 or 3; the client and the migration folder need the `knexfile`. Objection.js and Bookshelf sit on top of Knex and follow the same layout. See `codeatlas guide datastore`.

## What the files mean

- **`knexfile.js` (or `.ts`, `.cjs`, `.mjs`)** exports one config, or one per environment (`development`, `staging`, `production`). `client` proves the engine (`pg`, `mysql2`, `sqlite3`, `better-sqlite3`, `mssql`, `oracledb`, `cockroachdb`): the survey gives one `datastore` row per engine with `proof: knex client`. `connection` is a URL, an object of parts, or `process.env.DATABASE_URL` (a `datastore-env` literal).
- **The migration folder** (`migrations.directory`, default `./migrations` beside the knexfile) holds one script per step, named `<timestamp>_<name>.js`, each exporting `up` and `down`. The survey makes it a unit of kind `knex-migrations` and one `migration` entry candidate.
- **`knex.schema.createTable("users", ...)`** in a migration is a `tables` finding.
- **Seeds** (`seeds.directory`) fill tables for development. They are not migrations and not collected.

## Where execution starts

`knex migrate:latest`, from an npm script, a deploy step or a container start command. Or the program itself: `knex.migrate.latest()` at start-up. The knex instance is made once (`require("knex")(config)`) in a module that everything else imports: that module is the hub.

## Links

- Visible: relative imports of the db module, the knexfile path, table names in migrations.
- Invisible: queries name tables as strings at the call site (`knex("users").where(...)`, `.from("orders")`, `.join("items", ...)`). These are not collected, because a bare call with a string is too common to match safely: search for the table names the migrations gave you. Objection models declare `static get tableName() { return "users"; }`.
- Different engines per environment (`sqlite3` in development, `pg` in production) give two `datastore` rows for what is one store in production.

## Story skeleton

request -> handler -> model or repository -> `knex("table")...` builds SQL -> driver -> store -> rows -> response.

## Traps

- The order of migrations is file-name order, and Knex records what ran in the `knex_migrations` table. That table is Knex's.
- A knexfile in a workspace package that several services import means a shared store.
- `createTable` inside a seed or a test helper is collected like any other.
- Migration scripts are code and count towards code totals. Do not mistake the folder for application logic.
