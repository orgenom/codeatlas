"""Real repositories, one per release family, at pinned commits.

Opt in: ``uv run pytest --realrepo -m realrepo`` (or ``CODEATLAS_REALREPO=1``). Each test
clones its repository at depth 1 at the pinned commit and checks the facts that a pack
got wrong before (see ``docs/notes/packs-real-repos.md``). Clones are kept in
``CODEATLAS_REALREPO_CACHE`` when it is set, so a second run needs no network; otherwise
in a temporary folder. A clone that fails (offline, GitHub unreachable) skips its test.
"""

from __future__ import annotations

import os
import re
import subprocess
from collections import Counter
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from codeatlas.explore.survey import survey_source

pytestmark = pytest.mark.realrepo

Survey = dict[str, Any]


def _entries(result: Survey, what: str) -> list[dict[str, Any]]:
    return [e for e in result["entry_points"] if e["what"] == what]


def _runtime(result: Survey, kind: str) -> list[dict[str, Any]]:
    return [r for r in result["runtime"] if r["kind"] == kind]


def _languages(result: Survey) -> dict[str, dict[str, Any]]:
    return {x["language"]: x for x in result["languages"]}


def _packs(result: Survey) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def _tables(result: Survey) -> set[tuple[str, str]]:
    return {(t["name"], t["path"]) for t in result["tables"]}


def check_glow(result: Survey) -> None:
    assert {"go", "go_cobra", "dockerfile", "docker"} <= _packs(result)
    # One image per Dockerfile, not one from each of the docker and dockerfile packs.
    assert [r["path"] for r in _runtime(result, "image")] == ["Dockerfile"]
    assert ("glow", "main.go") in {(e["name"], e["path"]) for e in _entries(result, "program")}


def check_hyperfine(result: Survey) -> None:
    assert {"rust", "rust_clap"} <= _packs(result)
    assert ("rust-binary", "hyperfine") in {(u["kind"], u["name"]) for u in result["units"]}
    # Several commands declared in one file say which file, not "7 files in .".
    names = {e["name"] for e in _entries(result, "cli")}
    assert "7 in pyproject.toml" in names
    assert not any(re.fullmatch(r"\d+ files in \.", name) for name in names)


def check_todoapi(result: Survey) -> None:
    assert {"aspnet", "efcore", "dotnet"} <= _packs(result)
    assert ("Todos", "Todo.Api/TodoDbContext.cs") in _tables(result)
    assert not [x for x in result["literals"] if x["kind"] == "table"], "tables are findings"
    # A test project's EnsureCreated/Migrate is not where the app starts.
    assert not [e for e in result["entry_points"] if "Tests" in e["path"]]
    languages = _languages(result)
    assert languages["css-generated"]["role"] == "generated"  # vendored bootstrap under wwwroot
    assert languages["css"]["files"] == 1


def check_taxonomy(result: Survey) -> None:
    assert {"nextjs", "prisma", "react"} <= _packs(result)
    assert _languages(result)["mdx"]["files"] == 15
    # `@@map(name: "users")` is the table name, not the model name `User`.
    names = {name for name, path in _tables(result) if path == "prisma/schema.prisma"}
    assert names == {"accounts", "posts", "sessions", "users", "verification_tokens"}
    assert len(_entries(result, "http-middleware")) == 1


def check_express_boilerplate(result: Survey) -> None:
    assert {"express", "mongoose"} <= _packs(result)
    routes = {e["path"]: e["count"] for e in _entries(result, "http-routes")}
    assert routes["src/routes/v1/user.route.js"] == 2, "Prettier-style `.route(` chains"
    collections = {t["name"] for t in result["tables"] if t["kind"] == "collection"}
    assert collections == {"Token", "User"}


def check_t3_turbo(result: Survey) -> None:
    assert {"nextjs", "turborepo", "drizzle"} <= _packs(result)
    scripts = Counter(e["path"] for e in _entries(result, "script"))
    assert scripts and max(scripts.values()) == 1, "one script candidate per package.json"
    assert _languages(result)["typescript-generated"]["files"] == 1  # routeTree.gen.ts


def check_petclinic(result: Survey) -> None:
    assert {"spring", "jvm", "kubernetes", "compose"} <= _packs(result)
    assert not [e for e in result["entry_points"] if "/src/test/" in f"/{e['path']}"]
    assert len(_entries(result, "spring-boot-app")) == 1
    platforms = Counter(r["detail"].get("platform") for r in _runtime(result, "workload"))
    assert platforms == {"compose": 2, "kubernetes": 2}


