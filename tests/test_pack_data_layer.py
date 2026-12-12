"""The data-layer packs: SQL, migration tools, ORMs, and the stores a file proves.

The fixtures are small trees written inline. Long fixture lines are allowed here, as in
``tests/test_explore.py``, which has the same exemption in ``pyproject.toml``.
"""

# ruff: noqa: E501
from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.survey import survey_source


def _survey(root: Path, files: dict[str, str]) -> dict[str, Any]:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return survey_source("s", root)


def _packs(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def _literals(result: dict[str, Any], kind: str) -> set[tuple[str, str, int]]:
    return {(x["value"], x["path"], x["line"]) for x in _rows(result, kind)}


def _rows(result: dict[str, Any], kind: str) -> list[dict[str, Any]]:
    """Literals of a kind. Tables and collections a file defines are ``tables`` findings."""
    tables = [{**t, "value": t["name"]} for t in result.get("tables", []) if t["kind"] == kind]
    return [x for x in result["literals"] if x["kind"] == kind] + tables


def _unit(result: dict[str, Any], kind: str) -> dict[str, Any]:
    found = [u for u in result["units"] if u["kind"] == kind]
    assert len(found) == 1, [u["kind"] for u in result["units"]]
    return found[0]


def _stores(result: dict[str, Any]) -> list[dict[str, Any]]:
    return [r for r in result["runtime"] if r["kind"] == "datastore"]


def _migrations(result: dict[str, Any]) -> list[dict[str, Any]]:
    return [e for e in result["entry_points"] if e["what"] == "migration"]


def _refs(result: dict[str, Any]) -> dict[tuple[str, str], str]:
    return {(r[0], r[1]): r[3] for r in result["references"]}


#: A tree with nothing about data in it. No data-layer pack may switch on here.
PLAIN = {
    "pyproject.toml": '[project]\nname = "plain"\n',
    "plain/__init__.py": "",
    "plain/report.py": (
        "from rich.table import Table\n"
        'table = Table("Name", "Age")\n'
        'HOME = "https://example.com/docs"\n'
        'API_URL = "http://localhost:8000"\n'
    ),
    "package.json": '{"name": "web"}',
    "web/index.ts": 'export const type = "postgres-like words are not a store";\n',
    "config/settings.yaml": "file: other.yaml\npath: somewhere\n",
}

DATA_PACKS = {
    "sql", "alembic", "prisma", "drizzle", "knex", "sequelize", "typeorm", "flyway", "liquibase",
    "mongoose",
}  # fmt: skip


def test_nothing_about_data_switches_nothing_on(tmp_path: Path) -> None:
    result = _survey(tmp_path, PLAIN)
    assert not _packs(result) & DATA_PACKS
    # Nothing proves a store and nothing lists SQLAlchemy: both packs are off, not just silent.
    assert not _packs(result) & {"datastore", "sqlalchemy"}
    assert _stores(result) == []
    assert not [x for x in result["literals"] if x["kind"] == "datastore-env"]
    assert not result["tables"]
    assert not [u for u in result["units"] if "migration" in u["kind"]]


# -- sql ------------------------------------------------------------------------------------

SQL = {
    "services/billing/migrations/2_add_invoices.sql": (
        "CREATE TABLE IF NOT EXISTS billing.invoices (\n  id bigint primary key\n);\n"
        "create temporary table scratch (id int);\n"
    ),
    "services/billing/migrations/10_add_index.sql": "CREATE INDEX i ON invoices (id);\n",
    "services/billing/migrations/1_init.sql": (
        '-- first\nCREATE TABLE "customers" (\n  id serial primary key\n);\n'
    ),
    "services/ledger/db/migrate/000001_init.up.sql": "CREATE TABLE `entries` (id int);\n",
    "services/ledger/db/migrate/000001_init.down.sql": "DROP TABLE entries;\n",
    "services/ledger/db/migrate/000002_more.up.sql": "ALTER TABLE entries ADD note text;\n",
    "services/ledger/db/migrate/000002_more.down.sql": "ALTER TABLE entries DROP note;\n",
    "reports/top_customers.sql": "SELECT * FROM customers;\n",
    "schema.sql": "CREATE UNLOGGED TABLE [dbo].[audit_log] (id int);\n",
}


def test_sql_is_data_and_migration_folders_are_ordered_units(tmp_path: Path) -> None:
    result = _survey(tmp_path, SQL)
    assert "sql" in _packs(result)
    language = {x["language"]: x for x in result["languages"]}["sql"]
    assert language["role"] == "data" and not language["code"] and language["files"] == 9
    units = {u["path"]: u for u in result["units"] if u["kind"] == "sql-migrations"}
    assert set(units) == {"services/billing/migrations", "services/ledger/db/migrate"}
    billing = units["services/billing/migrations"]
    assert billing["name"] == "billing/migrations" and billing["tech"] == ["sql"]
    # By number, not by name: 2 comes before 10.
    assert billing["detail"] == {
        "files": 3,
        "ordering": "sequence",
        "first": "1_init.sql",
        "last": "10_add_index.sql",
    }
    ledger = units["services/ledger/db/migrate"]["detail"]
    assert (ledger["files"], ledger["down_files"]) == (2, 2)
    assert ledger["last"] == "000002_more.up.sql"
    entries = {(e["path"], e["count"], e["trigger_kind"]) for e in _migrations(result)}
    assert entries == {
        ("services/billing/migrations/1_init.sql", 3, "pipeline"),
        ("services/ledger/db/migrate/000001_init.up.sql", 2, "pipeline"),
    }


def test_sql_collects_created_tables_by_bare_name(tmp_path: Path) -> None:
    result = _survey(tmp_path, SQL)
    assert _literals(result, "table") == {
        ("invoices", "services/billing/migrations/2_add_invoices.sql", 1),
        ("customers", "services/billing/migrations/1_init.sql", 2),
        ("entries", "services/ledger/db/migrate/000001_init.up.sql", 1),
        ("audit_log", "schema.sql", 1),
    }, "schema prefix and quotes are dropped, temporary tables are left out"


# -- alembic and sqlalchemy -----------------------------------------------------------------

ALEMBIC = {
    "pyproject.toml": '[project]\nname = "shop"\n',
    "alembic.ini": (
        "[alembic]\nscript_location = %(here)s/db/alembic\n"
        "sqlalchemy.url = driver://user:pass@localhost/dbname\n"
    ),
    "db/alembic/env.py": (
        "import os\nfrom shop.models import Base\n"
        'url = os.environ["SHOP_DATABASE_URL"]\ntarget_metadata = Base.metadata\n'
    ),
    "db/alembic/script.py.mako": "",
    "db/alembic/versions/zz_9f1c_create_users.py": (
        '"""create users"""\nfrom alembic import op\n'
        "revision = '9f1c'\ndown_revision = None\n\n"
        "def upgrade():\n    op.create_table('users',\n        sa.Column('id', sa.Integer))\n"
    ),
    "db/alembic/versions/aa_b7e2_add_orders.py": (
        "from alembic import op\n"
        "revision: str = 'b7e2'\ndown_revision: Union[str, None] = '9f1c'\n\n"
        'def upgrade() -> None:\n    op.create_table(\n        "orders",\n    )\n'
        '    op.create_table("order_items", sa.Column("id", sa.Integer))\n'
    ),
    "db/alembic/versions/mm_c3d4_merge.py": (
        "revision = 'c3d4'\ndown_revision = ('b7e2', 'e5f6')  # merge\n"
    ),
    "db/alembic/versions/bb_e5f6_side.py": "revision = 'e5f6'\ndown_revision = '9f1c'\n",
    "shop/__init__.py": "",
    "shop/models.py": (
        "from sqlalchemy import Column, MetaData, Table\n"
        "from sqlalchemy.orm import DeclarativeBase\n\n"
        "class Base(DeclarativeBase):\n    pass\n\n"
        'class User(Base):\n    __tablename__ = "users"\n\n'
        'class Order(Base):\n    __tablename__: str = "orders"\n\n'
        "class Mixin:\n    __abstract__ = True\n\n"
        'audit = Table("audit", Base.metadata, Column("id"))\n'
        "metadata = MetaData()\n"
        "tags = Table('tags', metadata)\n"
    ),
}


def test_alembic_finds_the_environment_and_orders_the_chain(tmp_path: Path) -> None:
    result = _survey(tmp_path, ALEMBIC)
    assert {"alembic", "python"} <= _packs(result)
    unit = _unit(result, "alembic-migrations")
    assert (unit["path"], unit["manifest"], unit["tech"]) == (
        "db/alembic",
        "alembic.ini",
        ["alembic"],
    )
    detail = unit["detail"]
    assert detail["env"] == "db/alembic/env.py" and detail["revisions"] == 4
    # Order follows down_revision. The file names here sort the other way round.
    assert detail["order"] == [
        "zz_9f1c_create_users.py",
        "aa_b7e2_add_orders.py",
        "bb_e5f6_side.py",
        "mm_c3d4_merge.py",
    ]
    assert detail["heads"] == ["c3d4"] and detail["bases"] == ["9f1c"]
    assert "branches" not in detail
    # The python pack already names alembic.ini as the entry point. It is said once.
    assert [(e["name"], e["path"], e["trigger_kind"]) for e in _migrations(result)] == [
        ("alembic", "alembic.ini", "pipeline")
    ]
    # The stock placeholder URL proves nothing.
    assert _stores(result) == []
    assert _literals(result, "datastore-env") == {("SHOP_DATABASE_URL", "db/alembic/env.py", 3)}


def test_alembic_revisions_reference_what_they_build_on(tmp_path: Path) -> None:
    refs = _refs(_survey(tmp_path, ALEMBIC))
    versions = "db/alembic/versions/"
    assert (
        refs[(versions + "aa_b7e2_add_orders.py", versions + "zz_9f1c_create_users.py")] == "name"
    )
    assert refs[(versions + "mm_c3d4_merge.py", versions + "aa_b7e2_add_orders.py")] == "name"
    assert refs[(versions + "mm_c3d4_merge.py", versions + "bb_e5f6_side.py")] == "name"
    assert refs[("db/alembic/env.py", "shop/models.py")] == "path"  # from the python pack


def test_two_alembic_heads_are_flagged(tmp_path: Path) -> None:
    files = {k: v for k, v in ALEMBIC.items() if "merge" not in k}
    detail = _unit(_survey(tmp_path, files), "alembic-migrations")["detail"]
    assert detail["heads"] == ["b7e2", "e5f6"] and detail["branches"] is True


def test_flask_migrate_keeps_the_ini_inside_the_folder(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "migrations/alembic.ini": "[alembic]\n",
        "migrations/env.py": "config = None\n",
        "migrations/versions/1a_init.py": "revision = '1a'\ndown_revision = None\n",
    })  # fmt: skip
    unit = _unit(result, "alembic-migrations")
    assert unit["path"] == "migrations" and unit["detail"]["revisions"] == 1


