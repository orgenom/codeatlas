"""The container and CI packs: compose, dockerfile, github_actions, gitlab_ci,
azure_pipelines, circleci, jenkins and bitbucket_pipelines."""
# ruff: noqa: E501
# Inline fixtures read better on one line each, as in test_explore.py.

from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems, present
from codeatlas.explore.survey import survey_source

NEW = {
    "compose", "dockerfile", "github_actions", "gitlab_ci", "azure_pipelines", "circleci",
    "jenkins", "bitbucket_pipelines",
}  # fmt: skip


def _repo(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _on(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def _entries(result: dict[str, Any]) -> set[tuple[str, str, str]]:
    return {(e["what"], e["path"], e["trigger_kind"]) for e in result["entry_points"]}


def _literals(result: dict[str, Any], kind: str) -> set[str]:
    return {x["value"] for x in result["literals"] if x["kind"] == kind}


def _refs(result: dict[str, Any]) -> set[tuple[str, str]]:
    return {(r[0], r[1]) for r in result["references"]}


def _runtime(result: dict[str, Any], kind: str) -> dict[str, dict[str, Any]]:
    return {r["name"]: r["detail"] for r in result["runtime"] if r["kind"] == kind}


def _deps(result: dict[str, Any], kind: str) -> set[tuple[str, str]]:
    return {(d["unit"], d["on"]) for d in result["dependencies"] if d["kind"] == kind}


PLAIN = {
    "pyproject.toml": '[project]\nname = "plain"\n',
    "plain/__init__.py": "",
    "plain/main.py": "if __name__ == '__main__':\n    print('hi')\n",
    "config/settings.yml": "database:\n  host: ${DB_HOST}\n  template: base.yml\n",
    "README.md": "# plain\n",
}

COMPOSE = """\
name: shop
include:
  - infra/compose.metrics.yaml
services:
  api:
    build:
      context: ./services/api
      dockerfile: Dockerfile
      target: runtime
    ports:
      - "8000:8000"
      - "127.0.0.1:9229:9229"
    env_file:
      - ./config/api.env
    environment:
      DATABASE_URL: postgres://db:5432/shop
      REDIS_URL: redis://cache:6379/0
      SENTRY_DSN: ${SENTRY_DSN:-}
    depends_on:
      db:
        condition: service_healthy
      cache:
        condition: service_started
    networks: [backend]
  worker:
    build: ./services/api
    command: celery -A shop worker
    environment:
      - BROKER_URL=amqp://queue
      - LOG_LEVEL
    depends_on:
    - queue
    - db
  web:
    image: nginx:1.27
    ports: ["80:80"]
    volumes:
      - ./deploy/nginx.conf:/etc/nginx/nginx.conf:ro
      - static:/usr/share/nginx/html
    depends_on: [api]
  db:
    image: postgres:16-alpine
    volumes:
      - pgdata:/var/lib/postgresql/data
  cache:
    image: docker.io/library/redis:7
  queue:
    image: rabbitmq:3-management
  events:
    image: confluentinc/cp-kafka:7.6.0
volumes:
  pgdata:
  static:
networks:
  backend:
"""

API_DOCKERFILE = """\
# syntax=docker/dockerfile:1
ARG PYTHON_VERSION=3.12
FROM python:${PYTHON_VERSION}-slim AS base
ENV PYTHONUNBUFFERED=1 APP_HOME=/app

FROM base AS build
COPY pyproject.toml uv.lock ./
RUN pip install uv && \\
    uv sync --frozen
CMD ["pytest"]

FROM gcr.io/distroless/python3 AS runtime
COPY --from=build /app/.venv /app/.venv
COPY entrypoint.sh /entrypoint.sh
COPY src/ /app/src/
ENV PORT 8000
EXPOSE 8000 9229/tcp
HEALTHCHECK --interval=30s \\
    CMD curl -f http://localhost:8000/health
ENTRYPOINT ["/entrypoint.sh"]
CMD ["uvicorn", "shop.api:app"]
"""

STACK = {
    "compose.yaml": COMPOSE,
    "compose.override.yaml": "services:\n  api:\n    build: ./services/api\n    ports:\n      - '5678:5678'\n"
                             "  mailhog:\n    image: mailhog/mailhog\n",
    "infra/compose.metrics.yaml": "services:\n  prometheus:\n    image: prom/prometheus\n",
    "config/api.env": "API_KEY=x\n",
    "deploy/nginx.conf": "events {}\n",
    "deploy/values.yml": "replicas: 2\nhost: ${HELM_HOST}\nitems:\n  - ./config/api.env\n",
    "services/api/Dockerfile": API_DOCKERFILE,
    "services/api/entrypoint.sh": "#!/bin/sh\nexec \"$@\"\n",
    "services/api/pyproject.toml": '[project]\nname = "shop-api"\n',
    "services/api/uv.lock": "version = 1\n",
    "services/api/src/shop/api.py": "from fastapi import FastAPI\napp = FastAPI()\n",
    "tools/migrate.dockerfile": "FROM alpine:3.20\nCOPY tools/run.sh /run.sh\nCMD [\"/run.sh\"]\n",
    "tools/run.sh": "#!/bin/sh\n",
}  # fmt: skip


def test_packs_load_with_guides_and_stay_off_without_their_markers(tmp_path: Path) -> None:
    packs = ecosystems()
    assert NEW <= set(packs)
    for name in NEW:
        guide = packs[name].guide
        assert guide is not None and len(guide.read_text(encoding="utf-8").splitlines()) <= 45
        assert packs[name].description
    assert packs["compose"].requires == ["docker"] and packs["dockerfile"].requires == ["docker"]
    assert packs["github_actions"].requires == ["ci"]
    result = survey_source("plain", _repo(tmp_path, PLAIN))
    assert not NEW & _on(result)
    assert not result["literals"] and not result["runtime"]
    assert not [r for r in result["references"] if r[0].endswith(".yml")]
    # Names that look close are not markers.
    near = ["docs/compose.md", "src/compose.py", "docker/README.md", "ci/build.yml",
            "templates/.github/workflows/x.yml", "src/action.py", "pipelines.yml"]  # fmt: skip
    assert not NEW & {p.name for p in present(near)}


def test_compose_reads_a_stack(tmp_path: Path) -> None:
    result = survey_source("shop", _repo(tmp_path, STACK))
    assert {"compose", "dockerfile", "docker"} <= _on(result)

    stacks = {r["path"]: r for r in result["runtime"] if r["kind"] == "compose-project"}
    stack = stacks["compose.yaml"]
    assert stack["name"] == "shop" and stack["detail"]["folder"] == "."
    assert stack["detail"]["files"] == ["compose.yaml", "compose.override.yaml"]
    assert stack["detail"]["services"] == [
        "api", "worker", "web", "db", "cache", "queue", "events", "mailhog"
    ]  # fmt: skip
    assert stack["detail"]["builds"]["api"] == {
        "context": "services/api", "dockerfile": "services/api/Dockerfile",
        "manifests": ["services/api/pyproject.toml"],
    }, "the override layer is read last"  # fmt: skip
    assert stack["detail"]["builds"]["worker"]["manifests"] == ["services/api/pyproject.toml"]
    metrics = stacks["infra/compose.metrics.yaml"]
    assert metrics["name"] == "infra" and metrics["detail"]["services"] == ["prometheus"]

    assert _deps(result, "depends_on") == {
        ("api", "db"), ("api", "cache"), ("worker", "queue"), ("worker", "db"), ("web", "api")
    }  # fmt: skip
    assert _deps(result, "builds") == {
        ("api", "services/api/Dockerfile"), ("worker", "services/api/Dockerfile")
    }  # fmt: skip

    # A store image is one proof, a connection URL another: the two `environment:` URLs are the
    # datastore pack's rows (`proof: connection url`), beside the services they point at.
    proofs = [r["detail"]["proof"] for r in result["runtime"] if r["kind"] == "datastore"]
    assert sorted(proofs) == ["compose image", "compose image", "connection url", "connection url"]
    stores = {
        r["name"]: r["detail"] for r in result["runtime"]
        if r["kind"] in ("datastore", "broker") and r["detail"]["proof"] == "compose image"
    }  # fmt: skip
    assert {name: (d["engine"], d["role"]) for name, d in stores.items()} == {
        "db": ("postgres", "database"), "cache": ("redis", "cache"),
        "queue": ("rabbitmq", "queue"), "events": ("kafka", "stream"),
    }, "nginx, mailhog and prometheus are not stores"  # fmt: skip
    assert set(_runtime(result, "broker")) == {"queue", "events"}, "queues and streams are brokers"
    assert stores["db"]["image"] == "postgres:16-alpine"
    assert set(_runtime(result, "volume")) == {"pgdata", "static"}
    assert set(_runtime(result, "network")) == {"backend"}
    # `docker` lists the services of the files it reads. This pack adds only the ones it misses.
    services = [(r["path"], r["name"]) for r in result["runtime"] if r["kind"] == "workload"]
    assert len(services) == len(set(services)), "no service of one file is listed twice"
    assert {("compose.yaml", "api"), ("compose.override.yaml", "mailhog"),
            ("infra/compose.metrics.yaml", "prometheus")} <= set(services)  # fmt: skip
    # A service an override file changes is one row, on the base file, with both files.
    # (`docker` reads compose.yaml and this pack the override: the loader folds the two.)
    assert len({(p.rpartition("/")[0], n) for p, n in services}) == len(services)
    api = next(r for r in result["runtime"] if r["kind"] == "workload" and r["name"] == "api")
    assert api["path"] == "compose.yaml"
    assert api["detail"]["files"] == ["compose.yaml", "compose.override.yaml"]

    assert _literals(result, "port") >= {"8000", "9229", "80", "5678"}
    assert {"DATABASE_URL", "REDIS_URL", "SENTRY_DSN", "BROKER_URL", "LOG_LEVEL"} <= _literals(
        result, "env"
    )
    assert _literals(result, "compose-env-file") == {"./config/api.env"}
    assert _literals(result, "compose-variable") == {"SENTRY_DSN"}
    assert {"db", "cache", "queue", "api"} <= _literals(result, "compose-service")
    assert {"postgres:16-alpine", "nginx:1.27"} <= _literals(result, "image")

    refs = _refs(result)
    assert {
        ("compose.yaml", "services/api/Dockerfile"), ("compose.yaml", "config/api.env"),
        ("compose.yaml", "deploy/nginx.conf"), ("compose.yaml", "infra/compose.metrics.yaml"),
        ("compose.override.yaml", "services/api/Dockerfile"),
    } <= refs  # fmt: skip
    assert not [r for r in refs if r[0] == "deploy/values.yml"], "other YAML resolves nothing"


def test_dockerfile_reads_stages_ports_and_what_is_copied(tmp_path: Path) -> None:
    result = survey_source("shop", _repo(tmp_path, STACK))
    images = {r["path"]: r for r in result["runtime"] if r["kind"] == "image"}
    api = images["services/api/Dockerfile"]
    assert api["name"] == "api" and api["detail"]["folder"] == "services/api" and api["line"] == 12
    assert api["detail"]["stages"] == ["base", "build", "runtime"]
    assert api["detail"]["final_stage"] == "runtime" and api["detail"]["ports"] == ["8000", "9229"]
    assert api["detail"]["entrypoint"] == '["/entrypoint.sh"]'
    assert api["detail"]["cmd"] == '["uvicorn", "shop.api:app"]', "not pytest, not the healthcheck"
    assert images["tools/migrate.dockerfile"]["name"] == "migrate"
    # Images and stacks are runtime rows: the units are still the programs inside them.
    assert [u["kind"] for u in result["units"]] == ["python-project"]

    stages = _runtime(result, "dockerfile-stage")
    assert {name: d["final"] for name, d in stages.items()} == {
        "base": False, "build": False, "runtime": True
    }  # fmt: skip
    assert _deps(result, "base-image") == {
        ("services/api/Dockerfile", "gcr.io/distroless/python3"),
        ("tools/migrate.dockerfile", "alpine:3.20"),
    }, "an earlier stage and a `${ARG}` base are not dependencies"  # fmt: skip
    assert {"PYTHONUNBUFFERED", "APP_HOME", "PORT"} <= _literals(result, "env")
    assert _literals(result, "build-arg") == {"PYTHON_VERSION"}
    assert {"8000", "9229"} <= _literals(result, "port")

    # `docker` already reports CMD/ENTRYPOINT of `Dockerfile`. Only the names it misses are added.
    starts = [e for e in result["entry_points"] if e["what"] == "container-start"]
    assert [(e["path"], e["trigger_kind"]) for e in starts if e["path"].startswith("tools/")] == [
        ("tools/migrate.dockerfile", "lifecycle")
    ]
    assert [(e["line"], e["name"]) for e in starts if e["path"] == "services/api/Dockerfile"] == [
        (20, '["/entrypoint.sh"]'), (21, '["uvicorn", "shop.api:app"]')
    ], "the docker pack's two lines for the last stage, once each"  # fmt: skip
    assert any(lang["language"] == "docker" and lang["files"] == 2 for lang in result["languages"])

    refs = _refs(result)
    assert {
        ("services/api/Dockerfile", "services/api/entrypoint.sh"),
        ("services/api/Dockerfile", "services/api/pyproject.toml"),
        ("services/api/Dockerfile", "services/api/uv.lock"),
        ("tools/migrate.dockerfile", "tools/run.sh"),
    } <= refs, "from the Dockerfile's folder, else from the root"  # fmt: skip
    assert not [r for r in refs if r[0] == "services/api/Dockerfile" and ".venv" in r[1]]


RELEASE = """\
name: Release
on:
  push:
    tags: ['v*']
  schedule:
    - cron: '0 3 * * 1'
    - cron: '30 5 1 * *'
  workflow_dispatch:
env:
  REGISTRY: ghcr.io
jobs:
  test:
    uses: ./.github/workflows/reusable-test.yml
    secrets: inherit
  scan:
    uses: acme/platform/.github/workflows/scan.yml@v2
  publish:
    needs: [test]
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: ./.github/actions/setup
      - run: ./scripts/build.sh --release
      - name: Push
        run: |
          echo "${{ secrets.NPM_TOKEN }}" > ~/.npmrc
          npm publish --access public
        env:
          GH: ${{ secrets.GITHUB_TOKEN }}
  deploy-prod:
    needs: publish
    runs-on: ubuntu-latest
    environment:
      name: production
      url: https://example.test
    steps:
      - uses: azure/webapps-deploy@v3
        with:
          app-name: ${{ vars.APP_NAME }}
          publish-profile: ${{ secrets.AZURE_PROFILE }}
  release-notes:
    runs-on: ubuntu-latest
    steps:
      - run: python tools/notes.py
"""

ACTIONS = {
    ".github/workflows/release.yml": RELEASE,
    ".github/workflows/reusable-test.yml": "name: Tests\non:\n  workflow_call:\n    inputs:\n      node:\n        type: string\n"
                                           "jobs:\n  unit:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n",
    ".github/workflows/ci.yaml": "on: [push, pull_request]\njobs:\n  lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run lint\n",
    ".github/actions/setup/action.yml": "name: Setup\nruns:\n  using: composite\n  steps:\n"
                                        "    - run: ${{ github.action_path }}/install.sh\n      shell: bash\n",
    ".github/actions/setup/install.sh": "#!/bin/sh\n",
    ".github/dependabot.yml": "version: 2\nupdates: []\n",
    "scripts/build.sh": "#!/bin/sh\n",
    "tools/notes.py": "print('notes')\n",
    "charts/action.yml": "kind: something-else\nsteps:\n  - uses: ./nowhere\n",
    "package.json": '{"name": "site"}',
}  # fmt: skip


def test_github_actions_adds_timers_links_and_deploy_jobs(tmp_path: Path) -> None:
    result = survey_source("site", _repo(tmp_path, ACTIONS))
    assert {"github_actions", "ci"} <= _on(result)
    entries = _entries(result)
    assert ("ci-schedule", ".github/workflows/release.yml", "timer") in entries
    assert ("reusable-workflow", ".github/workflows/reusable-test.yml", "pipeline") in entries
    assert not [e for e in entries if e[0] == "ci-schedule" and "release" not in e[1]]
    # The `ci` pack's one line per workflow is still there, once: nothing is repeated.
    workflows = [e for e in result["entry_points"] if e["what"] == "ci-workflow"]
    assert len(workflows) == 3 and {e["trigger_kind"] for e in workflows} == {"pipeline"}
    timer = next(e for e in result["entry_points"] if e["what"] == "ci-schedule")
    assert timer["name"] == "Release" and timer["count"] == 2 and timer["line"] == 6
    assert timer["trigger"] == "Cron (UTC): 0 3 * * 1; 30 5 1 * *."

    actions = [u for u in result["units"] if u["kind"] == "github-action"]
    assert [(u["name"], u["path"], u["detail"]) for u in actions] == [
        ("Setup", ".github/actions/setup", {"using": "composite"})
    ], "an `action.yml` without `runs.using` is some other tool's file"

    jobs = _runtime(result, "ci-deploy-job")
    assert set(jobs) == {"publish", "deploy-prod", "release-notes"}
    assert jobs["publish"]["evidence"] == ["runs `npm publish`"]
    assert jobs["deploy-prod"]["evidence"] == [
        "environment: production",
        "uses azure/webapps-deploy",
    ]
    assert jobs["deploy-prod"]["environment"] == "production"
    assert jobs["release-notes"]["evidence"] == ["job name only"]
    assert _deps(result, "reusable-workflow") == {
        (".github/workflows/release.yml", "acme/platform/.github/workflows/scan.yml@v2")
    }

    assert _literals(result, "secret") == {"NPM_TOKEN", "AZURE_PROFILE"}, "GITHUB_TOKEN is built in"
    assert _literals(result, "ci-variable") == {"APP_NAME"}
    assert _literals(result, "deploy-environment") == {"production"}

    release = ".github/workflows/release.yml"
    assert {r for r in _refs(result) if r[0].startswith((".github", "charts"))} == {
        (release, ".github/workflows/reusable-test.yml"),
        (release, ".github/actions/setup/action.yml"),
        (release, "scripts/build.sh"),
        (release, "tools/notes.py"),
        (".github/actions/setup/action.yml", ".github/actions/setup/install.sh"),
    }  # fmt: skip


GITLAB = """\
include:
  - local: /ci/build.yml
  - project: acme/ci-templates
    file: /deploy.yml
stages: [build, test, deploy]
image: python:3.12
build:
  stage: build
  script:
    - ./scripts/build.sh
nightly-export:
  stage: test
  rules:
    - if: $CI_PIPELINE_SOURCE == "schedule"
  script:
    - python tools/export.py --all
deploy:
  stage: deploy
  image: bitnami/kubectl:1.30
  environment: production
  script:
    - kubectl apply -f k8s/
"""

AZURE = """\
trigger:
  branches:
    include: [main]
schedules:
  - cron: "0 2 * * *"
    displayName: Nightly
    branches:
      include: [main]
variables:
  - group: shop-prod
stages:
  - stage: Build
    jobs:
      - template: pipelines/build.yml
        parameters:
          project: src/Shop.Api
      - template: shared/lint.yml@templates
  - stage: Deploy
    jobs:
      - deployment: DeployWeb
        environment: production
        strategy:
          runOnce:
            deploy:
              steps:
                - template: /pipelines/steps/deploy.yml
"""

OTHERS = {
    ".gitlab-ci.yml": GITLAB,
    "ci/build.yml": "lint:\n  script:\n    - ./scripts/lint.sh\n  rules:\n    - if: '$CI_PIPELINE_SOURCE == \"schedule\"'\n",
    "scripts/build.sh": "#!/bin/sh\n",
    "scripts/lint.sh": "#!/bin/sh\n",
    "scripts/deploy.sh": "#!/bin/sh\n",
    "tools/export.py": "print('x')\n",
    "azure-pipelines.yml": AZURE,
    "pipelines/build.yml": "parameters:\n  - name: project\njobs:\n  - job: Build\n    steps:\n      - template: steps/restore.yml\n",
    "pipelines/steps/restore.yml": "steps:\n  - script: dotnet restore\n",
    "pipelines/steps/deploy.yml": "steps:\n  - task: AzureWebApp@1\n    inputs:\n      azureSubscription: 'shop-prod-arm'\n      appName: shop\n",
    "k8s/app.yml": "spec:\n  template:\n    metadata: {}\n  rules:\n    - group: apps\n",
    ".circleci/config.yml": "version: 2.1\norbs:\n  node: circleci/node@5.2.0\njobs:\n  test:\n    docker:\n      - image: cimg/node:20.11\n"
                            "      - image: cimg/postgres:16.2\n    steps:\n      - checkout\n"
                            "workflows:\n  nightly:\n    triggers:\n      - schedule:\n          cron: \"0 4 * * *\"\n"
                            "          filters:\n            branches:\n              only: [main]\n    jobs:\n      - test:\n          context: aws-prod\n",
    "Jenkinsfile": "@Library('shared-pipelines@main') _\npipeline {\n  agent { docker { image 'maven:3.9' } }\n"
                   "  triggers {\n    cron('H 2 * * *')\n    pollSCM('H/15 * * * *')\n  }\n"
                   "  environment { NEXUS = credentials('nexus-token') }\n  stages {\n"
                   "    stage('Build') { steps { sh './scripts/build.sh' } }\n"
                   "    stage('Deploy to prod') {\n      steps {\n        sh 'bash scripts/deploy.sh prod'\n"
                   "        build job: 'smoke-tests'\n      }\n    }\n  }\n}\n",
    "ci/Jenkinsfile.release": "pipeline {\n  stages {\n    stage('Publish') { steps { echo 'x' } }\n  }\n}\n",
    "bitbucket-pipelines.yml": "image: node:20\npipelines:\n  default:\n    - step:\n        script:\n          - npm test\n"
                               "  branches:\n    main:\n      - step:\n          deployment: production\n          script:\n"
                               "            - pipe: atlassian/aws-s3-deploy:1.1.0\n  custom:\n    nightly:\n      - step:\n          script:\n            - npm run e2e\n",
}  # fmt: skip


def test_other_ci_systems_at_table_level(tmp_path: Path) -> None:
    result = survey_source("multi", _repo(tmp_path, OTHERS))
    on = _on(result)
    assert {"gitlab_ci", "azure_pipelines", "circleci", "jenkins", "bitbucket_pipelines"} <= on
    assert not {"github_actions", "ci", "compose", "dockerfile"} & on
    entries = _entries(result)
    assert {
        ("ci-pipeline", ".gitlab-ci.yml", "pipeline"), ("ci-pipeline", "azure-pipelines.yml", "pipeline"),
        ("ci-pipeline", ".circleci/config.yml", "pipeline"), ("ci-pipeline", "Jenkinsfile", "pipeline"),
        ("ci-pipeline", "ci/Jenkinsfile.release", "pipeline"),
        ("ci-pipeline", "bitbucket-pipelines.yml", "pipeline"),
        ("ci-manual", "bitbucket-pipelines.yml", "person"),
    } <= entries  # fmt: skip
    timers = {e["path"]: e for e in result["entry_points"] if e["what"] == "ci-schedule"}
    assert set(timers) == {
        ".gitlab-ci.yml", "ci/build.yml", "azure-pipelines.yml", ".circleci/config.yml", "Jenkinsfile"
    }  # fmt: skip
    assert {e["trigger_kind"] for e in timers.values()} == {"timer"}
    assert timers["azure-pipelines.yml"]["trigger"] == "Cron (UTC): 0 2 * * *."
    assert timers[".circleci/config.yml"]["name"] == "0 4 * * *"
    assert timers["Jenkinsfile"]["name"] == "H 2 * * *" and timers["Jenkinsfile"]["count"] == 2

    refs = _refs(result)
    assert {r for r in refs if r[0] in (".gitlab-ci.yml", "ci/build.yml")} == {
        (".gitlab-ci.yml", "ci/build.yml"), (".gitlab-ci.yml", "scripts/build.sh"),
        (".gitlab-ci.yml", "tools/export.py"), ("ci/build.yml", "scripts/lint.sh"),
    }  # fmt: skip
    assert {r for r in refs if r[0].startswith(("azure", "pipelines/", "k8s/"))} == {
        ("azure-pipelines.yml", "pipelines/build.yml"),
        ("azure-pipelines.yml", "pipelines/steps/deploy.yml"),
        ("pipelines/build.yml", "pipelines/steps/restore.yml"),
    }, "a template in another repository (`@templates`) is not a file here"  # fmt: skip
    assert {r for r in refs if r[0] == "Jenkinsfile"} == {
        ("Jenkinsfile", "scripts/build.sh"), ("Jenkinsfile", "scripts/deploy.sh")
    }  # fmt: skip

    jobs = {
        (r["path"], r["name"]): r["detail"]
        for r in result["runtime"]
        if r["kind"] == "ci-deploy-job"
    }
    assert jobs == {
        ("azure-pipelines.yml", "DeployWeb"): {"evidence": ["deployment job"], "environment": "production"},
        ("Jenkinsfile", "Deploy to prod"): {"evidence": ["stage name only"]},
        ("ci/Jenkinsfile.release", "Publish"): {"evidence": ["stage name only"]},
    }  # fmt: skip

    by_path: dict[tuple[str, str], set[str]] = {}
    for x in result["literals"]:
        by_path.setdefault((x["path"], x["kind"]), set()).add(x["value"])
    assert by_path[(".gitlab-ci.yml", "image")] == {"python:3.12", "bitnami/kubectl:1.30"}
    assert by_path[(".gitlab-ci.yml", "deploy-environment")] == {"production"}
    assert by_path[(".gitlab-ci.yml", "gitlab-project")] == {"acme/ci-templates"}
    assert by_path[("azure-pipelines.yml", "azure-variable-group")] == {"shop-prod"}
    assert by_path[("azure-pipelines.yml", "deploy-environment")] == {"production"}
    assert by_path[("pipelines/steps/deploy.yml", "azure-service-connection")] == {"shop-prod-arm"}
    assert ("k8s/app.yml", "azure-variable-group") not in by_path, (
        "not reached from a pipeline file"
    )
    assert by_path[(".circleci/config.yml", "circleci-orb")] == {"circleci/node@5.2.0"}
    assert by_path[(".circleci/config.yml", "circleci-context")] == {"aws-prod"}
    assert by_path[(".circleci/config.yml", "image")] == {"cimg/node:20.11", "cimg/postgres:16.2"}
    assert by_path[("Jenkinsfile", "jenkins-credential")] == {"nexus-token"}
    assert by_path[("Jenkinsfile", "jenkins-library")] == {"shared-pipelines"}
    assert by_path[("Jenkinsfile", "jenkins-job")] == {"smoke-tests"}
    assert by_path[("Jenkinsfile", "image")] == {"maven:3.9"}
    assert by_path[("bitbucket-pipelines.yml", "deploy-environment")] == {"production"}
    assert by_path[("bitbucket-pipelines.yml", "bitbucket-pipe")] == {
        "atlassian/aws-s3-deploy:1.1.0"
    }
    assert by_path[("bitbucket-pipelines.yml", "image")] == {"node:20"}
    assert any(
        lang["language"] == "jenkinsfile" and lang["files"] == 2 for lang in result["languages"]
    )
