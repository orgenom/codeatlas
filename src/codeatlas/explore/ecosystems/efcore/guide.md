# Field guide: Entity Framework Core

Assumes EF Core 6 to 9 with code-first migrations. Written from knowledge of the framework, not checked against the current docs.

## What the files mean

- **A `DbContext` class is one database as the code sees it.** Each `DbSet<Order> Orders` property is a table (named `Orders` unless `ToTable` or `[Table]` says otherwise) and `Order` is the row type. The survey lists each context under `runtime` as a `datastore` (`proof: efcore dbcontext`), with its tables, entity classes, provider (`engine`), connection string name and owning project.
- **Entities are plain classes.** Relations are navigation properties (`Order.Customer`, `Customer.Orders`). Mapping detail lives in `OnModelCreating` or in `IEntityTypeConfiguration<T>` classes, often one per entity in a `Configurations` folder.
- **`Migrations/` is the schema's history.** Each `20240101120000_Name.cs` has `Up` and `Down`. `*ModelSnapshot.cs` is the current model, generated: the best single file for the real table and column names. `*.Designer.cs` beside each migration is a generated copy and is left out.
- **The provider is a package and one call**: `UseSqlServer`, `UseNpgsql`, `UseSqlite`, `UseMySql`, `UseCosmos`, `UseInMemoryDatabase`. The connection string is looked up by name (`GetConnectionString("Default")`) in `appsettings.json` under `ConnectionStrings`, or in the environment as `ConnectionStrings__Default`. The survey collects names only, never values.

## Where execution starts

- EF starts nothing. Requests and background services use a context that the DI container hands them.
- Two exceptions, both in the survey: migrations applied by a person or a deployment step (`migration`), and the app migrating itself when it starts (`migrate-on-start`, `Database.Migrate()`), which decides deployment order.
- Seeding (`HasData`, or a seeder run at start-up) is part of the same start-up story.

## Links, and which are invisible

- **Visible:** `AddDbContext<T>` to the context file, the context to its entity classes, a mapping class to its entity, a snapshot to its context, table and connection string names in `literals`, and a `database` dependency from each project that registers a context.
- **Who uses the store is invisible to a regex.** A class takes `AppDbContext` (or a repository over it) in its constructor. Search for the context's class name to find every user.
- **Queries are LINQ**, translated to SQL at run time. `Include` pulls related tables. `FromSqlRaw`, `ExecuteSqlRaw` and Dapper beside EF are raw SQL: search for them, they bypass the model.
- **Conventions fill what is not written**: primary key `Id`, foreign key `CustomerId`, table name from the DbSet. A column may exist with no line naming it.
- **`SaveChanges` is the write.** Interceptors and overrides of `SaveChanges` (audit columns, soft delete, domain events, outbox) run on every write with no caller naming them.

## Story skeleton

Caller gets a scoped context from DI -> LINQ query or tracked change -> `SaveChangesAsync` -> interceptors -> provider turns it into SQL -> database -> entities materialised -> mapped to a response. Schema: model change -> `dotnet ef migrations add` -> migration file and snapshot -> `database update` or `Migrate()` at start-up.

## Traps

- The project that declares the context, the project that holds the migrations (`migrations_project`) and the project that registers it can be three different ones. The store belongs to the first. Say who else writes to it.
- Model the database as its own entity (a data store), not as the context class. Several contexts with the same connection string name are one database.
- Do not make an entity per table. Name the store and group tables by what they are for.
- A context deriving from the codebase's own base class is not detected. Search for `DbSet<` if `runtime` looks short.
- `UseInMemoryDatabase` in a test project is not the production store.
- The pack is on where a project file references an `EntityFrameworkCore` package. A project that gets EF only through `Directory.Packages.props` or a shared `.props` file is missed.