def test_tables_from_models_and_migrations(tmp_path: Path) -> None:
    result = _survey(tmp_path, ALEMBIC)
    tables = _literals(result, "table")
    models, versions = "shop/models.py", "db/alembic/versions/"
    assert tables == {
        ("users", models, 8),
        ("orders", models, 11),
        ("audit", models, 16),
        ("tags", models, 18),
        ("users", versions + "zz_9f1c_create_users.py", 7),
        ("orders", versions + "aa_b7e2_add_orders.py", 7),  # the name on the next line
        ("order_items", versions + "aa_b7e2_add_orders.py", 9),
    }


def test_alembic_configured_only_in_pyproject(tmp_path: Path) -> None:
    files = {k: v for k, v in ALEMBIC.items() if k != "alembic.ini"}
    files["pyproject.toml"] += '\n[tool.alembic]\nscript_location = "%(here)s/db/alembic"\n'
    result = _survey(tmp_path, files)
    assert "alembic" in _packs(result)
    unit = _unit(result, "alembic-migrations")
    assert unit["path"] == "db/alembic" and unit["manifest"] == "pyproject.toml"
    assert unit["detail"]["revisions"] == 4
    assert [(e["name"], e["path"], e["line"]) for e in _migrations(result)] == [
        ("alembic", "pyproject.toml", 4)
    ]


