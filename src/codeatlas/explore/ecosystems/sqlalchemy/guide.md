# Field guide: SQLAlchemy

Assumes SQLAlchemy 1.4 or 2.x (declarative models or Core tables), also through Flask-SQLAlchemy and SQLModel. The pack is on where a Python manifest lists `sqlalchemy`, `flask-sqlalchemy` or `sqlmodel`, or a module imports one.

Checked: 2026-12-12 against https://flask-sqlalchemy.readthedocs.io/en/stable/quickstart/ (table names from class names).

## What the files mean

- **A model** is a class with `__tablename__ = "users"` deriving from the declarative base (`Base`, `db.Model`, `SQLModel` with `table=True`). Each is a `tables` finding with its line. Without `__tablename__` the name comes from the class: SQLModel (`table=True`) lower-cases it (`Hero` -> `hero`), Flask-SQLAlchemy's `db.Model` turns CamelCase into snake_case (`OrderItem` -> `order_item`); the survey lists those too, with `detail.model`. An `__abstract__` model is no table. Core code writes `Table("users", metadata, ...)` instead.
- **The engine** is made once: `create_engine(url)` or `create_async_engine(url)`. A literal URL there is a `datastore` row. More often the URL comes from settings, and the variable is a `datastore-env` literal.
- **A session** (`Session`, `sessionmaker`, `async_sessionmaker`, `db.session`) is how code talks to the store. Where sessions are made and handed out (a FastAPI dependency, a context manager, a Flask extension) is the hub of the data layer.
- **Migrations** are Alembic's: see `codeatlas guide alembic`.

## Where execution starts

Nothing here starts on its own. Flows pass through: handler -> service or repository -> session -> store. `Base.metadata.create_all(engine)` at start-up creates tables without migrations: if it is there, say so on the store.

## Links

- Visible: imports of the model modules, `ForeignKey("users.id")` (a table name inside a string), and `relationship("Order")` (a class name inside a string).
- Invisible: which query touches which table. `session.query(User)`, `select(User)`, `session.get(User, id)` name the class, not the table: follow the class to its `__tablename__`. Lazy loading reads the store wherever an attribute is touched.
- The session a function uses is usually injected. The call that opens a transaction is rarely next to the query.

## Story skeleton

request -> dependency opens a session -> repository builds `select(...)` -> the engine sends SQL to the store -> rows become model objects -> commit or rollback -> response.

## Traps

- Table names from a naming mixin, or SQLModel's default (class name in lower case), are not collected. Check the base class before saying a model has no table.
- Abstract bases and mixins (`__abstract__ = True`) have no table.
- Two engines or binds (`__bind_key__`, several `create_engine` calls) mean two stores. Do not merge them.
- Reads and writes go on the unit that owns the calling code, with the model line as evidence. Do not draw one link per model.
