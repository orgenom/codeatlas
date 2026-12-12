# Field guide: data stores

How to read what the survey says about databases. The pack is on where a code or configuration file holds a connection URL with a store's scheme or names a variable that carries one, and wherever a pack that declares stores is on.

## What the survey states, and how sure it is

- **`runtime` rows of kind `datastore`** are stores a file proves. `detail.proof` says how: `connection url` (a URL with a known scheme, in code or configuration), a declared provider (`prisma datasource`, `knex client`, `drizzle dialect`, `typeorm type`, `sequelize dialect`), a `spring property`, or a `compose image`. `detail.setting` is the name the URL is assigned to (`broker`, `result_backend`, `spring.datasource.url`): often the only hint of what the store is for. One line proves one row: a framework pack adds none for a URL listed here. `detail.engine` is normalised: `postgres`, `pg` and `postgresql` are all `postgresql`.
- **Literals of kind `datastore-env`** are variables that carry a whole connection string (`DATABASE_URL`, `REDIS_URL`, `ORDERS_DB_DSN`). They prove that a store exists, not which engine. Two codebases reading the same name very likely share one store.
- **Literals of kind `table`** (`collection` for MongoDB) are table names with the line that declares them: `CREATE TABLE`, an ORM model, a migration call.
- **Units ending in `-migrations`, `-schema` or `-changelog`** are sets of schema changes that are applied as one thing. `detail` holds the count and the order.

## From rows to the map

- One `datastore` entity per real store. Several rows are often one store: a Prisma datasource reading `DATABASE_URL`, a `postgresql://` URL in `.env.example` beside that name, and a `postgres` service in a compose file. Merge them by engine, variable name and database name, and cite each as evidence.
- The owner of a store is the unit that holds its migrations or schema. Other units that only connect are readers or writers: `reads`, `writes`.
- Tables belong to the store whose migration set or schema declares them. The same table name in a migration and in a model is the link between the two files.

## What a regex cannot see

- Which code reads or writes which table. Queries are built by ORMs, query builders and string joins. Open the repository or model classes.
- A URL assembled from parts (`DB_HOST`, `DB_NAME`), or handed over by a secrets manager or a platform add-on. Then no `datastore` row exists and the store is still real: look at compose files, deployment manifests and the README.
- Table names that a naming rule derives from a class name. Only literal names are collected.

## Story skeleton

request or job -> handler -> repository or ORM session -> store (`reads`, `writes`) -> response.
Deploy: pipeline or start-up -> migration tool -> files in order -> store schema.

## Traps

- URLs in tests and examples (`localhost`, `sqlite:///test.db`) are listed like any other. `detail.files` shows where: decide whether it is the real store.
- SQLite is a file the program owns. It is still a `datastore`.
- Queues and brokers (`amqp://`, Kafka) are not collected here: they are `broker` rows from the celery, spring and compose packs.
- Passwords are never copied into the survey. Do not copy them into the atlas either.
