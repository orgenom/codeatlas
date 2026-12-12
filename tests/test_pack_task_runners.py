"""The task runner packs (make, just, taskfile, shell_scripts, tox, nox, invoke, poe, mise) on small trees built in ``tmp_path``."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems
from codeatlas.explore.survey import survey_source

MINE = {"make", "just", "taskfile", "shell_scripts", "tox", "nox", "invoke", "poe", "mise"}

SHELL = {
    "scripts/build.sh": """#!/usr/bin/env bash
set -euo pipefail
# usage: ./scripts/test.sh is not called here
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$(dirname "$0")/lib/common.sh"
. "$ROOT/scripts/lib/env"
PORT="${PORT:-8080}"
echo "$DATABASE_URL $REGISTRY $LOCAL_ONLY $HOME"
"$ROOT/ci/publish.sh" --tag "${IMAGE_TAG:?missing}"
python tools/gen.py
""",
    "scripts/test.sh": "echo test\n",
    "scripts/lib/common.sh": '#!/usr/bin/env bash\nLOCAL_ONLY=1\nlog() { echo "$*"; }\n',
    "scripts/lib/env": "REGISTRY=ghcr.io/acme\n",
    "ci/publish.sh": 'docker push "$REGISTRY/app:$1"\n',
    "tools/gen.py": "print(1)\n",
    "helper.sh": "echo helper\n",
    "win/build.ps1": '. "$PSScriptRoot\\common.ps1"\nWrite-Host $env:BUILD_CONFIGURATION $env:PATH\n& "$PSScriptRoot/pack.cmd"\n',
    "win/common.ps1": "function X {}\n",
    "win/pack.cmd": "@echo off\nrem call old.cmd\nif not defined NUGET_KEY exit /b 1\ncall %~dp0build.ps1\n",
    ".github/workflows/ci.yml": "name: CI\non: [push]\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ./ci/publish.sh v1\n      - run: pwsh win/build.ps1\n",
}

MAKE = {
    "Makefile": """# Developer entry points
include mk/docker.mk
-include local.mk $(ROOT)/mk/missing.mk

IMAGE ?= acme/shop
VERSION := $(shell ./scripts/version.sh)
GOFLAGS = -trimpath
.DEFAULT_GOAL := help

.PHONY: help build test lint \\
        deploy docs

help: ## Show help
\t@grep -E '^[a-z]+:' $(MAKEFILE_LIST)

build: lint gen/api.pb.go | out  # compile
\tgo build $(GOFLAGS) ./...

test: build
\tpython tools/seed.py
\tDB=$$TEST_DATABASE_URL go test ./...

lint:
\t./scripts/lint.sh

deploy: build push
ifndef DEPLOY_ENV
\t$(error DEPLOY_ENV is not set)
endif
\tfor F in a b; do echo $$F $$KUBECONFIG; done
\tbash $(CURDIR)/scripts/deploy.sh $(DEPLOY_ENV)

docs:
\t$(MAKE) -C docs html
\tcd web && $(MAKE) build

gen/api.pb.go: api.proto
\tprotoc api.proto

out:
\tmkdir -p out

%.o: %.c
\tcc -c $<

build: CGO_ENABLED = 0
""",
    "mk/docker.mk": "REGISTRY ?= ghcr.io\n\n.PHONY: push\npush:\n\tdocker push $(REGISTRY)/$(IMAGE)\n\t./scripts/lint.sh\n",
    "docs/Makefile": "html:\n\tsphinx-build . _build\n",
    "web/GNUmakefile": "build:\n\tnpm run build\n",
    "scripts/version.sh": "#!/bin/sh\ngit describe\n",
    "scripts/lint.sh": "#!/bin/sh\ngolangci-lint run\n",
    "scripts/deploy.sh": "#!/bin/sh\nkubectl apply -f k8s/\n",
    "tools/seed.py": "print('seed')\n",
    "api.proto": "syntax = 3;\n",
}

JUST = {
    "justfile": """set dotenv-load