def check_fastapi_template(result: Survey) -> None:
    assert {"fastapi", "sqlalchemy", "alembic", "compose", "react", "vite"} <= _packs(result)
    names = {name for name, _ in _tables(result)}
    assert names == {"user", "item"}, "SQLModel table=True and op.create_table( on two lines"
    workloads = Counter(r["name"] for r in _runtime(result, "workload"))
    assert workloads and max(workloads.values()) == 1, "override files fold into one service"
    main = [e["what"] for e in result["entry_points"] if e["path"] == "frontend/src/main.tsx"]
    assert sorted(main) == ["router", "spa-mount"], "react's and vite's router rows fold"


def check_petstore(result: Survey) -> None:
    assert {"openapi", "jvm"} <= _packs(result)
    apps = [(e["name"], e["path"]) for e in _entries(result, "http-app")]
    assert apps == [
        ("org.glassfish.jersey.servlet.ServletContainer", "src/main/webapp/WEB-INF/web.xml")
    ]
    assert len({x["value"] for x in result["literals"] if x["kind"] == "operation-id"}) == 19


def check_smrvfx(result: Survey) -> None:
    assert "unity" in _packs(result)
    assert _languages(result)["vfx-graph"]["files"] == 3
    assert [e["name"] for e in _entries(result, "first-scene")] == ["Assets/Karate.unity"]


def check_nest(result: Survey) -> None:
    assert "nestjs" in _packs(result)
    modules = [u for u in result["units"] if u["kind"] == "nestjs-module"]
    assert modules and not [u for u in modules if u["name"] in ("that", "is", "token")]
    assert not [u for u in modules if u["path"].endswith("errors/test")]


#: (repository, commit, check). Commits are the ones docs/notes/packs-real-repos.md reports.
REPOS: list[tuple[str, str, Callable[[Survey], None]]] = [
    ("charmbracelet/glow", "6ede681f674bf55802295860dd53cd43cdbfb50e", check_glow),
    ("sharkdp/hyperfine", "c5161524980522320c7d3425e714cc0965a869a5", check_hyperfine),
    ("davidfowl/TodoApi", "307a1eadbbd77a3004c318f2377e4818bc400af6", check_todoapi),
    ("shadcn-ui/taxonomy", "298a8857c7128a0d121e7f699dfd729f23b3966d", check_taxonomy),
    (
        "hagopj13/node-express-boilerplate",
        "179ae84efec61b14206d0305d941daed6c6d07f9",
        check_express_boilerplate,
    ),
    ("t3-oss/create-t3-turbo", "8f945b7bb3bfb3ca8358d48b1ff0214079bc11ee", check_t3_turbo),
    (
        "spring-projects/spring-petclinic",
        "1a87d2987d2cb7bd4247859db286b068cad1c40c",
        check_petclinic,
    ),
    (
        "fastapi/full-stack-fastapi-template",
        "a79cf1cd4c4b3884b24a9361844726736ae423fb",
        check_fastapi_template,
    ),
    ("swagger-api/swagger-petstore", "5cb909fc7780bc708151bce0014939acba8b212a", check_petstore),
    ("keijiro/Smrvfx", "1a6f21445599a49f717faac1e1e0ab69465834d1", check_smrvfx),
    ("nestjs/nest", "bfebc75880b4b90f7e869a3bf3e691a6a1986783", check_nest),
]


@pytest.fixture(scope="session")
def clones(tmp_path_factory: pytest.TempPathFactory) -> Path:
    cache = os.environ.get("CODEATLAS_REALREPO_CACHE")
    if cache:
        Path(cache).mkdir(parents=True, exist_ok=True)
        return Path(cache)
    return tmp_path_factory.mktemp("realrepos")


def _clone(into: Path, repo: str, commit: str) -> Path:
    """The repository at the commit, fetched at depth 1. Skips the test if that fails."""
    folder = into / f"{repo.replace('/', '__')}@{commit[:12]}"
    if (folder / ".git").is_dir():
        head = subprocess.run(
            ["git", "-C", str(folder), "rev-parse", "HEAD"], capture_output=True, text=True
        )
        if head.stdout.strip() == commit:
            return folder
    folder.mkdir(parents=True, exist_ok=True)
    steps = [
        ["git", "init", "-q"],
        ["git", "fetch", "-q", "--depth", "1", f"https://github.com/{repo}.git", commit],
        ["git", "-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD"],
    ]
    for step in steps:
        done = subprocess.run(step, cwd=folder, capture_output=True, text=True, timeout=600)
        if done.returncode != 0:
            pytest.skip(f"could not fetch {repo}@{commit[:7]}: {done.stderr.strip()[:200]}")
    return folder


@pytest.mark.parametrize(
    ("repo", "commit", "check"), REPOS, ids=[repo.split("/")[1] for repo, _, _ in REPOS]
)
def test_real_repository(
    clones: Path, repo: str, commit: str, check: Callable[[Survey], None]
) -> None:
    check(survey_source("x", _clone(clones, repo, commit)))