def test_alembic_is_off_without_its_configuration(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "pyproject.toml": '[project]\nname = "x"\n\n[tool.ruff]\nline-length = 100\n',
        "alembic.ini": "; an empty file that only shares the name\n",
        "x/versions/a1_init.py": "revision = 'a1'\ndown_revision = None\n",
    })  # fmt: skip
    assert "alembic" not in _packs(result)


def test_sqlalchemy_is_on_by_dependency_or_import_and_needs_no_alembic(tmp_path: Path) -> None:
    model = 'class Thing(Base):\n    __tablename__ = "things"\n'
    off = _survey(tmp_path / "off", {"app/models.py": model, "requirements.txt": "requests\n"})
    assert "sqlalchemy" not in _packs(off) and not _literals(off, "table")
    for number, manifest in enumerate([
        {"requirements.txt": "SQLAlchemy>=2.0\n"}, {"requirements.txt": "Flask-SQLAlchemy\n"},
        {"pyproject.toml": '[project]\nname = "x"\ndependencies = ["sqlmodel"]\n'},
        {"app/base.py": "from sqlalchemy.orm import DeclarativeBase\n"},
    ]):  # fmt: skip
        on = _survey(tmp_path / str(number), {"app/models.py": model, **manifest})
        assert {"sqlalchemy", "python"} <= _packs(on), manifest
        assert _literals(on, "table") == {("things", "app/models.py", 2)}

    result = _survey(tmp_path / "db", {
        "app/models.py": model,
        "app/db.py": 'from sqlalchemy import create_engine\n\nengine = create_engine("sqlite:///./data/app.db")\n',
    })  # fmt: skip
    assert "alembic" not in _packs(result) and "datastore" in _packs(result)
    assert _literals(result, "table") == {("things", "app/models.py", 2)}
    assert [(s["name"], s["detail"]["engine"]) for s in _stores(result)] == [("app.db", "sqlite")]


def test_datastore_presence_rows_match_what_detect_reads() -> None:
    from codeatlas.explore.ecosystems import ecosystems
    from codeatlas.explore.ecosystems.datastore import detect

    pack = ecosystems()["datastore"]
    assert not pack.always and not pack.markers
    assert {rule.contains for rule in pack.evidence} == {detect.PRESENT}
    assert {rule.file for rule in pack.evidence} == (
        {f"*{suffix}" for suffix in detect.SUFFIXES} | set(detect.PRESENT_FILES)
    )


def test_datastore_is_on_only_where_a_store_is_proven(tmp_path: Path) -> None:
    on = [
        {"settings.py": 'URL = "postgresql://localhost/shop"\n'},
        {"deploy/app.env": "ORDERS_DB_DSN=\n"},
        {".env.example": "REDIS_URL=\n"},
        {"config.yml": "cache: rediss://cache:6380\n"},
    ]
    for number, files in enumerate(on):
        assert "datastore" in _packs(_survey(tmp_path / f"on{number}", files)), files
    off = [
        {"client.py": 'API = "https://api.example.com/v1"\nDB_HOST = "db"\n'},
        {"README.md": "Set DATABASE_URL to postgresql://localhost/shop\n"},
        {"notes.txt": "redis://cache\n"},
    ]
    for number, files in enumerate(off):
        assert "datastore" not in _packs(_survey(tmp_path / f"off{number}", files)), files


# -- datastore ------------------------------------------------------------------------------

STORES = {
    "deploy/example.env": (
        "DATABASE_URL=postgresql://shop:s3cret@db.internal:5432/shop?sslmode=require\n"
        "REDIS_URL=redis://cache:6379/0\n"
        "API_URL=https://api.example.com\n"
    ),
    "app/settings.py": (
        "import os\n"
        'DATABASE_URL = os.getenv("DATABASE_URL", "postgresql+asyncpg://shop:s3cret@localhost/shop")\n'
        'ANALYTICS = f"mysql://{user}:{password}@{host}/{name}"\n'
        'TEST = "sqlite:///:memory:"\n'
        'print(os.environ["DATABASE_URL"])\n'
    ),
    "app/application.properties": (
        "spring.datasource.url=jdbc:sqlserver://sql01:1433;databaseName=Orders;encrypt=true\n"
    ),
    "docs/setup.md": "Set DATABASE_URL to mongodb://localhost/ignored\n",
}


def test_a_store_needs_a_url_and_is_listed_once(tmp_path: Path) -> None:
    result = _survey(tmp_path, STORES)
    stores = {(s["detail"]["engine"], s["name"]): s for s in _stores(result)}
    assert set(stores) == {
        ("postgresql", "shop"),
        ("redis", "redis"),
        ("mysql", "mysql"),
        ("sqlserver", "Orders"),
    }, "prose is not read, sqlite in memory is no store, a templated URL keeps only its engine"
    shop = stores[("postgresql", "shop")]
    assert (shop["path"], shop["line"]) == ("app/settings.py", 2)  # where it is first seen
    assert shop["detail"] == {
        "engine": "postgresql",
        "database": "shop",
        "host": "localhost",
        "proof": "connection url",
        "seen": 2,
        "files": ["app/settings.py", "deploy/example.env"],
        "url_env": "DATABASE_URL",
    }
    # Where no variable names the URL, the setting it is assigned to says what it is for.
    assert stores[("mysql", "mysql")]["detail"]["setting"] == "ANALYTICS"
    assert stores[("sqlserver", "Orders")]["detail"]["setting"] == "spring.datasource.url"
    assert stores[("sqlserver", "Orders")]["detail"]["host"] == "sql01"
    assert stores[("mysql", "mysql")]["detail"]["host"] is None


def test_credentials_never_reach_the_survey(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "config.yml": (
            "primary: postgres://admin:p@ss/w0rd?x@pg.example.net/main\n"
            "replica: mysql://reader:hunter2@10.0.0.5:3306/main_ro?ssl=true\n"
        ),
    })  # fmt: skip
    text = repr([s for s in _stores(result)])
    for secret in ("admin", "p@ss", "w0rd", "reader", "hunter2"):
        assert secret not in text
    assert {s["name"] for s in _stores(result)} == {"main", "main_ro"}