import 'ci/ci.just'
mod docs
mod? ops 'deploy/ops.just'

registry := env('REGISTRY', 'ghcr.io')
export DATABASE_URL := env_var('DATABASE_URL')
alias b := build

# Build everything
default: build test

build target='debug': _gen (lint "strict")
    cargo build --profile {{target}}
    ./scripts/sign.sh

test *args: build && notify
    cargo test {{args}}
    python {{justfile_directory()}}/tools/report.py

lint mode:
    cargo clippy

[private]
notify:
    echo done

_gen:
    ./scripts/gen.sh
""",
    "ci/ci.just": "ci: \n    ../scripts/sign.sh\n",
    "docs/mod.just": "serve:\n    mkdocs serve\n",
    "deploy/ops.just": "rollout:\n    kubectl rollout restart deploy/api\n",
    "scripts/sign.sh": "#!/bin/sh\ncosign sign\n",
    "scripts/gen.sh": "#!/bin/sh\necho gen\n",
    "tools/report.py": "print(1)\n",
}
TASK = {
    "Taskfile.yml": """version: '3'

includes:
  docs: ./docs
  docker:
    taskfile: ./ops/docker.yml
    dir: ./ops
  remote: https://example.com/Taskfile.yml

env:
  GOFLAGS: -trimpath

vars:
  BIN: shop

tasks:
  default:
    deps: [build]

  build:
    desc: Build the binary
    deps:
      - lint
      - task: gen
        vars: { MODE: fast }
    cmds:
      - go build -o {{.BIN}} ./...
      - ./scripts/sign.sh "$SIGNING_KEY" $GOFLAGS

  test:
    deps: [build, lint]
    requires:
      vars: [TEST_DATABASE_URL]
    cmds:
      - task: docker:up
      - python tools/seed.py
      - '{{.ROOT_DIR}}/scripts/test.sh'

  lint: golangci-lint run

  gen:
    internal: true
    cmds:
      - go generate ./...
""",
    "docs/Taskfile.yml": "version: '3'\ntasks:\n  serve:\n    cmds:\n      - mkdocs serve\n",
    "ops/docker.yml": "version: '3'\ntasks:\n  up:\n    cmds:\n      - ./up.sh\n      - docker compose up -d\n",
    "ops/up.sh": "#!/bin/sh\necho up\n",
    "ops/other.yml": "steps:\n  - run: ./up.sh\n",
    "scripts/sign.sh": "#!/bin/sh\ncosign sign\n",
    "scripts/test.sh": "#!/bin/sh\ngo test ./...\n",
    "tools/seed.py": "print(1)\n",
}
PY = {
    "tox.ini": """[tox]
env_list =
    py{311,312}
    lint, docs
[testenv]
pass_env =
    DATABASE_URL
    CI_*
deps = pytest
commands = pytest {posargs}

[testenv:lint]
passenv = RUFF_CACHE_DIR
commands =
    ruff check src
    bash {toxinidir}/scripts/typecheck.sh
    python scripts/check_versions.py --token {env:RELEASE_TOKEN:}

[testenv:integration]
commands = pytest tests/integration
""",
    "noxfile.py": "import nox\n\n@nox.session\ndef tests(session):\n    session.run('pytest')\n\n@nox.session(python=['3.11', '3.12'])\ndef lint(session):\n    session.run('ruff', 'check')\n",
    "tasks.py": "from invoke import task\n\n@task\ndef build(c):\n    c.run('python -m build')\n\n@task(pre=[build])\ndef publish(c):\n    c.run('twine upload dist/*')\n",
    "pyproject.toml": """[project]
name = "shop"
version = "1.0"

[project.scripts]
shop = "shop.cli:main"

[tool.poe.tasks]
test = "pytest tests"
lint = "bash scripts/typecheck.sh"
seed = { script = "shop.tools.seed:main" }
check = ["lint", "test"]
_clean = "rm -rf dist"

