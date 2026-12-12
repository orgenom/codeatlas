# Field guide: Prisma

Assumes Prisma ORM 5 to 7 with a `schema.prisma` (or a schema folder), `prisma migrate`, and a generated client. See `codeatlas guide datastore` for how stores and tables become entities.

Checked: 2026-12-12 against https://www.prisma.io/docs/guides/upgrade-prisma-orm/v7.

## What the files mean

- **`datasource` block**: `provider` proves the engine (`postgresql`, `mysql`, `sqlite`, `sqlserver`, `mongodb`, `cockroachdb`). `url = env("DATABASE_URL")` names the variable. The survey gives one `datastore` row with `proof: prisma datasource` and a `datastore-env` literal. In Prisma 7 the URL moved to `prisma.config.ts` (`datasource: { url: env("DATABASE_URL") }`, a `datastore-env` literal there); the provider is still in the schema, and the CLI no longer loads `.env` by itself.
- **`model` blocks** are tables (collections on MongoDB). The table name is `@@map("...")` when present, else the model name exactly as written. Each is a `tables` finding on the model's line.
- **`generator` block**: which client is generated and where (`output`). Prisma 7 uses `provider = "prisma-client"` with a required `output` (the docs use `generated/prisma`), imported from `<output>/client`; `prisma-client-js` into `node_modules` is the older, deprecated form. Prisma 7 also needs a driver adapter (`@prisma/adapter-pg`, ...) passed to `new PrismaClient({ adapter })`. The client is generated code: the survey ignores `generated/prisma`. Add any other `output` folder to the source's `ignore`.
- **`migrations/<timestamp>_<name>/migration.sql`**: one folder per step, applied in name order. `migration_lock.toml` repeats the provider. The survey makes the schema folder a unit of kind `prisma-schema` and the migrations one `migration` entry candidate, with `first` and `last` in `detail`.

## Where execution starts

`prisma migrate deploy` in a deploy step, a container start command or an npm script (`postinstall`, `db:migrate`). `prisma generate` runs at install or build time and writes the client. `prisma db seed` runs the `seed` command from `package.json` or (Prisma 7) `migrations.seed` in `prisma.config.ts`; since Prisma 7 it no longer runs during `migrate dev` or `migrate reset`.

## Links

- Visible: imports of `@prisma/client` or of the generated folder, and the one place that calls `new PrismaClient()`. That module is the hub: everything that touches the store imports it.
- Invisible to a regex: `prisma.user.findMany()` names the model in camel case, not the table. Map `prisma.<model>` back to the `model` block by name. `$queryRaw` holds SQL in a template string.
- `prisma db push` changes the store with no migration file. A schema with models and no migrations folder usually means this.

## Story skeleton

request -> handler -> service -> `prisma.<model>.<operation>()` -> query engine -> store -> typed result -> response.
Deploy: build runs `prisma generate` -> deploy runs `prisma migrate deploy` -> the migrations apply in order.

## Traps

- Model names are not table names when `@@map` is used, and field names are not columns when `@map` is used. The literal is the table name.
- The SQL in `migration.sql` also yields `tables` findings (through the `sql` pack). Same name, two lines of evidence: one table.
- Several schema files in one folder are one schema. Several folders with a `datasource` each are several stores.
- One schema in a shared workspace package, imported by several apps, means those apps share the store: `reads` and `writes` from each app, ownership with the package.