def test_variables_that_carry_a_connection_string(tmp_path: Path) -> None:
    result = _survey(tmp_path, STORES)
    assert _literals(result, "datastore-env") == {
        ("DATABASE_URL", "deploy/example.env", 1),
        ("REDIS_URL", "deploy/example.env", 2),
        ("DATABASE_URL", "app/settings.py", 2),  # once per file, at its first line
    }


# -- prisma ---------------------------------------------------------------------------------

PRISMA = {
    "package.json": '{"name": "api", "dependencies": {"@prisma/client": "6"}}',
    "prisma/schema.prisma": (
        "generator client {\n"
        '  provider = "prisma-client-js"\n'
        '  output   = "../src/generated/prisma"\n'
        "}\n\n"
        "datasource db {\n"
        '  provider  = "postgresql"\n'
        '  url       = env("DATABASE_URL")\n'
        '  directUrl = env("DIRECT_URL")\n'
        "}\n\n"
        "model User {\n  id    Int    @id\n  posts Post[]\n\n"
        '  @@map("users")\n}\n\n'
        "model Post {\n  id       Int  @id\n  author   User @relation(fields: [authorId], references: [id])\n"
        "  authorId Int\n}\n\n"
        "enum Role {\n  USER\n  ADMIN\n}\n"
    ),
    "prisma/migrations/migration_lock.toml": 'provider = "postgresql"\n',
    "prisma/migrations/20240102090000_add_posts/migration.sql": 'CREATE TABLE "Post" (\n  "id" SERIAL\n);\n',
    "prisma/migrations/20240101120000_init/migration.sql": 'CREATE TABLE "users" (\n  "id" SERIAL\n);\n',
    "src/generated/prisma/index.js": "module.exports = {};\n",
    "src/generated/prisma/schema.prisma": 'datasource db {\n  provider = "postgresql"\n}\n',
    "src/db.ts": 'import { PrismaClient } from "./generated/prisma";\nexport const prisma = new PrismaClient();\n',
}


def test_prisma_datasource_proves_the_store(tmp_path: Path) -> None:
    result = _survey(tmp_path, PRISMA)
    assert {"prisma", "sql"} <= _packs(result)
    assert {x["language"]: x["role"] for x in result["languages"]}["prisma"] == "data"
    assert _stores(result) == [{
        "kind": "datastore",
        "name": "postgresql",
        "path": "prisma/schema.prisma",
        "line": 6,
        "detail": {
            "engine": "postgresql",
            "proof": "prisma datasource",
            "models": 2,
            "url_env": "DATABASE_URL",
        },
    }]  # fmt: skip
    assert _literals(result, "datastore-env") == {
        ("DATABASE_URL", "prisma/schema.prisma", 8),
        ("DIRECT_URL", "prisma/schema.prisma", 9),
    }


def test_prisma_models_are_tables_and_migrations_one_entry(tmp_path: Path) -> None:
    result = _survey(tmp_path, PRISMA)
    schema, migrations = "prisma/schema.prisma", "prisma/migrations/"
    assert _literals(result, "table") == {
        ("users", schema, 12),  # @@map wins over the model name
        ("Post", schema, 19),
        ("users", migrations + "20240101120000_init/migration.sql", 1),
        ("Post", migrations + "20240102090000_add_posts/migration.sql", 1),
    }
    unit = _unit(result, "prisma-schema")
    assert (unit["name"], unit["path"], unit["manifest"]) == ("prisma", "prisma", schema)
    assert unit["tech"] == ["prisma", "postgresql"]
    assert unit["detail"] == {
        "engine": "postgresql",
        "models": 2,
        "client": ["prisma-client-js"],
        "migrations": 2,
        "migrations_in": "prisma/migrations",
        "ordering": "timestamp",
        "first": "20240101120000_init/migration.sql",
        "last": "20240102090000_add_posts/migration.sql",
    }
    # One candidate for the whole folder, and the sql pack leaves Prisma's folder alone.
    assert [(e["path"], e["count"], e["trigger_kind"]) for e in _migrations(result)] == [
        (migrations + "20240101120000_init/migration.sql", 2, "pipeline")
    ]
    assert not [u for u in result["units"] if u["kind"] == "sql-migrations"]


def test_prisma_generated_client_is_ignored(tmp_path: Path) -> None:
    result = _survey(tmp_path, PRISMA)
    assert not [f for f in result["files"] if f.startswith("src/generated/prisma")]
    assert "prisma pack" in {d["rule"] for d in result["ignored"]}


def test_prisma_on_mongodb_has_collections(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "db/schema.prisma": (
            'datasource db {\n  provider = "mongodb"\n  url = env("MONGO_URL")\n}\n'
            "model Event {\n  id String @id\n}\n"
        ),
    })  # fmt: skip
    assert _literals(result, "collection") == {("Event", "db/schema.prisma", 5)}
    assert _literals(result, "table") == set()
    assert _unit(result, "prisma-schema")["detail"]["migrations"] == 0
    assert _migrations(result) == []


# -- flyway ---------------------------------------------------------------------------------

FLYWAY = {
    "pom.xml": "<project/>\n",
    "src/main/resources/db/migration/V1__init.sql": "CREATE TABLE accounts (id bigint);\n",
    "src/main/resources/db/migration/V2__add_ledger.sql": "CREATE TABLE ledger (id bigint);\n",
    "src/main/resources/db/migration/V10__indexes.sql": "CREATE INDEX i ON ledger (id);\n",
    "src/main/resources/db/migration/V1.1__fix.sql": "ALTER TABLE accounts ADD name text;\n",
    "src/main/resources/db/migration/U2__add_ledger.sql": "DROP TABLE ledger;\n",
    "src/main/resources/db/migration/R__views.sql": "CREATE OR REPLACE VIEW v AS SELECT 1;\n",
    "src/main/resources/application.properties": (
        "spring.datasource.url=jdbc:postgresql://localhost:5432/bank\n"
    ),
}


