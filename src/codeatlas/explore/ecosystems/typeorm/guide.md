# Field guide: TypeORM

On where a `package.json` lists `typeorm` or `@nestjs/typeorm`, or an `ormconfig.*` exists. Assumes TypeORM 0.3 (a `DataSource`, by file name or by `new DataSource(` / `TypeOrmModule.forRoot(`) or 0.2 (`ormconfig.json`). See `codeatlas guide datastore`.

## What the files mean

- **The data source** (`new DataSource({...})`) names the engine in `type` (`postgres`, `mysql`, `mariadb`, `sqlite`, `better-sqlite3`, `mssql`, `oracle`, `mongodb`, `cockroachdb`): one `datastore` row with `proof: typeorm type`. It also lists `entities` and `migrations`, as classes or as globs, and `url` or host parts, often from `process.env`.
- **Entities** are classes with `@Entity()`. `@Entity("users")` or `@Entity({ name: "users" })` states the table: a `tables` finding. A bare `@Entity()` takes the name from the class through the naming strategy (default: the class name in snake case, `OrderItem` -> `order_item`). Not collected.
- **Migrations** are classes named `<Name><timestamp>` in files named `<timestamp>-<Name>.ts`, with `up(queryRunner)` and `down(queryRunner)`. When the data source gives a glob that matches source files, the folder is a unit of kind `typeorm-migrations` and one `migration` entry candidate.

## Where execution starts

`typeorm migration:run -d src/data-source.ts` from an npm script or deploy step, or `migrationsRun: true` in the data source, which migrates at start-up. `synchronize: true` changes the schema from the entities with no migrations: if it is there, say so on the store, and treat it as a risk in production.

## Links

- Visible: imports of entity classes, `@ManyToOne(() => User)` and `@JoinColumn` naming related entities, the data source module (the hub).
- Invisible: repositories arrive by dependency injection (`@InjectRepository(User)` in NestJS, `dataSource.getRepository(User)`), so which service touches which table is found by following the entity class, not a table name. Entity globs (`entities: ["dist/**/*.entity.js"]`) load classes that nothing imports.
- Migrations hold SQL in strings: `queryRunner.query('CREATE TABLE "users" ...')`. Tables there are not collected.

## Story skeleton

request -> controller -> service -> repository (`find`, `save`, a query builder) -> TypeORM builds SQL -> driver -> store -> entity objects -> response.

## Traps

- Globs in the data source often point at `dist/` (the build output). The sources are under `src/` at the same relative path. The survey gives no migration unit then: find the folder by hand.
- NestJS apps often configure TypeORM inline (`TypeOrmModule.forRoot({...})` in `app.module.ts`) and keep a `data-source.ts` only for the CLI. Both must agree. The pack is on wherever `typeorm` or `@nestjs/typeorm` is a dependency, and reads the engine from either place.
- Several data sources mean several stores. Entities belong to the one that lists them.
- What ran is recorded in the `migrations` table. That table is TypeORM's.