[tool.poe.tasks.release]
cmd = "python scripts/check_versions.py"
deps = ["check", "_clean"]
""",
    "src/shop/__init__.py": "",
    "src/shop/cli.py": "def main(): ...\n",
    "src/shop/tools/__init__.py": "",
    "src/shop/tools/seed.py": "def main(): ...\n",
    "scripts/typecheck.sh": "#!/bin/sh\npyright\n",
    "scripts/check_versions.py": "print(1)\n",
    "mise.toml": """[tools]
node = "20"
python = { version = "3.12" }
"npm:prettier" = "latest"

[env]
NODE_ENV = "development"

[tasks.build]
run = "./scripts/typecheck.sh"
depends = ["lint"]

[tasks.lint]
run = "ruff check"
""",
    ".tool-versions": "nodejs 20.11.0\n# comment\ngolang 1.22.1\n",
}

PLAIN = {
    "README.md": "# Notes\n\nRun `make build` or `./scripts/build.sh` (neither exists here).\n",
    "pyproject.toml": '[project]\nname = "plain"\nversion = "1.0"\n\n[tool.ruff]\nline-length = 100\n',
    "src/plain/__init__.py": "",
    "src/plain/tasks.py": "from celery import shared_task\n\n@shared_task\ndef send(): ...\n",
    "config/app.yml": "tasks:\n  build:\n    cmds:\n      - ./run.sh\n",
}


#: Windows keeps no executable bit on disk; there the detector reads git's index instead,
#: and these fixtures are not git checkouts.
BIT = "" if os.name == "nt" else " and executable bit"


def survey(tmp_path: Path, tree: dict[str, str], library: str = "/lib/") -> dict[str, Any]:
    """Write ``tree`` and survey it. Files with a shebang are made executable, except libraries."""
    root = tmp_path / "repo"
    for rel, text in tree.items():
        file = root / rel
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text, encoding="utf-8")
        if text.startswith("#!") and library not in rel:
            os.chmod(file, 0o755)
    return survey_source("s", root)


def names(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def entries(result: dict[str, Any], what: str) -> dict[str, dict[str, Any]]:
    return {e["path"]: e for e in result["entry_points"] if e["what"] == what}


def refs(result: dict[str, Any]) -> dict[tuple[str, str], int]:
    return {(r[0], r[1]): r[4] for r in result["references"]}


def literals(result: dict[str, Any], kind: str) -> set[tuple[str, str]]:
    return {(x["value"], x["path"]) for x in result["literals"] if x["kind"] == kind}


def tasks(result: dict[str, Any]) -> set[tuple[str, str]]:
    return {(d["unit"], d["on"]) for d in result["dependencies"] if d["kind"] == "task"}


def test_packs_load_with_guides_and_names_matching_folders() -> None:
    packs = ecosystems()
    for name in MINE:
        pack = packs[name]
        assert pack.guide is not None and pack.guide.parent.name == name
        assert len(pack.guide.read_text(encoding="utf-8").splitlines()) <= 45
        assert not pack.always
        for rule in pack.entries:
            assert rule.trigger and rule.trigger_kind in ("person", "pipeline")
    assert packs["tox"].requires == packs["nox"].requires == packs["invoke"].requires == ["python"]


def test_none_of_them_switch_on_without_their_files(tmp_path: Path) -> None:
    result = survey(tmp_path, PLAIN)
    assert not names(result) & MINE
    assert not entries(result, "task-pipeline") and not entries(result, "script")
    assert not tasks(result)
    assert not literals(result, "env") and not literals(result, "mise-tool")
    assert not result["references"]


def test_make_targets_are_one_entry_per_makefile(tmp_path: Path) -> None:
    result = survey(tmp_path, MAKE)
    assert "make" in names(result) and not names(result) & {"just", "taskfile", "tox", "mise"}
    found = entries(result, "task-pipeline")
    assert set(found) == {
        "Makefile",
        "docs/Makefile",
        "web/GNUmakefile",
    }  # mk/docker.mk is a fragment
    top = found["Makefile"]
    # 8 own targets (the pattern rule and .PHONY are not targets) and `push` from the include.
    assert top["count"] == 9
    assert top["trigger_kind"] == "person"
    assert top["name"].startswith("help, build, test, lint, deploy, docs")
    assert "+1 from included files" in top["name"]
    assert top["detail"] == "default goal: help; .PHONY: help, build, test, lint, deploy, docs"
    assert top["line"] == 13
    assert "bare `make` builds `html`" in found["docs/Makefile"]["trigger"]
    languages = {x["language"]: x for x in result["languages"]}
    assert languages["make"]["files"] == 4 and languages["make"]["role"] == "config"


def test_make_prerequisites_includes_scripts_and_env(tmp_path: Path) -> None:
    result = survey(tmp_path, MAKE)
    assert tasks(result) == {
        ("Makefile:build", "lint"),
        ("Makefile:build", "gen/api.pb.go"),
        ("Makefile:build", "out"),  # order-only, after the `|`
        ("Makefile:test", "build"),
        ("Makefile:deploy", "build"),
        ("Makefile:deploy", "push"),  # defined in the included mk/docker.mk
    }  # `api.proto` is a file prerequisite, not a task
    assert refs(result) == {
        ("Makefile", "mk/docker.mk"): 1,  # include; local.mk and $(ROOT)/mk/missing.mk do not exist
        ("Makefile", "docs/Makefile"): 1,  # $(MAKE) -C docs
        ("Makefile", "web/GNUmakefile"): 1,  # cd web && $(MAKE)
        ("Makefile", "scripts/version.sh"): 1,  # $(shell ./scripts/version.sh)
        ("Makefile", "scripts/lint.sh"): 1,
        ("Makefile", "scripts/deploy.sh"): 1,  # bash $(CURDIR)/scripts/deploy.sh
        ("Makefile", "tools/seed.py"): 1,
        ("mk/docker.mk", "scripts/lint.sh"): 1,  # looked up from the fragment's folder upwards
    }
    assert literals(result, "env") == {
        ("IMAGE", "Makefile"),  # ?=
        ("TEST_DATABASE_URL", "Makefile"),  # $$NAME in a recipe
        ("DEPLOY_ENV", "Makefile"),  # ifndef on a name the file never sets
        ("KUBECONFIG", "Makefile"),
        ("REGISTRY", "mk/docker.mk"),
    }  # not F (a loop variable), DB (set on the line), GOFLAGS or CGO_ENABLED (assigned)
    scripts = entries(result, "script")
    assert set(scripts) == {"scripts/version.sh", "scripts/lint.sh", "scripts/deploy.sh"}
    assert "named by Makefile, mk/docker.mk" in scripts["scripts/lint.sh"]["trigger"]


def test_make_ignores_automake_inputs(tmp_path: Path) -> None:
    tree = {
        "Makefile": "all:\n\t@true\n",
        "Makefile.am": "bin_PROGRAMS = x\nall: x\n\t./build.sh\n",
        "Makefile.dev": "up:\n\t./build.sh\n",
        "build.sh": "echo\n",
    }
    result = survey(tmp_path, tree)
    assert refs(result) == {("Makefile.dev", "build.sh"): 1}
    assert set(entries(result, "task-pipeline")) == {"Makefile"}  # the only one bare `make` reads


def test_just_recipes_dependencies_imports_and_modules(tmp_path: Path) -> None:
    result = survey(tmp_path, JUST)
    assert "just" in names(result) and "make" not in names(result)
    found = entries(result, "task-pipeline")
    assert set(found) == {"justfile"}  # imported and module files are not surfaces of their own
    entry = found["justfile"]
    assert (entry["name"], entry["count"], entry["line"]) == ("default, build, test, lint", 4, 11)
    assert (
        entry["trigger_kind"] == "person"
        and entry["detail"] == "default recipe: default; 2 private"
    )
    assert tasks(result) == {
        ("justfile:default", "build"),
        ("justfile:default", "test"),
        ("justfile:build", "_gen"),
        ("justfile:build", "lint"),  # (lint "strict"): the argument is not a recipe
        ("justfile:test", "build"),
        ("justfile:test", "notify"),  # after `&&`
    }
    assert refs(result) == {
        ("justfile", "ci/ci.just"): 1,
        ("justfile", "docs/mod.just"): 1,
        ("justfile", "deploy/ops.just"): 1,
        ("justfile", "scripts/sign.sh"): 1,
        ("justfile", "scripts/gen.sh"): 1,
        ("justfile", "tools/report.py"): 1,  # {{justfile_directory()}}/tools/report.py
        ("ci/ci.just", "scripts/sign.sh"): 1,
    }
    assert literals(result, "env") == {("REGISTRY", "justfile"), ("DATABASE_URL", "justfile")}
    assert {x["language"]: x["files"] for x in result["languages"]}["just"] == 4


def test_taskfile_tasks_dependencies_and_includes(tmp_path: Path) -> None:
    tree = {**TASK, ".task/checksum/sum": "abc\n"}
    result = survey(tmp_path, tree)
    assert "taskfile" in names(result) and "jsonschema" not in names(result)
    found = entries(result, "task-pipeline")
    assert set(found) == {"Taskfile.yml", "docs/Taskfile.yml"}  # ops/docker.yml is only included
    entry = found["Taskfile.yml"]
    assert (entry["name"], entry["count"], entry["line"]) == ("default, build, test, lint", 4, 16)
    assert entry["detail"] == "includes: docs, docker, remote; 1 internal"
    assert "bare `task` runs `default`" in entry["trigger"] and entry["trigger_kind"] == "person"
    assert tasks(result) == {
        ("Taskfile.yml:default", "build"),
        ("Taskfile.yml:build", "lint"),
        ("Taskfile.yml:build", "gen"),
        ("Taskfile.yml:test", "build"),
        ("Taskfile.yml:test", "lint"),
        ("Taskfile.yml:test", "docker:up"),  # a `- task:` call inside cmds
    }
    assert refs(result) == {
        ("Taskfile.yml", "docs/Taskfile.yml"): 1,  # short include of a folder
        ("Taskfile.yml", "ops/docker.yml"): 1,  # long include; `dir: ./ops` is not counted again
        ("Taskfile.yml", "scripts/sign.sh"): 1,
        ("Taskfile.yml", "scripts/test.sh"): 1,  # '{{.ROOT_DIR}}/scripts/test.sh'
        ("Taskfile.yml", "tools/seed.py"): 1,
        ("ops/docker.yml", "ops/up.sh"): 1,  # an included file is a Taskfile whatever its name
    }  # ops/other.yml names ./up.sh too, and is not a Taskfile
    assert literals(result, "env") == {
        ("SIGNING_KEY", "Taskfile.yml"),
        ("TEST_DATABASE_URL", "Taskfile.yml"),  # requires: vars:
    }  # not GOFLAGS: the `env:` block sets it
    assert any(
        d["path"].startswith(".task") and d["rule"] == "taskfile pack" for d in result["ignored"]
    )


def test_shell_scripts_need_proof_to_be_entries(tmp_path: Path) -> None:
    result = survey(tmp_path, SHELL)
    assert "shell_scripts" in names(result)
    found = entries(result, "script")
    assert set(found) == {"scripts/build.sh", "scripts/test.sh", "ci/publish.sh", "win/build.ps1"}
    # Not helper.sh (nothing proves it), scripts/lib/common.sh and win/common.ps1 (only sourced),
    # win/pack.cmd (named by a script, which is not a runner).
    build = found["scripts/build.sh"]
    assert build["trigger_kind"] == "person"
    assert (
        build["trigger"]
        == "Someone runs the script. Proof: in a scripts or bin folder; shebang" + BIT + "."
    )
    publish = found["ci/publish.sh"]
    assert publish["trigger_kind"] == "pipeline"
    assert (
        publish["trigger"]
        == "A pipeline runs the script. Proof: named by .github/workflows/ci.yml."
    )
    assert found["win/build.ps1"]["trigger_kind"] == "pipeline"
    languages = {x["language"]: x["files"] for x in result["languages"]}
    assert languages["batch"] == 1 and languages["powershell"] == 2 and languages["shell"] == 5


def test_shell_references_and_env_reads(tmp_path: Path) -> None:
    result = survey(tmp_path, SHELL)
    mine = {pair: n for pair, n in refs(result).items() if not pair[0].startswith(".github/")}
    assert mine == {
        ("scripts/build.sh", "scripts/lib/common.sh"): 1,  # source "$(dirname "$0")/lib/common.sh"
        ("scripts/build.sh", "scripts/lib/env"): 1,  # . "$ROOT/scripts/lib/env": no extension
        ("scripts/build.sh", "ci/publish.sh"): 1,  # "$ROOT/ci/publish.sh"
        ("scripts/build.sh", "tools/gen.py"): 1,
        ("win/build.ps1", "win/common.ps1"): 1,  # dot-sourcing with a backslash
        ("win/build.ps1", "win/pack.cmd"): 1,
        ("win/pack.cmd", "win/build.ps1"): 1,  # call %~dp0build.ps1
    }  # scripts/test.sh is named only in a comment; `rem call old.cmd` is a comment too
    assert literals(result, "env") == {
        ("PORT", "scripts/build.sh"),  # ${PORT:-8080}, though the same line assigns it
        ("DATABASE_URL", "scripts/build.sh"),
        ("IMAGE_TAG", "scripts/build.sh"),  # ${IMAGE_TAG:?missing}
        ("REGISTRY", "ci/publish.sh"),
        ("BUILD_CONFIGURATION", "win/build.ps1"),
        ("NUGET_KEY", "win/pack.cmd"),
    }  # not ROOT (assigned), LOCAL_ONLY and REGISTRY in build.sh (set by sourced files), HOME, PATH


def test_a_script_named_by_a_runner_is_a_persons_even_without_shebang(tmp_path: Path) -> None:
    tree = {
        "Makefile": "up:\n\t./dev/up.sh\n",
        "dev/up.sh": "docker compose up\n",
        "dev/lib.sh": "#!/bin/sh\nx() { :; }\n",
        "script/run": "#!/usr/bin/env bash\n. ./dev/lib.sh\n",
        "script/bootstrap": "#!/bin/sh\necho hi\n",
        "script/notes": "plain text\n",
    }
    found = entries(survey(tmp_path, tree, library="lib.sh"), "script")
    assert set(found) == {
        "dev/up.sh",
        "script/bootstrap",
        "script/run",
    }  # not dev/lib.sh, script/notes
    assert found["dev/up.sh"]["trigger"] == "Someone runs the script. Proof: named by Makefile."
    assert found["dev/up.sh"]["trigger_kind"] == "person"


def test_tox_nox_invoke_poe_and_mise_side_by_side(tmp_path: Path) -> None:
    tree = {
        **PY,
        ".tox/py312/pyvenv.cfg": "home = /usr\n",
        ".nox/tests/pyvenv.cfg": "home = /usr\n",
    }
    result = survey(tmp_path, tree)
    assert {"tox", "nox", "invoke", "poe", "mise", "python"} <= names(result)
    found = entries(result, "task-pipeline")
    assert set(found) == {"tox.ini", "noxfile.py", "tasks.py", "pyproject.toml", "mise.toml"}
    assert all(e["trigger_kind"] == "person" for e in found.values())
    assert (found["tox.ini"]["name"], found["tox.ini"]["count"]) == (
        "py{311,312}, lint, docs, integration",
        4,
    )
    assert (found["noxfile.py"]["count"], found["noxfile.py"]["line"]) == (2, 3)
    assert (found["tasks.py"]["count"], found["tasks.py"]["line"]) == (2, 3)
    assert (found["pyproject.toml"]["name"], found["pyproject.toml"]["count"]) == (
        "test, lint, seed, check, release",
        5,
    )
    assert found["pyproject.toml"]["line"] == 8
    assert (found["mise.toml"]["name"], found["mise.toml"]["count"]) == ("build, lint", 2)
    assert tasks(result) == {
        ("pyproject.toml:check", "lint"),
        ("pyproject.toml:check", "test"),
        ("pyproject.toml:release", "check"),
        ("pyproject.toml:release", "_clean"),
        ("mise.toml:build", "lint"),
    }
    assert refs(result) == {
        ("tox.ini", "scripts/typecheck.sh"): 1,  # bash {toxinidir}/scripts/typecheck.sh
        ("tox.ini", "scripts/check_versions.py"): 1,
        ("pyproject.toml", "scripts/typecheck.sh"): 1,
        ("pyproject.toml", "scripts/check_versions.py"): 1,
        ("pyproject.toml", "src/shop/tools/seed.py"): 1,  # script = "shop.tools.seed:main"
        ("mise.toml", "scripts/typecheck.sh"): 1,
    }
    assert literals(result, "env") == {
        ("DATABASE_URL", "tox.ini"),
        ("RUFF_CACHE_DIR", "tox.ini"),
        ("RELEASE_TOKEN", "tox.ini"),  # {env:RELEASE_TOKEN:}
    }  # `CI_*` is a glob; NODE_ENV in mise.toml is set, not read
    tools = {
        (x["value"], x["detail"]["version"], x["path"])
        for x in result["literals"]
        if x["kind"] == "mise-tool"
    }
    assert tools == {
        ("node", "20", "mise.toml"),
        ("python", "3.12", "mise.toml"),
        ("npm:prettier", "latest", "mise.toml"),
        ("nodejs", "20.11.0", ".tool-versions"),
        ("golang", "1.22.1", ".tool-versions"),
    }
    rules = {d["rule"] for d in result["ignored"]}
    assert {"tox pack", "nox pack"} <= rules
    languages = {x["language"]: x["role"] for x in result["languages"]}
    assert languages["tool-versions"] == "config" and languages["ini"] == "config"


def test_invoke_needs_the_import_and_poe_needs_the_table(tmp_path: Path) -> None:
    result = survey(tmp_path, PLAIN)  # a Celery tasks.py and a pyproject.toml without poe
    assert not names(result) & {"invoke", "poe"}
    fabric = survey(
        tmp_path / "fab",
        {"fabfile.py": "from fabric import task\n\n@task\ndef deploy(c):\n    c.run('uptime')\n"},
    )
    assert "invoke" in names(fabric)
    assert entries(fabric, "task-pipeline")["fabfile.py"]["count"] == 1


def test_git_index_marks_executables_where_the_disk_cannot(tmp_path: Path) -> None:
    """On Windows the executable bit comes from git's index (mode 100755)."""
    import shutil
    import subprocess

    import pytest

    from codeatlas.explore.ecosystems.shell_scripts import detect

    if not shutil.which("git"):
        pytest.skip("git is not installed")
    root = tmp_path / "repo"
    (root / "scripts").mkdir(parents=True)
    for name in ("run.sh", "lib.sh"):
        (root / "scripts" / name).write_text("#!/bin/sh\necho hi\n", encoding="utf-8")
    git = ["git", "-C", str(root)]
    subprocess.run([*git, "init", "-q"], check=True)
    subprocess.run([*git, "add", "."], check=True)
    subprocess.run([*git, "update-index", "--chmod=+x", "scripts/run.sh"], check=True)
    subprocess.run([*git, "update-index", "--chmod=-x", "scripts/lib.sh"], check=True)
    assert detect._git_executables(root) == frozenset({"scripts/run.sh"})
    # From a subfolder, paths stay relative to the folder surveyed.
    assert detect._git_executables(root / "scripts") == frozenset({"run.sh"})