def test_flyway_orders_by_version(tmp_path: Path) -> None:
    result = _survey(tmp_path, FLYWAY)
    assert {"flyway", "sql"} <= _packs(result)
    unit = _unit(result, "flyway-migrations")
    folder = "src/main/resources/db/migration"
    assert (unit["path"], unit["manifest"]) == (folder, folder + "/V1__init.sql")
    assert unit["name"] == "db/migration" and unit["tech"] == ["flyway", "sql"]
    assert unit["detail"] == {
        "versioned": 4,
        "repeatable": 1,
        "undo": 1,
        "ordering": "version",
        "first": "V1__init.sql",
        "last": "V10__indexes.sql",
        "latest_version": "10",
    }
    assert [(e["path"], e["count"], e["trigger_kind"]) for e in _migrations(result)] == [
        (folder + "/V1__init.sql", 6, "pipeline")
    ]
    # Flyway's folder is called `migration`: the sql pack must not claim it as well.
    assert not [u for u in result["units"] if u["kind"] == "sql-migrations"]
    assert {t[0] for t in _literals(result, "table")} == {"accounts", "ledger"}
    assert [(s["name"], s["detail"]["engine"]) for s in _stores(result)] == [("bank", "postgresql")]


# -- liquibase ------------------------------------------------------------------------------

_XML = '<?xml version="1.0"?>\n<databaseChangeLog xmlns="http://www.liquibase.org/xml/ns/dbchangelog">\n'
LIQUIBASE = {
    "src/main/resources/db/changelog/db.changelog-master.xml": (
        _XML
        + '  <include file="db/changelog/changes/002-orders.xml"/>\n'
        + '  <include file="changes/001-users.xml" relativeToChangelogFile="true"/>\n'
        + '  <include file="db/changelog/changes/003-audit.yaml"/>\n'
        + "</databaseChangeLog>\n"
    ),
    "src/main/resources/db/changelog/changes/001-users.xml": (
        _XML
        + '  <changeSet id="1" author="ann">\n    <createTable tableName="users">\n'
        + '      <column name="id" type="bigint"/>\n    </createTable>\n  </changeSet>\n'
        + '  <changeSet id="2" author="ann">\n    <addColumn tableName="users"/>\n  </changeSet>\n'
        + "</databaseChangeLog>\n"
    ),
    "src/main/resources/db/changelog/changes/002-orders.xml": (
        _XML
        + '  <changeSet id="3" author="bob">\n'
        + '    <createTable schemaName="shop" tableName="orders"/>\n  </changeSet>\n'
        + "</databaseChangeLog>\n"
    ),
    "src/main/resources/db/changelog/changes/003-audit.yaml": (
        "databaseChangeLog:\n  - changeSet:\n      id: 4\n      author: cy\n      changes:\n"
        "        - createTable:\n            tableName: audit_log\n            columns: []\n"
        "        - addColumn:\n            tableName: users\n"
    ),
    "src/main/resources/logback.xml": '<configuration><include file="other.xml"/></configuration>\n',
    "src/main/resources/other.xml": "<included/>\n",
    "deploy/values.yaml": "file: db/changelog/changes/003-audit.yaml\n",
}


def test_liquibase_finds_the_root_and_follows_includes(tmp_path: Path) -> None:
    result = _survey(tmp_path, LIQUIBASE)
    assert "liquibase" in _packs(result)
    folder = "src/main/resources/db/changelog"
    unit = _unit(result, "liquibase-changelog")
    assert (unit["path"], unit["manifest"]) == (folder, folder + "/db.changelog-master.xml")
    assert unit["detail"] == {
        "changelogs": 4,
        "change_sets": 4,
        "format": "xml",
        # The order of the include lines, not of the file names.
        "order": ["changes/002-orders.xml", "changes/001-users.xml", "changes/003-audit.yaml"],
    }
    assert [(e["name"], e["count"], e["trigger_kind"]) for e in _migrations(result)] == [
        (folder + "/db.changelog-master.xml", 4, "pipeline")
    ]
    refs = _refs(result)
    master = folder + "/db.changelog-master.xml"
    for included in ("001-users.xml", "002-orders.xml", "003-audit.yaml"):
        assert refs[(master, f"{folder}/changes/{included}")] == "path"
    # Only changelogs answer: a logback include and a `file:` key in other YAML are not ours.
    assert not [
        pair for pair in refs if pair[0] in ("src/main/resources/logback.xml", "deploy/values.yaml")
    ]


def test_liquibase_is_switched_on_by_content_under_any_name(tmp_path: Path) -> None:
    on = _survey(tmp_path / "on", {"schema/history.xml": _XML + "</databaseChangeLog>\n"})
    assert "liquibase" in _packs(on)
    sql = "--liquibase formatted sql\n--changeset ann:1\nCREATE TABLE a (id int);\n"
    assert "liquibase" in _packs(_survey(tmp_path / "sql", {"schema/one.sql": sql}))
    # The conventional folder and a word in a comment prove nothing.
    off = _survey(tmp_path / "off", {
        "src/main/resources/db/changelog/README.md": "# notes\n",
        "src/main/resources/db/changelog/seed.sql": "-- not a databaseChangeLog\nINSERT INTO a VALUES (1);\n",
        "CHANGELOG.yaml": "releases:\n  - version: 1.0.0\n",
    })  # fmt: skip
    assert "liquibase" not in _packs(off)


def test_liquibase_tables_from_xml_and_yaml(tmp_path: Path) -> None:
    result = _survey(tmp_path, LIQUIBASE)
    changes = "src/main/resources/db/changelog/changes/"
    assert _literals(result, "table") == {
        ("users", changes + "001-users.xml", 4),
        ("orders", changes + "002-orders.xml", 4),
        ("audit_log", changes + "003-audit.yaml", 7),
    }, "addColumn names a table too, and is not a creation"


