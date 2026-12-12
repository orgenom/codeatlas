# Field guide: Alembic

Assumes Alembic 1.x. The pack is on where an `alembic.ini` has its `[alembic]` section (the classic layout; also Flask-Migrate, which keeps the ini inside `migrations/`) or a `pyproject.toml` has a `[tool.alembic]` table (1.16+). SQLAlchemy sits underneath: see `codeatlas guide sqlalchemy` and `codeatlas guide datastore`.

## What the files mean

- **`alembic.ini`** names the script folder (`script_location`) and sometimes the store (`sqlalchemy.url`). The stock file holds a placeholder (`driver://user:pass@localhost/dbname`), which proves nothing and is ignored. A real URL there appears as a `datastore` row.
- **`env.py`** is the program Alembic runs. It decides the URL (often from an environment variable, listed as a `datastore-env` literal) and imports the models' `metadata` (`target_metadata = Base.metadata`). That import is the link from the migration set to the models, and the survey resolves it like any Python import.
- **`versions/*.py`** are the revisions. Each has `revision`, `down_revision`, `upgrade()` and `downgrade()`.
- The survey makes the script folder a unit of kind `alembic-migrations`. `detail.order` lists the files oldest first, by following `down_revision`, not by file name. `heads` are the newest revisions, `bases` the first.

## Where execution starts

`alembic upgrade head`, run by a person, a CI or deploy step, a container's start command, or the application itself (`command.upgrade(cfg, "head")` in start-up code). The survey names `alembic.ini` (or the `pyproject.toml` that configures Alembic) as a `migration` entry candidate. Find the caller and cite it.

## Links

- Visible: each revision file references the file it builds on (`basis: name`). `op.create_table("x", ...)` is a `table` finding (`tables` in the survey), also when the name is on the next line. `env.py` imports the models.
- Invisible: autogenerate compares the models with a live database, so nothing in the text ties a revision to the model that caused it except the table name. `version_locations` (extra revision folders) is not read.

## Story skeleton

deploy -> `alembic upgrade head` -> `env.py` builds the engine from the URL -> revisions run in chain order -> the store's schema matches the models -> the application starts.

## Traps

- **More than one head** (`detail.branches`) means two revisions build on the same parent and `upgrade head` fails until someone merges them. Worth a note on the unit.
- File names carry a hash or a date and do not give the order. Use `detail.order`.
- Several `alembic.ini` files mean several migration sets, often one per service or per store.
- `op.execute("CREATE TABLE ...")` and tables made in data migrations are not collected.
- The models show the schema as it should be now. The revisions show how it got there. For the map, take tables from the models and ownership from the migration unit.
