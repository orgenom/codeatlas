"""The Python framework packs: fastapi, flask, django, celery and discordpy."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from codeatlas.explore.ecosystems import ecosystems
from codeatlas.explore.survey import survey_source

PACKS = ("fastapi", "flask", "django", "celery", "discordpy")


def _tree_of(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _names(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def _entries(result: dict[str, Any]) -> dict[tuple[str, str], dict[str, Any]]:
    return {(e["what"], e["path"]): e for e in result["entry_points"]}


def _literals(result: dict[str, Any], kind: str) -> set[tuple[str, str]]:
    return {(x["value"], x["path"]) for x in result["literals"] if x["kind"] == kind}


def _refs(result: dict[str, Any]) -> dict[tuple[str, str], list[Any]]:
    return {(r[0], r[1]): r for r in result["references"]}


def _units(result: dict[str, Any], kind: str) -> dict[str, dict[str, Any]]:
    return {u["path"]: u for u in result["units"] if u["kind"] == kind}


# -- every pack ----------------------------------------------------------------------------


def test_the_packs_load_with_a_guide_and_typed_triggers() -> None:
    packs = ecosystems()
    for name in PACKS:
        pack = packs[name]
        assert pack.requires[0] == "python" and not pack.always
        # Presence is a dependency or an import (django: its manage.py), never a folder layout.
        assert bool(pack.evidence) != bool(pack.markers), name
        if pack.evidence:
            assert {rule.file for rule in pack.evidence} == {
                "pyproject.toml", "requirements*.txt", "**/requirements/*.txt", "setup.cfg",
                "setup.py", "Pipfile", "*.py",
            }, name  # fmt: skip
        assert pack.guide is not None
        assert len(pack.guide.read_text(encoding="utf-8").splitlines()) <= 40
        assert all(rule.trigger and rule.trigger_kind for rule in pack.entries), name
        assert not pack.languages, "the python pack owns .py"


def test_plain_python_switches_none_of_them_on(tmp_path: Path) -> None:
    result = survey_source("p", _tree_of(tmp_path, {
        "pyproject.toml": '[project]\nname = "tool"\ndependencies = ["requests"]\n',
        "src/tool/__init__.py": "",
        "src/tool/main.py": 'import os\n\nKEY = os.getenv("TOOL_KEY")\n\nif __name__ == "__main__":\n    print(KEY)\n',
        "app.py": "print('a script that happens to be called app')\n",
        "bot.py": "print('not a discord bot')\n",
        "tasks.py": "def build(): ...\n",
        # Layouts that used to switch the packs on, and names that only look like the dependency.
        "app/main.py": "print('no framework')\n",
        "app/routers/users.py": "def list_users(): ...\n",
        "cogs/music.py": "class Music: ...\n",
        "celery.py": "print('a module that only shares the name')\n",
        "requirements.txt": "fastapi-users\nflask-cors\ncelery-types\ndiscord-webhook\n# fastapi\n",
        "docs/notes.py": '"""We could import fastapi or flask here, or use celery and discord."""\n',
    }))  # fmt: skip
    assert _names(result) == {"python"}
    assert _literals(result, "env") == {("TOOL_KEY", "src/tool/main.py")}, "the python pack's row"
    assert not [u for u in result["units"] if u["kind"] != "python-project"]


@pytest.mark.parametrize(("pack", "line"), [
    ("fastapi", "fastapi"), ("fastapi", "fastapi[standard]>=0.115"), ("fastapi", "FastAPI==0.110.0"),
    ("flask", "Flask~=3.0"), ("flask", "flask[async]"),
    ("celery", "celery[redis]>=5.3"), ("celery", "celery"),
    ("discordpy", "discord.py>=2.3"), ("discordpy", "discord-py"), ("discordpy", "discord"),
    ("discordpy", "py-cord==2.6"), ("discordpy", "nextcord"), ("discordpy", "disnake"),
])  # fmt: skip
def test_a_dependency_line_switches_its_pack_on_in_every_manifest(
    tmp_path: Path, pack: str, line: str
) -> None:
    name = line.split("=")[0].split(">")[0].split("~")[0].split("[")[0]
    manifests = {
        "requirements.txt": f"requests\n{line}\n",
        "requirements-dev.txt": f"{line}  # pinned\n",
        "requirements/base.txt": f"{line}\n",
        "pyproject.toml": f'[project]\nname = "x"\ndependencies = [\n    "requests",\n    "{line}",\n]\n',
        "setup.cfg": f"[options]\ninstall_requires =\n    requests\n    {line}\n",
        "setup.py": f'from setuptools import setup\n\nsetup(name="x", install_requires=["requests", "{line}"])\n',
        "Pipfile": f'[packages]\nrequests = "*"\n"{name}" = "*"\n',
    }
    for number, (manifest, text) in enumerate(manifests.items()):
        root = _tree_of(tmp_path / str(number), {manifest: text, "run.py": "print('x')\n"})
        assert _names(survey_source("x", root)) & set(PACKS) == {pack}, manifest
    inline = {"pyproject.toml": f'[project]\nname = "x"\ndependencies = ["requests", "{line}"]\n'}
    assert pack in _names(survey_source("x", _tree_of(tmp_path / "inline", inline)))


@pytest.mark.parametrize(("pack", "module"), [
    ("fastapi", "from fastapi import FastAPI"), ("flask", "import flask"),
    ("celery", "from celery import Celery"), ("discordpy", "from discord.ext import commands"),
    ("discordpy", "import nextcord"),
])  # fmt: skip
def test_an_import_switches_its_pack_on_without_any_manifest(
    tmp_path: Path, pack: str, module: str
) -> None:
    result = survey_source("x", _tree_of(tmp_path, {"main.py": f"import os\n{module}\n"}))
    assert _names(result) - {"datastore"} == {pack, "python"}  # celery brings datastore along


# -- fastapi -------------------------------------------------------------------------------

FASTAPI = {
    "requirements.txt": "fastapi>=0.110\nuvicorn[standard]\nsqlalchemy\n",
    "app/__init__.py": "",
    "app/main.py": (
        "import os\n"
        "from contextlib import asynccontextmanager\n\n"
        "from fastapi import Depends, FastAPI\n"
        "from fastapi.middleware.cors import CORSMiddleware\n\n"
        "from app.db import close_pool, open_pool\n"
        "from app.dependencies import get_token\n"
        "from app.routers import (\n"
        "    items,\n"
        "    users as users_api,  # renamed\n"
        ")\n"
        "import app.internal.admin as admin\n\n\n"
        "@asynccontextmanager\n"
        "async def lifespan(app: FastAPI):\n"
        "    await open_pool(os.environ[\"DATABASE_URL\"])\n"
        "    yield\n"
        "    await close_pool()\n\n\n"
        "app = FastAPI(title=\"Shop\", lifespan=lifespan)\n"
        "app.add_middleware(CORSMiddleware, allow_origins=[\"*\"])\n"
        "app.include_router(users_api.router)\n"
        "app.include_router(items.router, prefix=\"/items\", dependencies=[Depends(get_token)])\n"
        "app.include_router(admin.router, prefix=\"/admin\")\n"
        "app.include_router(local_router)\n\n\n"
        "@app.get(\"/health\")\n"
        "async def health():\n"
        "    return {\"ok\": True}\n"
    ),
    "app/dependencies.py": (
        "import os\n\nfrom fastapi import Header, HTTPException\n\n\n"
        "async def get_token(x_token: str = Header()):\n"
        "    if x_token != os.getenv(\"API_TOKEN\"):\n"
        "        raise HTTPException(status_code=400)\n"
    ),
    "app/db.py": "async def open_pool(url): ...\nasync def close_pool(): ...\nasync def get_session():\n    yield None\n",
    "app/mail.py": "def send_welcome(address: str) -> None: ...\n",
    "app/routers/__init__.py": "",
    "app/routers/users.py": (
        "from fastapi import APIRouter, BackgroundTasks, Depends\n\n"
        "from ..db import get_session\n"
        "from ..mail import send_welcome\n\n"
        "router = APIRouter(prefix=\"/users\", tags=[\"users\"])\n\n\n"
        "@router.get(\"/\")\n"
        "async def list_users(session=Depends(get_session)):\n"
        "    return []\n\n\n"
        "@router.post(\"/{user_id}/welcome\")\n"
        "async def welcome(user_id: int, tasks: BackgroundTasks, session=Depends(get_session)):\n"
        "    tasks.add_task(send_welcome, \"a@b.c\")\n"
    ),
    "app/routers/items.py": (
        "from fastapi import APIRouter\n\nrouter = APIRouter()\n\n\n"
        "@router.get(\"/{item_id}\")\nasync def read_item(item_id: str): ...\n\n\n"
        "@router.websocket(\"/ws\")\nasync def feed(ws): ...\n"
    ),
    "app/internal/__init__.py": "",
    "app/internal/admin.py": "from fastapi import APIRouter\n\nrouter = APIRouter()\n",
    "tests/test_api.py": "from fastapi import FastAPI\n\napp = FastAPI()\n",
}  # fmt: skip


def test_fastapi_is_found_by_its_dependency(tmp_path: Path) -> None:
    result = survey_source("f", _tree_of(tmp_path, FASTAPI))
    # sqlalchemy is in the requirements too, and DATABASE_URL names a store.
    assert _names(result) == {"fastapi", "python", "sqlalchemy", "datastore"}
    fastapi = next(e for e in result["ecosystems"] if e["name"] == "fastapi")
    assert fastapi["guide"] is True
    # One unit: the app refines the project the requirements file makes. A test's app does not.
    assert [(u["kind"], u["path"], u["manifest"]) for u in result["units"]] == [
        ("python-project", ".", "requirements.txt")
    ]
    unit = result["units"][0]
    assert unit["detail"]["also"] == ["fastapi-app"] and unit["detail"]["object"] == "app"
    assert unit["tech"] == ["python", "fastapi"]


def test_a_fastapi_app_with_no_manifest_is_its_own_unit(tmp_path: Path) -> None:
    tree = {k: v for k, v in FASTAPI.items() if k != "requirements.txt"}
    result = survey_source("f", _tree_of(tmp_path, tree))
    assert "fastapi" in _names(result), "the import is enough"
    units = _units(result, "fastapi-app")
    assert list(units) == ["app"]
    assert units["app"]["manifest"] == "app/main.py" and units["app"]["detail"]["object"] == "app"


def test_fastapi_entries_add_to_the_python_pack_without_repeating_it(tmp_path: Path) -> None:
    entries = _entries(survey_source("f", _tree_of(tmp_path, FASTAPI)))
    # `lifespan=lifespan` and `async def lifespan(` are one line, from the python pack.
    hooks = [e for (what, path), e in entries.items() if what == "lifecycle-hook"]
    assert [(e["path"], e["line"], e["count"]) for e in hooks] == [("app/main.py", 17, 1)]
    assert entries[("http-middleware", "app/main.py")]["trigger_kind"] == "request"
    background = entries[("background-task", "app/routers/users.py")]
    assert background["trigger_kind"] == "event" and background["count"] == 1
    # From the python pack, once each: this pack has no row for them.
    assert entries[("http-app", "app/main.py")]["trigger_kind"] == "lifecycle"
    routes = entries[("http-routes", "app/routers/users.py")]
    assert routes["count"] == 2 and routes["trigger_kind"] == "request"
    whats = [what for what, path in entries if path == "app/routers/users.py"]
    assert sorted(whats) == ["background-task", "http-routes"], "one line per surface"


def test_fastapi_references_follow_names_to_their_imports(tmp_path: Path) -> None:
    refs = _refs(survey_source("f", _tree_of(tmp_path, FASTAPI)))
    # include_router through a multi-line import, an alias, and `import x.y as z`.
    assert ("app/main.py", "app/routers/items.py") in refs
    assert ("app/main.py", "app/routers/users.py") in refs
    assert ("app/main.py", "app/internal/admin.py") in refs
    # Depends(get_session) twice, on top of the import line itself.
    session = refs[("app/routers/users.py", "app/db.py")]
    assert session[3] == "path" and session[4] == 3
    assert refs[("app/main.py", "app/dependencies.py")][4] == 2  # the import and Depends(get_token)
    assert all(origin != target for origin, target in refs)


def test_the_bound_name_resolver_alone(tmp_path: Path) -> None:
    from codeatlas.explore.ecosystems import resolvers
    from codeatlas.explore.refs import RefIndex
    from codeatlas.explore.survey import SourceFiles

    index = RefIndex(SourceFiles(_tree_of(tmp_path, FASTAPI)))
    resolve = resolvers()["python-bound-name"]
    assert resolve(index, "app/main.py", "users_api.router") == ["app/routers/users.py"]
    assert resolve(index, "app/main.py", "items.router") == ["app/routers/items.py"]
    assert resolve(index, "app/main.py", "admin.router") == "app/internal/admin.py"
    assert resolve(index, "app/main.py", "get_token") == ["app/dependencies.py"]
    assert resolve(index, "app/routers/users.py", "get_session") == ["app/db.py"]
    assert resolve(index, "app/main.py", "local_router") is None, "not imported: no guess"


def test_fastapi_literals_are_routes_prefixes_and_env_names(tmp_path: Path) -> None:
    result = survey_source("f", _tree_of(tmp_path, FASTAPI))
    assert _literals(result, "route") == {
        ("/health", "app/main.py"),
        ("/", "app/routers/users.py"),
        ("/{user_id}/welcome", "app/routers/users.py"),
        ("/{item_id}", "app/routers/items.py"),
        ("/ws", "app/routers/items.py"),
    }
    assert _literals(result, "route-prefix") == {
        ("/users", "app/routers/users.py"),
        ("/items", "app/main.py"),
        ("/admin", "app/main.py"),
    }
    assert _literals(result, "env") == {
        ("DATABASE_URL", "app/main.py"),
        ("API_TOKEN", "app/dependencies.py"),
    }
    route = next(x for x in result["literals"] if x["value"] == "/health")
    assert route["line"] == 31


ONE_FILE_API = (
    "import os\n\nfrom fastapi import BackgroundTasks, Depends, FastAPI\n\n"
    "app = FastAPI(lifespan=boot)\n\n\n"
    'def get_key():\n    return os.environ["API_KEY"]\n\n\n'
    '@app.middleware("http")\nasync def timing(request, call_next):\n    return await call_next(request)\n\n\n'
    '@app.get("/")\ndef root(key=Depends(get_key)): ...\n\n\n'
    '@app.post("/jobs")\ndef enqueue(tasks: BackgroundTasks): ...\n'
)


@pytest.mark.parametrize("manifest", [
    {"requirements.txt": "fastapi\nuvicorn\n"},
    {"pyproject.toml": '[project]\nname = "svc"\ndependencies = ["fastapi>=0.110", "uvicorn"]\n'},
    {},  # nothing but the module: the import decides
])  # fmt: skip
def test_a_one_file_fastapi_service_gets_the_whole_pack(
    tmp_path: Path, manifest: dict[str, str]
) -> None:
    result = survey_source("f", _tree_of(tmp_path, {**manifest, "main.py": ONE_FILE_API}))
    assert _names(result) == {"fastapi", "python"}
    entries = _entries(result)
    assert {
        ("http-app", "main.py"), ("http-routes", "main.py"), ("http-middleware", "main.py"),
        ("background-task", "main.py"), ("lifecycle-hook", "main.py"),
    } <= set(entries)  # fmt: skip
    assert entries[("http-routes", "main.py")]["count"] == 2
    assert _literals(result, "route") == {("/", "main.py"), ("/jobs", "main.py")}
    assert _literals(result, "env") == {("API_KEY", "main.py")}
    # Exactly one unit at the root, and it knows it is a FastAPI app.
    assert [u["path"] for u in result["units"]] == ["."]
    unit = result["units"][0]
    assert "fastapi" in unit["tech"] and unit["detail"]["object"] == "app"
    if manifest:
        assert unit["kind"] == "python-project" and unit["detail"]["also"] == ["fastapi-app"]
    else:
        assert unit["kind"] == "fastapi-app" and unit["manifest"] == "main.py"


# -- flask ---------------------------------------------------------------------------------

FLASK = {
    "Pipfile": '[packages]\nFlask = "*"\n',
    "shop/__init__.py": (
        "import os\n\nfrom flask import Flask\n\nfrom . import auth\nfrom .blueprints.orders import bp as orders_bp\n\n\n"
        "def create_app():\n"
        "    app = Flask(__name__)\n"
        "    app.config[\"SECRET_KEY\"] = os.environ.get(\"SECRET_KEY\")\n"
        "    app.register_blueprint(auth.bp)\n"
        "    app.register_blueprint(orders_bp, url_prefix=\"/orders\")\n"
        "    app.add_url_rule(\"/\", endpoint=\"index\")\n"
        "    return app\n"
    ),
    "shop/auth.py": (
        "from flask import Blueprint, g\n\nbp = Blueprint(\"auth\", __name__, url_prefix=\"/auth\")\n\n\n"
        "@bp.before_app_request\ndef load_user():\n    g.user = None\n\n\n"
        "@bp.route(\"/login\", methods=(\"GET\", \"POST\"))\ndef login(): ...\n\n\n"
        "@bp.post(\"/logout\")\ndef logout(): ...\n"
    ),
    "shop/blueprints/__init__.py": "",
    "shop/blueprints/orders.py": (
        "from flask import Blueprint\n\nbp = Blueprint(\"orders\", __name__)\n\n\n"
        "@bp.route(\"/<int:order_id>\")\ndef show(order_id): ...\n\n\n"
        "@bp.cli.command(\"export\")\ndef export(): ...\n"
    ),
}  # fmt: skip


def test_flask_pack(tmp_path: Path) -> None:
    result = survey_source("k", _tree_of(tmp_path, FLASK))
    assert _names(result) == {"flask", "python"}
    assert [u["kind"] for u in result["units"]] == ["flask-app"], "a Pipfile makes no unit"
    unit = _units(result, "flask-app")["shop"]
    assert unit["manifest"] == "shop/__init__.py" and unit["detail"]["object"] == "create_app()"
    entries = _entries(result)
    assert entries[("cli", "shop/blueprints/orders.py")]["trigger_kind"] == "person"
    assert entries[("http-middleware", "shop/auth.py")]["trigger_kind"] == "request"
    assert entries[("http-routes", "shop/auth.py")]["count"] == 2  # the python pack's row
    refs = _refs(result)
    assert refs[("shop/__init__.py", "shop/auth.py")][4] == 2  # import and register_blueprint
    assert refs[("shop/__init__.py", "shop/blueprints/orders.py")][4] == 2
    assert _literals(result, "route") == {
        ("/login", "shop/auth.py"),
        ("/logout", "shop/auth.py"),
        ("/<int:order_id>", "shop/blueprints/orders.py"),
        ("/", "shop/__init__.py"),
    }
    assert _literals(result, "route-prefix") == {
        ("/auth", "shop/auth.py"),
        ("/orders", "shop/__init__.py"),
    }
    assert _literals(result, "env") == {("SECRET_KEY", "shop/__init__.py")}


# -- django --------------------------------------------------------------------------------

DJANGO = {
    "manage.py": (
        "#!/usr/bin/env python\nimport os\nimport sys\n\n\n"
        "def main():\n"
        "    os.environ.setdefault(\"DJANGO_SETTINGS_MODULE\", \"config.settings\")\n"
        "    from django.core.management import execute_from_command_line\n"
        "    execute_from_command_line(sys.argv)\n\n\n"
        "if __name__ == \"__main__\":\n    main()\n"
    ),
    "config/__init__.py": "",
    "config/settings.py": (
        "import os\n\nimport environ\n\nenv = environ.Env()\n"
        "SECRET_KEY = os.environ[\"DJANGO_SECRET_KEY\"]\n"
        "DEBUG = env.bool(\"DEBUG\", default=False)\n\n"
        "INSTALLED_APPS = [\n"
        "    \"django.contrib.admin\",\n"
        "    \"django.contrib.auth\",  # users\n"
        "    \"rest_framework\",\n"
        "    \"shop.apps.ShopConfig\",\n"
        "    \"blog\",\n"
        "]\n\n"
        "ROOT_URLCONF = \"config.urls\"\n"
        "WSGI_APPLICATION = \"config.wsgi.application\"\n"
        "DATABASES = {\"default\": env.db(\"DATABASE_URL\")}\n"
    ),
    "config/urls.py": (
        "from django.contrib import admin\nfrom django.urls import include, path\n\n"
        "urlpatterns = [\n"
        "    path(\"admin/\", admin.site.urls),\n"
        "    path(\"shop/\", include(\"shop.urls\")),\n"
        "    path(\"blog/\", include((\"blog.urls\", \"blog\"), namespace=\"blog\")),\n"
        "]\n"
    ),
    "config/wsgi.py": (
        "import os\n\nfrom django.core.wsgi import get_wsgi_application\n\n"
        "os.environ.setdefault(\"DJANGO_SETTINGS_MODULE\", \"config.settings\")\n"
        "application = get_wsgi_application()\n"
    ),
    "config/asgi.py": (
        "import os\n\nfrom django.core.asgi import get_asgi_application\n\n"
        "os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')\n"
        "application = get_asgi_application()\n"
    ),
    "shop/__init__.py": "",
    "shop/apps.py": "from django.apps import AppConfig\n\n\nclass ShopConfig(AppConfig):\n    name = \"shop\"\n",
    "shop/models.py": (
        "from django.db import models\n\n\n"
        "class Product(models.Model):\n    name = models.CharField(max_length=80)\n\n\n"
        "class Order(TimeStamped, models.Model):\n    product = models.ForeignKey(Product, on_delete=models.CASCADE)\n"
    ),
    "shop/admin.py": (
        "from django.contrib import admin\n\nfrom .models import Order, Product\n\n\n"
        "@admin.register(Product)\nclass ProductAdmin(admin.ModelAdmin): ...\n\n\n"
        "admin.site.register(Order)\n"
    ),
    "shop/views.py": (
        "from rest_framework import viewsets\n\nfrom .models import Order\n\n\n"
        "class OrderViewSet(viewsets.ModelViewSet):\n    queryset = Order.objects.all()\n\n\n"
        "class ProductViewSet(viewsets.ReadOnlyModelViewSet): ...\n"
    ),
    "shop/urls.py": (
        "from django.urls import include, path\nfrom rest_framework.routers import DefaultRouter\n\n"
        "from . import views\n\n"
        "router = DefaultRouter()\n"
        "router.register(r\"orders\", views.OrderViewSet)\n\n"
        "urlpatterns = [path(\"api/\", include(router.urls))]\n"
    ),
    "shop/signals.py": (
        "from django.db.models.signals import post_save\nfrom django.dispatch import receiver\n\n"
        "from .models import Order\n\n\n"
        "@receiver(post_save, sender=Order)\ndef order_saved(sender, instance, **kwargs): ...\n"
    ),
    "shop/migrations/__init__.py": "",
    "shop/migrations/0001_initial.py": "from django.db import migrations\n\n\nclass Migration(migrations.Migration): ...\n",
    "shop/migrations/0002_order.py": "from django.db import migrations\n\n\nclass Migration(migrations.Migration): ...\n",
    "shop/management/__init__.py": "",
    "shop/management/commands/__init__.py": "",
    "shop/management/commands/expire_orders.py": (
        "from django.core.management.base import BaseCommand\n\n\n"
        "class Command(BaseCommand):\n    def handle(self, *args, **options): ...\n"
    ),
    "blog/__init__.py": "",
    "blog/models.py": "from django.db import models\n\n\nclass Post(models.Model): ...\n",
    "blog/urls.py": "from django.urls import path, re_path\n\nfrom . import views\n\nurlpatterns = [\n    path(\"\", views.index),\n    re_path(r\"^(?P<slug>[\\w-]+)/$\", views.post),\n]\n",
    "blog/views.py": "def index(request): ...\ndef post(request, slug): ...\n",
    "blog/migrations/__init__.py": "",
    "blog/migrations/0001_initial.py": "from django.db import migrations\n\n\nclass Migration(migrations.Migration): ...\n",
    "legacy/__init__.py": "",
    "legacy/models.py": "from django.db import models\n\n\nclass Old(models.Model): ...\n",
    "staticfiles/admin/css/base.css": "body {}\n",
    "db.sqlite3": "not really a database\n",
    "locale/de/LC_MESSAGES/django.mo": "x\n",
}  # fmt: skip


def test_django_project_and_installed_apps_are_units(tmp_path: Path) -> None:
    result = survey_source("d", _tree_of(tmp_path, DJANGO))
    assert _names(result) - {"datastore"} == {"django", "python"}
    project = _units(result, "django-project")["."]
    assert project["manifest"] == "manage.py"
    assert project["detail"] == {"settings": "config.settings"}
    apps = _units(result, "django-app")
    assert set(apps) == {"shop", "blog"}, "a folder that is not in INSTALLED_APPS is not a unit"
    assert apps["shop"]["manifest"] == "shop/apps.py"
    assert apps["shop"]["detail"] == {
        "label": "shop.apps.ShopConfig",
        "models": ["Product", "Order"],
        "model_count": 2,
    }
    assert apps["blog"]["manifest"] == "blog/models.py"
    outside = {(d["on"], d["kind"], d["path"], d["line"]) for d in result["dependencies"]}
    assert outside == {
        ("django.contrib.admin", "django-app", "config/settings.py", 10),
        ("django.contrib.auth", "django-app", "config/settings.py", 11),
        ("rest_framework", "django-app", "config/settings.py", 12),
    }


def test_django_entries(tmp_path: Path) -> None:
    result = survey_source("d", _tree_of(tmp_path, DJANGO))
    entries = _entries(result)
    kinds = {key: e["trigger_kind"] for key, e in entries.items()}
    assert kinds[("http-app", "config/wsgi.py")] == "lifecycle"
    assert kinds[("http-app", "config/asgi.py")] == "lifecycle"
    for urls in ("config/urls.py", "shop/urls.py", "blog/urls.py"):
        assert kinds[("http-routes", urls)] == "request"
    assert kinds[("api-views", "shop/views.py")] == "request"
    assert entries[("api-views", "shop/views.py")]["count"] == 2
    assert kinds[("signal-handlers", "shop/signals.py")] == "event"
    command = entries[("cli", "shop/management/commands/expire_orders.py")]
    assert command["trigger_kind"] == "person" and command["count"] == 1
    # Migrations and the admin are one line each for the whole project.
    migration = entries[("migration", "blog/migrations/0001_initial.py")]
    assert migration["name"] == "3 migrations in 2 apps" and migration["count"] == 3
    assert migration["trigger_kind"] == "pipeline"
    admin = entries[("admin-site", "shop/admin.py")]
    assert admin["name"] == "2 models in 1 admin modules" and admin["trigger_kind"] == "person"
    assert [w for w, _ in entries].count("migration") == 1
    assert ("script", "manage.py") in entries  # the python pack's line, not repeated


def test_django_string_references_resolve_to_files(tmp_path: Path) -> None:
    refs = _refs(survey_source("d", _tree_of(tmp_path, DJANGO)))
    for pair in (
        ("config/urls.py", "shop/urls.py"),  # include("shop.urls")
        ("config/urls.py", "blog/urls.py"),  # include(("blog.urls", "blog"), ...)
        ("config/settings.py", "config/urls.py"),  # ROOT_URLCONF
        ("config/settings.py", "config/wsgi.py"),  # WSGI_APPLICATION
        ("manage.py", "config/settings.py"),  # DJANGO_SETTINGS_MODULE
        ("config/asgi.py", "config/settings.py"),
    ):
        assert refs[pair][3] == "path", pair


def test_django_literals_and_ignores(tmp_path: Path) -> None:
    result = survey_source("d", _tree_of(tmp_path, DJANGO))
    assert _literals(result, "route") == {
        ("admin/", "config/urls.py"),
        ("shop/", "config/urls.py"),
        ("blog/", "config/urls.py"),
        ("orders", "shop/urls.py"),
        ("api/", "shop/urls.py"),
        ("^(?P<slug>[\\w-]+)/$", "blog/urls.py"),
    }
    assert _literals(result, "env") == {
        ("DJANGO_SECRET_KEY", "config/settings.py"),
        ("DEBUG", "config/settings.py"),
        ("DATABASE_URL", "config/settings.py"),
    }
    assert not any(
        f.startswith("staticfiles/") or f.endswith((".sqlite3", ".mo")) for f in result["files"]
    )
    assert {d["rule"] for d in result["ignored"]} == {"django pack"}
    assert {d["path"] for d in result["ignored"]} == {"staticfiles", "db.sqlite3", "*.mo"}


def test_a_reusable_django_app_without_manage_py(tmp_path: Path) -> None:
    result = survey_source("d", _tree_of(tmp_path, {
        "pyproject.toml": '[project]\nname = "django-tags"\n',
        "tags/__init__.py": "",
        "tags/models.py": "from django.db import models\n\n\nclass Tag(models.Model): ...\n",
        "tags/migrations/__init__.py": "",
        "tags/migrations/0001_initial.py": "class Migration: ...\n",
        "manage/manage.py": "print('a file that is only named like one')\n",
    }))  # fmt: skip
    assert "django" in _names(result)
    assert _units(result, "django-project") == {}
    assert ("migration", "tags/migrations/0001_initial.py") in _entries(result)


# -- celery --------------------------------------------------------------------------------

CELERY = {
    "proj/__init__.py": "",
    "proj/celery.py": (
        "from celery import Celery\nfrom celery.schedules import crontab\n\n"
        "app = Celery(\"proj\", broker=\"redis://localhost:6379/0\", backend=\"db+postgresql://u@h/d\",\n"
        "             include=[\"proj.tasks\"])\n"
        "app.config_from_object(\"proj.celeryconfig\")\n\n"
        "app.conf.beat_schedule = {\n"
        "    \"nightly-report\": {\n"
        "        \"task\": \"reports.nightly\",\n"
        "        \"schedule\": crontab(hour=2, minute=0),\n"
        "        \"options\": {\"queue\": \"reports\"},\n"
        "    },\n"
        "}\n"
    ),
    "proj/celeryconfig.py": "task_default_queue = \"default\"\ntask_serializer = \"json\"\n",
    "proj/tasks.py": (
        "from celery import shared_task\n\nfrom .celery import app\n\n\n"
        "@app.task\ndef add(x, y):\n    return x + y\n\n\n"
        "@app.task(bind=True, name=\"reports.nightly\", queue=\"reports\")\ndef nightly(self): ...\n\n\n"
        "@shared_task(\n    autoretry_for=(IOError,),\n    max_retries=3,\n)\n"
        "@traced\nasync def send_email(address): ...\n"
    ),
    "web/producer.py": (
        "from proj.celery import app\nfrom proj.tasks import add\n\n\n"
        "def checkout():\n"
        "    add.delay(1, 2)\n"
        "    app.send_task(\"billing.charge\", args=[7], queue=\"billing\")\n"
    ),
    "celerybeat-schedule.db": "x\n",
    "celerybeat.pid": "42\n",
}  # fmt: skip


def test_celery_app_schedule_and_broker(tmp_path: Path) -> None:
    result = survey_source("c", _tree_of(tmp_path, CELERY))
    assert _names(result) == {"celery", "python", "datastore"}
    unit = _units(result, "celery-app")["proj"]
    assert unit["name"] == "proj" and unit["manifest"] == "proj/celery.py"
    assert unit["detail"]["object"] == "app" and unit["tech"] == ["python", "celery"]
    entries = _entries(result)
    worker = entries[("queue-worker", "proj/celery.py")]
    assert worker["name"] == "app" and worker["trigger_kind"] == "lifecycle"
    beat = entries[("schedule", "proj/celery.py")]
    assert beat["trigger_kind"] == "timer" and beat["line"] == 8
    tasks = entries[("queue-task", "proj/tasks.py")]  # the python pack's row
    assert tasks["count"] == 3 and tasks["trigger_kind"] == "event"
    # Both URLs are data stores, so each is one row, from the datastore pack. Celery adds none.
    assert {
        (r["kind"], r["name"], r["detail"]["engine"], r["detail"]["setting"], r["path"], r["line"])
        for r in result["runtime"]
    } == {
        ("datastore", "redis", "redis", "broker", "proj/celery.py", 4),
        ("datastore", "d", "postgresql", "backend", "proj/celery.py", 4),
    }
    refs = _refs(result)
    assert ("proj/celery.py", "proj/tasks.py") in refs  # include=["proj.tasks"]
    assert ("proj/celery.py", "proj/celeryconfig.py") in refs  # config_from_object
    assert not any(f.startswith("celerybeat") for f in result["files"])
    assert {d["rule"] for d in result["ignored"]} == {"celery pack"}


def test_a_broker_that_is_no_data_store_is_celerys_row(tmp_path: Path) -> None:
    result = survey_source("c", _tree_of(tmp_path, {
        "requirements.txt": "celery[redis]\n",
        "worker.py": (
            "from celery import Celery\n\n"
            'app = Celery("jobs", broker="amqp://guest@rabbit//", backend="rpc://")\n'
            'CELERY_RESULT_BACKEND = "redis://cache:6379/1"\n'
        ),
    }))  # fmt: skip
    assert {(r["kind"], r["name"], r["line"]) for r in result["runtime"]} == {
        ("broker", "amqp", 3), ("datastore", "rpc", 3), ("datastore", "redis", 4),
    }  # fmt: skip
    # The app refines the project its requirements file makes: one unit, named by the folder.
    assert [(u["kind"], u["detail"]["also"], u["detail"]["object"]) for u in result["units"]] == [
        ("python-project", ["celery-app"], "app")
    ]


def test_celery_task_names_pair_producers_with_workers(tmp_path: Path) -> None:
    result = survey_source("c", _tree_of(tmp_path, CELERY))
    names = _literals(result, "task-name")
    assert names == {
        ("proj.tasks.add", "proj/tasks.py"),  # no name=: module.function
        ("reports.nightly", "proj/tasks.py"),  # name= on the decorator
        ("proj.tasks.send_email", "proj/tasks.py"),  # decorator wrapped over several lines
        ("reports.nightly", "proj/celery.py"),  # the beat entry that sends it
        ("billing.charge", "web/producer.py"),  # send_task to a worker somewhere else
    }
    by_value: dict[str, set[str]] = {}
    for value, path in names:
        by_value.setdefault(value, set()).add(path)
    assert by_value["reports.nightly"] == {"proj/tasks.py", "proj/celery.py"}
    assert _literals(result, "queue") == {
        ("reports", "proj/celery.py"),
        ("reports", "proj/tasks.py"),
        ("billing", "web/producer.py"),
    }
    assert _literals(result, "env") == set(), "left to the web framework pack beside it"


# -- discord.py ----------------------------------------------------------------------------

DISCORD = {
    "requirements.txt": "discord.py>=2.3\n",
    "bot.py": (
        "import asyncio\nimport os\n\nimport discord\nfrom discord.ext import commands\n\n"
        "EXTENSIONS = [\"cogs.music\", \"cogs.missing\"]\n\n\n"
        "class Jukebox(commands.Bot):\n"
        "    def __init__(self) -> None:\n"
        "        super().__init__(command_prefix=\"!\", intents=discord.Intents.default())\n\n"
        "    async def setup_hook(self) -> None:\n"
        "        for name in EXTENSIONS:\n"
        "            await self.load_extension(name)\n"
        "        await self.load_extension(\"cogs.admin\")\n"
        "        await self.tree.sync(guild=discord.Object(id=123456789012345678))\n\n"
        "    async def on_ready(self) -> None:\n"
        "        print(self.get_channel(987654321098765432))\n\n\n"
        "async def main() -> None:\n"
        "    bot = Jukebox()\n"
        "    async with bot:\n"
        "        await bot.start(os.environ[\"DISCORD_TOKEN\"])\n\n\n"
        "if __name__ == \"__main__\":\n    asyncio.run(main())\n"
    ),
    "cogs/__init__.py": "",
    "cogs/music.py": (
        "import discord\nfrom discord import app_commands\nfrom discord.ext import commands, tasks\n\n\n"
        "class Controls(discord.ui.View):\n"
        "    @discord.ui.button(label=\"Skip\")\n"
        "    async def skip(self, interaction, button): ...\n\n\n"
        "class Music(commands.Cog):\n"
        "    def __init__(self, bot):\n        self.bot = bot\n\n"
        "    @app_commands.command(name=\"play\", description=\"Play a song\")\n"
        "    async def play(self, interaction: discord.Interaction, query: str): ...\n\n"
        "    @commands.hybrid_command()\n"
        "    async def queue(self, ctx): ...\n\n"
        "    @commands.command(name=\"np\")\n"
        "    async def now_playing(self, ctx): ...\n\n"
        "    @commands.Cog.listener()\n"
        "    async def on_voice_state_update(self, member, before, after): ...\n\n"
        "    @tasks.loop(minutes=5)\n"
        "    async def cleanup(self): ...\n\n\n"
        "async def setup(bot):\n    await bot.add_cog(Music(bot))\n"
    ),
    "cogs/admin.py": (
        "from discord.ext import commands\n\n\n"
        "class Admin(commands.Cog):\n"
        "    @commands.command()\n"
        "    @commands.is_owner()\n"
        "    async def reload(self, ctx, name: str):\n"
        "        await ctx.bot.reload_extension(f\"cogs.{name}\")\n\n\n"
        "async def setup(bot):\n    await bot.add_cog(Admin(bot))\n"
    ),
    "cogs/_helpers.py": "def fmt(seconds: int) -> str: ...\n",
}  # fmt: skip


def test_discord_bot_is_one_unit_with_its_cogs(tmp_path: Path) -> None:
    result = survey_source("b", _tree_of(tmp_path, DISCORD))
    assert _names(result) == {"discordpy", "python"}
    # The bot refines the project its requirements file makes: one unit.
    assert [(u["kind"], u["path"]) for u in result["units"]] == [("python-project", ".")]
    unit = result["units"][0]
    assert unit["tech"] == ["python", "discord.py"]
    assert unit["detail"] == {
        "also": ["discord-bot"],
        "object": "Jukebox",
        "line": 10,
        "cogs": ["Admin", "Music"],
        "cog_count": 2,
    }


def test_discord_entries_have_the_right_trigger_kinds(tmp_path: Path) -> None:
    entries = _entries(survey_source("b", _tree_of(tmp_path, DISCORD)))
    slash = entries[("slash-commands", "cogs/music.py")]
    assert slash["trigger_kind"] == "person" and slash["count"] == 2  # app command and hybrid
    assert entries[("bot-components", "cogs/music.py")]["trigger_kind"] == "person"
    # Listeners in a cog: the python pack's row, typed as an event. Not repeated by this pack.
    listener = entries[("bot-events", "cogs/music.py")]
    assert listener["trigger_kind"] == "event" and listener["count"] == 1
    # Events a Bot subclass handles by overriding methods: only this pack sees them.
    overrides = entries[("bot-events", "bot.py")]
    assert overrides["trigger_kind"] == "event" and overrides["count"] == 2
    assert overrides["name"] == "setup_hook" and overrides["line"] == 14
    assert entries[("bot-start", "bot.py")]["trigger_kind"] == "lifecycle"
    assert entries[("schedule", "cogs/music.py")]["trigger_kind"] == "timer"
    assert entries[("bot-commands", "cogs/music.py")]["trigger_kind"] == "person"


def test_discord_extensions_are_references(tmp_path: Path) -> None:
    refs = _refs(survey_source("b", _tree_of(tmp_path, DISCORD)))
    # Nothing imports a cog: these exist only because of the strings.
    assert refs[("bot.py", "cogs/admin.py")][2:] == [17, "path", 1]  # load_extension("cogs.admin")
    assert refs[("bot.py", "cogs/music.py")][2:] == [7, "path", 1]  # the EXTENSIONS list
    # "cogs.missing" names no module: no reference, not even to the package above it.
    assert set(refs) == {("bot.py", "cogs/admin.py"), ("bot.py", "cogs/music.py")}
    # reload_extension(f"cogs.{name}") in the admin cog is not a dependency on every cog.
    assert not any(origin == "cogs/admin.py" for origin, _ in refs)


def test_a_loop_over_the_cogs_folder_reaches_every_extension(tmp_path: Path) -> None:
    tree = dict(DISCORD)
    tree["bot.py"] = (
        'import os\n\nfrom discord.ext import commands\n\nbot = commands.Bot(command_prefix="?")\n\n\n'
        "@bot.event\nasync def setup_hook():\n"
        '    for file in os.listdir("cogs"):\n'
        '        if file.endswith(".py"):\n'
        '            await bot.load_extension(f"cogs.{file[:-3]}")\n\n\n'
        'bot.run(os.getenv("TOKEN"))\n'
    )
    result = survey_source("b", _tree_of(tmp_path, tree))
    refs = _refs(result)
    assert refs[("bot.py", "cogs/music.py")][3] == "name"
    assert refs[("bot.py", "cogs/admin.py")][3] == "name"
    assert ("bot.py", "cogs/_helpers.py") not in refs
    assert result["units"][0]["detail"]["object"] == "bot"
    assert [w for w, p in _entries(result) if p == "bot.py"].count("bot-events") == 1


def test_discord_literals(tmp_path: Path) -> None:
    result = survey_source("b", _tree_of(tmp_path, DISCORD))
    assert _literals(result, "discord-id") == {
        ("123456789012345678", "bot.py"),
        ("987654321098765432", "bot.py"),
    }
    assert _literals(result, "discord-prefix") == {("!", "bot.py")}
    assert _literals(result, "discord-command") == {
        ("play", "cogs/music.py"),
        ("np", "cogs/music.py"),
    }
    assert _literals(result, "env") == {("DISCORD_TOKEN", "bot.py")}


ONE_FILE_BOT = (
    "import os\n\nimport discord\nfrom discord import app_commands\n\n"
    "client = discord.Client(intents=discord.Intents.default())\n"
    "tree = app_commands.CommandTree(client)\n\n\n"
    "@client.event\nasync def on_ready():\n    await tree.sync()\n\n\n"
    '@tree.command(name="ping")\nasync def ping(interaction): ...\n\n\n'
    'client.run(os.environ["DISCORD_TOKEN"])\n'
)


@pytest.mark.parametrize("manifest", [
    {"requirements.txt": "discord.py>=2.3\npython-dotenv\n"},
    {"pyproject.toml": '[project]\nname = "bot"\ndependencies = ["discord.py"]\n'},
    {},  # nothing but the module: the import decides
])  # fmt: skip
def test_a_one_file_bot_gets_the_whole_pack(tmp_path: Path, manifest: dict[str, str]) -> None:
    result = survey_source("b", _tree_of(tmp_path, {**manifest, "bot.py": ONE_FILE_BOT}))
    assert _names(result) == {"discordpy", "python"}
    entries = _entries(result)
    assert {("bot-events", "bot.py"), ("bot-start", "bot.py"), ("slash-commands", "bot.py")} <= set(
        entries
    )
    assert entries[("slash-commands", "bot.py")]["trigger_kind"] == "person"
    assert _literals(result, "env") == {("DISCORD_TOKEN", "bot.py")}
    assert [u["path"] for u in result["units"]] == ["."]
    unit = result["units"][0]
    assert "discord.py" in unit["tech"]
    assert unit["detail"]["object"] == "client" and unit["detail"]["cog_count"] == 0
    if manifest:
        assert unit["kind"] == "python-project" and unit["detail"]["also"] == ["discord-bot"]
    else:
        assert unit["kind"] == "discord-bot" and unit["manifest"] == "bot.py"


def test_fastapi_entrypoint_in_pyproject_links_to_the_app_module(tmp_path: Path) -> None:
    # The FastAPI CLI docs recommend `[tool.fastapi] entrypoint` for `fastapi run` / `dev`.
    files = {
        "pyproject.toml": (
            '[project]\nname = "svc"\ndependencies = ["fastapi"]\n\n'
            '[tool.fastapi]\nentrypoint = "backend.main:app"\n'
        ),
        "backend/__init__.py": "",
        "backend/main.py": "from fastapi import FastAPI\napp = FastAPI()\n",
    }
    result = survey_source("f", _tree_of(tmp_path, files))
    row = _refs(result)[("pyproject.toml", "backend/main.py")]
    assert row[2] == 6 and "fastapi-entrypoint" in row