def test_liquibase_formatted_sql_and_include_all(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "db/changelog/db.changelog-root.yaml": (
            "databaseChangeLog:\n  - includeAll:\n      path: db/changelog/migrations/\n"
        ),
        "db/changelog/migrations/02-b.sql": (
            "--liquibase formatted sql\n--changeset ann:2\nCREATE TABLE b (id int);\n"
        ),
        "db/changelog/migrations/01-a.sql": (
            "--liquibase formatted sql\n--changeset ann:1\nCREATE TABLE a (id int);\n"
            "--changeset ann:1b\nALTER TABLE a ADD x int;\n"
        ),
    })  # fmt: skip
    unit = _unit(result, "liquibase-changelog")
    assert unit["detail"]["change_sets"] == 3 and unit["detail"]["format"] == "yaml"
    assert unit["detail"]["order"] == ["migrations/01-a.sql", "migrations/02-b.sql"]
    # The folder is called `migrations`, and still the sql pack leaves Liquibase's files alone.
    assert not [u for u in result["units"] if u["kind"] == "sql-migrations"]
    assert {t[0] for t in _literals(result, "table")} == {"a", "b"}  # from the sql pack


# -- node ORMs ------------------------------------------------------------------------------

DRIZZLE = {
    "package.json": '{"name": "app", "dependencies": {"drizzle-orm": "1"}}',
    "drizzle.config.ts": (
        'import { defineConfig } from "drizzle-kit";\n'
        "export default defineConfig({\n"
        '  dialect: "postgresql",\n  schema: "./src/db/schema.ts",\n  out: "./drizzle/migrations",\n'
        "  dbCredentials: { url: process.env.DATABASE_URL! },\n});\n"
    ),
    "src/db/schema.ts": (
        'import { pgTable, serial } from "drizzle-orm/pg-core";\n'
        'export const users = pgTable("users", { id: serial("id") });\n'
        "export const orders = pgTable(\n  'orders',\n  {},\n);\n"
    ),
    "src/db/index.ts": 'import * as schema from "./schema";\nexport const db = drizzle(pool, { schema });\n',
    "drizzle/migrations/0000_init.sql": 'CREATE TABLE "users" (id serial);\n',
    "drizzle/migrations/0001_orders.sql": 'CREATE TABLE "orders" (id serial);\n',
    "drizzle/migrations/meta/_journal.json": '{"entries": []}\n',
    "drizzle/migrations/meta/0000_snapshot.json": "{}\n",
}


def test_drizzle_config_proves_the_dialect(tmp_path: Path) -> None:
    result = _survey(tmp_path, DRIZZLE)
    assert {"drizzle", "node"} <= _packs(result)
    assert [(s["name"], s["path"], s["line"], s["detail"]) for s in _stores(result)] == [
        ("postgresql", "drizzle.config.ts", 3, {"engine": "postgresql", "proof": "drizzle dialect"})
    ]
    assert _literals(result, "datastore-env") == {("DATABASE_URL", "drizzle.config.ts", 6)}
    unit = _unit(result, "drizzle-migrations")
    assert (unit["path"], unit["manifest"]) == ("drizzle/migrations", "drizzle.config.ts")
    assert unit["detail"] == {
        "files": 2,
        "ordering": "sequence",
        "first": "0000_init.sql",
        "last": "0001_orders.sql",
    }
    assert [(e["path"], e["count"]) for e in _migrations(result)] == [
        ("drizzle/migrations/0000_init.sql", 2)
    ]
    assert not [u for u in result["units"] if u["kind"] == "sql-migrations"]
    assert ("users", "src/db/schema.ts", 2) in _literals(result, "table")
    assert ("orders", "src/db/schema.ts", 3) not in _literals(
        result, "table"
    )  # name on the next line
    assert "drizzle/migrations/meta/_journal.json" in result["files"]
    assert "drizzle/migrations/meta/0000_snapshot.json" not in result["files"]
    assert _refs(result)[("src/db/index.ts", "src/db/schema.ts")] == "path"  # from the node pack


KNEX = {
    "package.json": '{"name": "svc", "dependencies": {"knex": "3"}}',
    "knexfile.js": (
        "module.exports = {\n"
        "  development: { client: 'sqlite3', connection: { filename: './dev.sqlite3' } },\n"
        "  production: {\n    client: 'pg',\n    connection: process.env.DATABASE_URL,\n"
        "    migrations: { directory: './db/migrations' },\n"
        "    seeds: { directory: './db/seeds' },\n  },\n"
        "  staging: { client: 'postgresql' },\n};\n"
    ),
    "db/migrations/20240105101500_create_users.js": (
        "exports.up = (knex) =>\n  knex.schema.createTable('users', (t) => { t.increments(); });\n"
        "exports.down = (knex) => knex.schema.dropTable('users');\n"
    ),
    "db/migrations/20240301080000_create_teams.js": (
        'exports.up = (knex) => knex.schema.createTableIfNotExists("teams", () => {});\n'
    ),
    "db/seeds/01_users.js": "exports.seed = async (knex) => { await knex('users').insert([]); };\n",
}


def test_knex_clients_and_migration_folder(tmp_path: Path) -> None:
    result = _survey(tmp_path, KNEX)
    assert {"knex", "node"} <= _packs(result)
    # Three environments, two engines: `pg` and `postgresql` are one.
    assert [(s["name"], s["line"], s["detail"]["proof"]) for s in _stores(result)] == [
        ("sqlite", 2, "knex client"),
        ("postgresql", 4, "knex client"),
    ]
    unit = _unit(result, "knex-migrations")
    assert (unit["path"], unit["manifest"]) == ("db/migrations", "knexfile.js")
    assert unit["detail"]["files"] == 2 and unit["detail"]["ordering"] == "timestamp"
    assert unit["detail"]["last"] == "20240301080000_create_teams.js"
    assert [(e["path"], e["count"], e["trigger_kind"]) for e in _migrations(result)] == [
        ("db/migrations/20240105101500_create_users.js", 2, "pipeline")
    ]
    assert _literals(result, "table") == {
        ("users", "db/migrations/20240105101500_create_users.js", 2),
        ("teams", "db/migrations/20240301080000_create_teams.js", 1),
    }
    assert _literals(result, "datastore-env") == {("DATABASE_URL", "knexfile.js", 5)}


SEQUELIZE = {
    "package.json": '{"name": "svc", "dependencies": {"sequelize": "6"}}',
    ".sequelizerc": (
        "const path = require('path');\nmodule.exports = {\n"
        "  'config': path.resolve('src', 'config', 'database.json'),\n"
        "  'migrations-path': path.resolve('src', 'db', 'migrations'),\n};\n"
    ),
    "src/config/database.json": (
        '{\n  "development": {"dialect": "sqlite", "storage": "dev.sqlite"},\n'
        '  "production": {"use_env_variable": "DATABASE_URL", "dialect": "postgres"}\n}\n'
    ),
    "src/db/migrations/20240101000000-create-user.js": (
        "module.exports = {\n  async up(queryInterface, Sequelize) {\n"
        "    await queryInterface.createTable('Users', { id: Sequelize.INTEGER });\n  },\n};\n"
    ),
    "src/models/user.js": (
        "module.exports = (sequelize, DataTypes) =>\n"
        "  sequelize.define('User', {}, { tableName: 'Users' });\n"
    ),
}


def test_sequelize_reads_its_rc_file(tmp_path: Path) -> None:
    result = _survey(tmp_path, SEQUELIZE)
    assert {"sequelize", "node"} <= _packs(result) and "knex" not in _packs(result)
    assert [(s["name"], s["path"], s["line"]) for s in _stores(result)] == [
        ("sqlite", "src/config/database.json", 2),
        ("postgresql", "src/config/database.json", 3),
    ]
    assert _literals(result, "datastore-env") == {("DATABASE_URL", "src/config/database.json", 3)}
    unit = _unit(result, "sequelize-migrations")
    assert (unit["path"], unit["manifest"]) == ("src/db/migrations", ".sequelizerc")
    assert _literals(result, "table") == {
        ("Users", "src/db/migrations/20240101000000-create-user.js", 3),
        ("Users", "src/models/user.js", 2),
    }
    assert len(_migrations(result)) == 1


def test_knex_and_sequelize_do_not_list_a_table_twice(tmp_path: Path) -> None:
    result = _survey(tmp_path, {**KNEX, **SEQUELIZE})
    assert {"knex", "sequelize"} <= _packs(result)
    tables = [x for x in result["literals"] if x["kind"] == "table"]
    assert len(tables) == len({(x["value"], x["path"], x["line"]) for x in tables})


TYPEORM = {
    "package.json": '{"name": "svc", "dependencies": {"typeorm": "0.3"}}',
    "src/data-source.ts": (
        'import { DataSource } from "typeorm";\n'
        "export const AppDataSource = new DataSource({\n"
        '  type: "postgres",\n  url: process.env.DATABASE_URL,\n'
        '  entities: [__dirname + "/entity/*.ts"],\n'
        '  migrations: ["migration/*.ts"],\n});\n'
    ),
    "src/entity/user.ts": (
        'import { Entity } from "typeorm";\n'
        '@Entity("users")\nexport class User {}\n'
        "@Entity({ schema: 'crm', name: 'accounts' })\nexport class Account {}\n"
        "@Entity()\nexport class OrderItem {}\n"
    ),
    "src/migration/1704067200000-Init.ts": (
        "export class Init1704067200000 implements MigrationInterface {\n"
        "  async up(q) { await q.query('CREATE TABLE \"users\" (id int)'); }\n}\n"
    ),
    "src/migration/1706745600000-AddAccounts.ts": "export class AddAccounts1706745600000 {}\n",
    "src/migration/types.d.ts": "export {};\n",
}


def test_typeorm_data_source_entities_and_migrations(tmp_path: Path) -> None:
    result = _survey(tmp_path, TYPEORM)
    assert {"typeorm", "node"} <= _packs(result)
    assert [(s["name"], s["path"], s["line"], s["detail"]["proof"]) for s in _stores(result)] == [
        ("postgresql", "src/data-source.ts", 3, "typeorm type")
    ]
    assert _literals(result, "table") == {
        ("users", "src/entity/user.ts", 2),
        ("accounts", "src/entity/user.ts", 4),
    }, "a bare @Entity() has no literal name"
    unit = _unit(result, "typeorm-migrations")
    assert (unit["path"], unit["manifest"]) == ("src/migration", "src/data-source.ts")
    assert unit["detail"] == {
        "files": 2,
        "ordering": "timestamp",
        "first": "1704067200000-Init.ts",
        "last": "1706745600000-AddAccounts.ts",
    }
    assert [(e["count"], e["trigger_kind"]) for e in _migrations(result)] == [(2, "pipeline")]


def test_node_orms_are_on_by_the_dependency_alone(tmp_path: Path) -> None:
    """No kit config, no .sequelizerc, no data-source file: the dependency line is enough."""
    result = _survey(tmp_path, {
        "package.json": (
            '{"name": "api", "dependencies": {\n  "drizzle-orm": "^0.44.0",\n'
            '  "sequelize": "^6.37.0",\n  "@nestjs/typeorm": "^11.0.0"\n}}'
        ),
        "src/schema.ts": 'export const users = pgTable("users", {});\n',
        "src/app.module.ts": (
            "@Module({ imports: [\n  TypeOrmModule.forRoot({\n    type: 'mysql',\n  }),\n] })\n"
            "export class AppModule {}\n"
        ),
        "src/account.entity.ts": '@Entity("accounts")\nexport class Account {}\n',
        "config/config.json": '{"production": {"dialect": "postgres"}}\n',
        "migrations/20240101000000-init.js": (
            "module.exports = { up: (queryInterface) => queryInterface.createTable('Invoices', {}) };\n"
        ),
    })  # fmt: skip
    assert {"drizzle", "sequelize", "typeorm"} <= _packs(result) and "knex" not in _packs(result)
    assert _literals(result, "table") == {
        ("users", "src/schema.ts", 1),
        ("accounts", "src/account.entity.ts", 1),
        ("Invoices", "migrations/20240101000000-init.js", 1),
    }
    assert {(s["name"], s["path"], s["detail"]["proof"]) for s in _stores(result)} == {
        ("mysql", "src/app.module.ts", "typeorm type"),
        ("postgresql", "config/config.json", "sequelize dialect"),
    }
    unit = _unit(result, "sequelize-migrations")
    assert (unit["path"], unit["manifest"]) == ("migrations", "package.json")


def test_a_script_or_a_file_name_alone_switches_no_node_orm_on(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "package.json": (
            '{"name": "x", "scripts": {\n  "knex": "knex --knexfile db.js",\n'
            '  "typeorm": "typeorm-ts-node-commonjs",\n  "sequelize": "sequelize-cli"\n},\n'
            ' "dependencies": {"drizzle-zod-like": "1"}}'
        ),
        "src/data-source.ts": 'export const source = { type: "postgres" };\n',
        "src/models.ts": "const options = { tableName: 'not_listed' };\n@Entity('nor_this')\nclass A {}\n",
        "migrations/1_init.js": "exports.up = (k) => k.schema.createTable('nor_that', () => {});\n",
    })  # fmt: skip
    assert not _packs(result) & {"drizzle", "knex", "sequelize", "typeorm"}
    assert not _literals(result, "table") and _stores(result) == []


# -- every pack -----------------------------------------------------------------------------


def test_each_pack_has_a_short_guide_and_typed_entries() -> None:
    from codeatlas.explore.ecosystems import ecosystems
    from codeatlas.explore.survey import TRIGGER_KINDS

    packs = ecosystems()
    for name in DATA_PACKS | {"datastore", "sqlalchemy"}:
        pack = packs[name]
        assert pack.guide is not None, name
        assert len(pack.guide.read_text(encoding="utf-8").splitlines()) <= 40, name
        for rule in pack.entries:
            assert rule.trigger and rule.trigger_kind in TRIGGER_KINDS, name
    assert not packs["datastore"].always and not packs["sqlalchemy"].always
    assert packs["sqlalchemy"].requires == ["python"] and packs["sqlalchemy"].evidence
    assert packs["alembic"].requires == ["python"] and packs["flyway"].requires == ["sql"]
    for name in ("drizzle", "knex", "sequelize", "typeorm"):
        assert packs[name].requires == ["node", "datastore"], name
        assert not packs[name].markers and packs[name].evidence, name


def test_mongoose_models_are_collections(tmp_path: Path) -> None:
    result = _survey(
        tmp_path,
        {
            "package.json": '{"name": "api", "dependencies": {"mongoose": "^8.0.0"}}',
            "src/models/user.model.js": (
                "const mongoose = require('mongoose');\n"
                "const userSchema = mongoose.Schema({ name: String });\n"
                "const User = mongoose.model('User', userSchema);\n"
                "module.exports = User;\n"
            ),
            "src/models/person.ts": (
                "import { Schema, model } from 'mongoose';\n"
                "const schema = new Schema({ name: String }, { collection: 'people' });\n"
                "export const Person = model<IPerson>('Person', schema);\n"
            ),
            "src/services/user.service.js": "const User = mongoose.model('User');\n",
            "src/models/user.test.js": "mongoose.model('Fake', schema);\n",
        },
    )
    assert "mongoose" in _packs(result)
    found = {(t["name"], t["path"], t["line"], t["store"]) for t in result["tables"]}
    assert found == {
        ("User", "src/models/user.model.js", 3, "mongodb"),
        ("people", "src/models/person.ts", 2, "mongodb"),
        ("Person", "src/models/person.ts", 3, "mongodb"),
    }
    assert {t["kind"] for t in result["tables"]} == {"collection"}


def test_mongoose_is_off_with_the_bare_driver(tmp_path: Path) -> None:
    result = _survey(
        tmp_path,
        {
            "package.json": '{"name": "api", "dependencies": {"mongodb": "^6"}}',
            "src/db.js": "const users = db.collection('users');\n",
        },
    )
    assert "mongoose" not in _packs(result)


def test_prisma_7_config_names_the_url_variable(tmp_path: Path) -> None:
    # Prisma 7: the URL is in prisma.config.ts, the provider stays in the schema.
    result = _survey(
        tmp_path,
        {
            "package.json": '{"name": "api", "type": "module"}',
            "prisma/schema.prisma": (
                'generator client {\n  provider = "prisma-client"\n  output   = "../src/generated/prisma"\n}\n\n'
                'datasource db {\n  provider = "postgresql"\n}\n'
            ),
            "prisma.config.ts": (
                'import { defineConfig, env } from "prisma/config";\n'
                "export default defineConfig({\n"
                '  schema: "prisma/schema.prisma",\n'
                '  datasource: { url: env("DATABASE_URL") },\n'
                "});\n"
            ),
            "src/generated/prisma/client.ts": "export const x = 1;\n",
        },
    )
    assert _literals(result, "datastore-env") == {("DATABASE_URL", "prisma.config.ts", 4)}
    assert [s["detail"]["engine"] for s in _stores(result)] == ["postgresql"]
    assert ("**/generated/prisma", "prisma pack") in {
        (x["path"], x["rule"]) for x in result["ignored"]
    }


def test_tables_named_after_their_class(tmp_path: Path) -> None:
    # SQLModel lower-cases the class name; Flask-SQLAlchemy turns CamelCase into snake_case.
    # Seen on fastapi/full-stack-fastapi-template, where no model writes `__tablename__`.
    result = _survey(
        tmp_path,
        {
            "pyproject.toml": '[project]\nname = "x"\ndependencies = ["sqlmodel", "flask-sqlalchemy"]\n',
            "app/models.py": (
                "from sqlmodel import Field, SQLModel\n\n"
                "class HeroBase(SQLModel):\n    name: str\n\n"
                "class Hero(HeroBase, table=True):\n    id: int | None = Field(default=None, primary_key=True)\n\n"
                "class Team(SQLModel, table=True):\n    __tablename__ = 'teams'\n    id: int = Field(primary_key=True)\n"
            ),
            "web/models.py": (
                "from flask_sqlalchemy import SQLAlchemy\n\ndb = SQLAlchemy()\n\n"
                "class OrderItem(db.Model):\n    id = db.Column(db.Integer, primary_key=True)\n\n"
                "class Base(db.Model):\n    __abstract__ = True\n\n"
                "class Invoice(db.Model):\n    __tablename__ = 'invoices'\n"
            ),
        },
    )
    assert _literals(result, "table") == {
        ("hero", "app/models.py", 6),
        ("teams", "app/models.py", 10),
        ("order_item", "web/models.py", 5),
        ("invoices", "web/models.py", 12),
    }
