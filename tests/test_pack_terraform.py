"""The terraform and terragrunt ecosystem packs, on small trees built in ``tmp_path``."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems
from codeatlas.explore.ecosystems.shared.hcl import mask, parse
from codeatlas.explore.survey import survey_source

INFRA = {
    # A root module: backend, provider, a call to a local and a registry module.
    "envs/prod/main.tf": (
        "terraform {\n"
        '  required_version = ">= 1.6"\n'
        "  required_providers {\n"
        '    aws = { source = "hashicorp/aws", version = "~> 5.0" }\n'
        '    random = "~> 3.0"\n'
        "  }\n"
        '  backend "s3" {\n'
        '    bucket = "acme-tfstate"\n'
        '    key    = "prod/app.tfstate"\n'
        '    region = "eu-west-1"\n'
        '    access_key = "AKIANOTCOPIED"\n'
        "  }\n"
        "}\n\n"
        'provider "aws" {\n'
        "  region = var.region\n"
        "}\n\n"
        '# module "ghost" { source = "../../modules/ghost" }\n'
        'module "queue" {\n'
        '  source = "../../modules/queue"\n'
        '  name   = "orders"\n'
        "  vpc_id = data.terraform_remote_state.network.outputs.vpc_id\n"
        "}\n\n"
        'module "db" {\n'
        '  source  = "terraform-aws-modules/rds/aws"\n'
        '  version = "6.5.0"\n'
        "}\n\n"
        'module "legacy" {\n'
        '  source = "git::https://example.com/infra/legacy.git//net?ref=v1.2.0"\n'
        "}\n\n"
        'data "terraform_remote_state" "network" {\n'
        '  backend = "s3"\n'
        "  config = {\n"
        '    bucket = "acme-tfstate"\n'
        '    key    = "prod/network.tfstate"\n'
        '    region = "eu-west-1"\n'
        "  }\n"
        "}\n\n"
        'resource "aws_lambda_function" "worker" {\n'
        '  function_name = "orders-worker"\n'
        '  handler       = "worker.handler"\n'
        '  runtime       = "python3.12"\n'
        '  filename      = "${path.module}/build/worker.zip"\n'
        "  environment {\n"
        "    variables = {\n"
        "      QUEUE_URL    = module.queue.queue_url\n"
        '      LOG_LEVEL    = "info"\n'
        '      "bad-name"   = "x"\n'
        "    }\n"
        "  }\n"
        "}\n\n"
        'resource "aws_iam_role" "worker" {\n'
        '  name               = "orders-worker"\n'
        "  assume_role_policy = <<-EOF\n"
        "    {\n"
        '      "Statement": [{ "Action": "sts:AssumeRole" }]\n'
        "    }\n"
        "  EOF\n"
        "}\n\n"
        'resource "aws_iam_role_policy" "worker" {\n'
        '  policy = file("${path.module}/policy.json")\n'
        "}\n"
    ),
    "envs/prod/variables.tf": 'variable "region" {\n  type = string\n}\n\nvariable "image_tag" {}\n',
    "envs/prod/outputs.tf": 'output "worker_arn" {\n  value = aws_lambda_function.worker.arn\n}\n',
    "envs/prod/terraform.tfvars": 'region = "eu-west-1"\nimage_tag = "1.4.2"\nunknown = 1\n',
    "envs/prod/policy.json": '{"Version": "2012-10-17"}\n',
    "envs/prod/.terraform.lock.hcl": (
        'provider "registry.terraform.io/hashicorp/aws" {\n  version = "5.31.0"\n}\n'
    ),
    # Generated: never part of the survey.
    "envs/prod/.terraform/modules/queue/main.tf": 'resource "aws_sqs_queue" "copy" {}\n',
    "envs/prod/terraform.tfstate": '{"version": 4}\n',
    "envs/prod/terraform.tfstate.backup": '{"version": 4}\n',
    # A second root: it writes the state the first one reads. Workspaces, GCP, Azure.
    "envs/prod-network/backend.tf": (
        "terraform {\n"
        '  backend "s3" {\n'
        '    bucket = "acme-tfstate"\n'
        '    key    = "prod/network.tfstate"\n'
        "  }\n"
        "}\n"
    ),
    "envs/prod-network/main.tf": (
        'resource "aws_vpc" "main" {\n'
        '  cidr_block = "10.0.0.0/16"\n'
        '  tags = { Name = "net-${terraform.workspace}" }\n'
        "}\n\n"
        'resource "google_sql_database_instance" "main" {\n'
        '  name             = "orders-db"\n'
        '  database_version = "POSTGRES_15"\n'
        "}\n\n"
        'resource "azurerm_storage_account" "files" {\n'
        "  name = local.account\n"
        "}\n\n"
        'resource "google_cloud_run_v2_service" "api" {\n'
        '  name = "orders-api"\n'
        "  template {\n"
        "    containers {\n"
        '      image = "europe-docker.pkg.dev/acme/apps/orders-api:1.4.2"\n'
        "      env {\n"
        '        name  = "DATABASE_HOST"\n'
        "        value = google_sql_database_instance.main.private_ip_address\n"
        "      }\n"
        "    }\n"
        "  }\n"
        "}\n\n"
        'output "vpc_id" {\n'
        "  value = aws_vpc.main.id\n"
        "}\n"
    ),
    # A child module: called by the root, calls another child.
    "modules/queue/main.tf": (
        'resource "aws_sqs_queue" "this" {\n'
        "  name = var.name\n"
        "}\n\n"
        'resource "aws_sqs_queue" "dead" {\n'
        '  name = "orders-dead-letter"\n'
        "}\n\n"
        'resource "aws_sns_topic" "events" {\n'
        '  name = "order-events"\n'
        "}\n\n"
        'module "alarm" {\n'
        '  source = "../alarm"\n'
        "}\n"
    ),
    "modules/queue/variables.tf": 'variable "name" {}\nvariable "vpc_id" {}\n',
    "modules/queue/outputs.tf": 'output "queue_url" {\n  value = aws_sqs_queue.this.url\n}\n',
    "modules/alarm/main.tf.json": (
        '{"resource": {"aws_cloudwatch_metric_alarm": {"depth": {"alarm_name": "queue-depth"}},'
        ' "aws_s3_bucket": {"logs": {"bucket": "acme-alarm-logs"}}},'
        ' "variable": {"threshold": {"default": 100}}}\n'
    ),
    # A root only a pipeline names.
    "bootstrap/main.tofu": 'resource "aws_dynamodb_table" "locks" {\n  name = "tf-locks"\n}\n',
    ".github/workflows/infra.yml": (
        "jobs:\n  apply:\n    steps:\n      - run: tofu -chdir=bootstrap apply -auto-approve\n"
    ),
}

LIVE = {
    "live/terragrunt.hcl": (
        "remote_state {\n"
        '  backend = "s3"\n'
        "  config = {\n"
        '    bucket = "acme-live-state"\n'
        '    key    = "${path_relative_to_include()}/terraform.tfstate"\n'
        "  }\n"
        "}\n"
    ),
    "live/prod/env.hcl": 'locals {\n  environment = "prod"\n}\n',
    "live/prod/vpc/terragrunt.hcl": (
        'include "root" {\n  path = find_in_parent_folders()\n}\n\n'
        "terraform {\n"
        '  source = "tfr:///terraform-aws-modules/vpc/aws?version=5.1.0"\n'
        "}\n"
    ),
    "live/prod/app/terragrunt.hcl": (
        'include "root" {\n  path = find_in_parent_folders()\n}\n\n'
        "locals {\n"
        '  env = read_terragrunt_config(find_in_parent_folders("env.hcl"))\n'
        "}\n\n"
        "terraform {\n"
        '  source = "${get_repo_root()}/modules//app"\n'
        "}\n\n"
        'dependency "vpc" {\n'
        '  config_path = "../vpc"\n'
        "}\n\n"
        'dependency "db" {\n'
        '  config_path = "../db"\n'
        "}\n\n"
        "inputs = {\n"
        "  vpc_id = dependency.vpc.outputs.vpc_id\n"
        "  db_url = dependency.db.outputs.url\n"
        "  size   = 2\n"
        "}\n"
    ),
    "live/prod/db/terragrunt.hcl": (
        "include {\n  path = find_in_parent_folders()\n}\n\n"
        'terraform {\n  source = "../../../modules/db"\n}\n\n'
        'dependencies {\n  paths = ["../vpc"]\n}\n'
    ),
    "live/prod/db/.terragrunt-cache/x/main.tf": 'resource "aws_db_instance" "copy" {}\n',
    "modules/app/main.tf": 'resource "aws_ecs_service" "app" {\n  name = "app"\n}\n',
    "modules/app/variables.tf": 'variable "vpc_id" {}\nvariable "db_url" {}\n',
    "modules/db/main.tf": (
        'resource "aws_db_instance" "main" {\n'
        '  identifier = "orders"\n'
        '  engine     = "postgres"\n'
        "  count      = 2\n"
        "}\n"
    ),
    "modules/db/outputs.tf": 'output "url" {\n  value = aws_db_instance.main[0].endpoint\n}\n',
}


def build(root: Path, tree: dict[str, str]) -> Path:
    for path, text in tree.items():
        file = root / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text, encoding="utf-8")
    return root


def survey(root: Path, tree: dict[str, str]) -> dict[str, Any]:
    return survey_source("infra", build(root, tree))


def refs(result: dict[str, Any]) -> set[tuple[str, str]]:
    return {(row[0], row[1]) for row in result["references"]}


def by_path(result: dict[str, Any], section: str = "units") -> dict[str, dict[str, Any]]:
    return {row["path"]: row for row in result[section]}


# -- the reader --------------------------------------------------------------------------------


def test_reader_blanks_comments_strings_and_heredocs() -> None:
    text = 'a = "x } ${f("}")} y" # }\nb = <<EOT\n }\nEOT\n/* } */ c = 1 // }\n'
    masked = mask(text)
    assert len(masked) == len(text) and "}" not in masked
    root = parse(text)
    assert list(root.attrs) == ["a", "b", "c"]
    assert root.attrs["a"].plain is None and root.attrs["c"].word == "1"
    assert root.attrs["b"].raw.startswith("<<EOT") and root.attrs["c"].line == 5


def test_reader_gives_blocks_labels_and_maps() -> None:
    root = parse(
        'resource "aws_x" "y" {\n  tags = {\n    Name = "n"\n    "k:v" : 1\n  }\n'
        "  inner { a = [1,\n 2]\n }\n  one { b = true }\n}\nunclosed {\n  z = 1\n"
    )
    block, unclosed = root.blocks
    assert (block.kind, block.labels, block.line) == ("resource", ["aws_x", "y"], 1)
    assert block.attrs["tags"].items["Name"].plain == "n" and "k:v" in block.attrs["tags"].items
    assert [b.kind for b in block.blocks] == ["inner", "one"]
    assert (
        block.blocks[0].attrs["a"].raw == "[1,\n 2]" and block.blocks[1].attrs["b"].word == "true"
    )
    assert unclosed.kind == "unclosed" and unclosed.attrs["z"].line == 12


# -- terraform ---------------------------------------------------------------------------------


def test_packs_are_registered_and_layered() -> None:
    packs = ecosystems()
    assert packs["terraform"].guide and packs["terragrunt"].guide
    assert packs["terragrunt"].requires == ["terraform"]


def test_terraform_is_off_without_module_files(tmp_path: Path) -> None:
    tree = {
        "main.py": "print(1)\n",
        "deploy/values.tfvars": 'a = "b"\n',
        "nomad/job.hcl": "job {}\n",
    }
    result = survey(tmp_path, tree)
    names = {e["name"] for e in result["ecosystems"]}
    assert "terraform" not in names and "terragrunt" not in names
    assert not [u for u in result["units"] if u["kind"].startswith("terra")]


def test_terraform_present_languages_and_ignores(tmp_path: Path) -> None:
    result = survey(tmp_path, INFRA)
    names = {e["name"] for e in result["ecosystems"]}
    assert "terraform" in names and "terragrunt" not in names
    languages = {row["language"]: row for row in result["languages"]}
    assert languages["terraform"]["code"] and languages["terraform"]["files"] == 10
    assert languages["terraform-vars"]["role"] == "config"
    assert languages["terraform-lock"]["files"] == 1
    assert not [p for p in result["files"] if ".terraform/" in p or "tfstate" in p]
    dropped = {row["rule"] for row in result["ignored"]}
    assert "terraform pack" in dropped


def test_root_and_child_modules(tmp_path: Path) -> None:
    units = by_path(survey(tmp_path, INFRA))
    kinds = {path: unit["kind"] for path, unit in units.items() if unit["kind"].startswith("terra")}
    assert kinds == {
        "envs/prod": "terraform-root",
        "envs/prod-network": "terraform-root",
        "bootstrap": "terraform-root",
        "modules/queue": "terraform-module",
        "modules/alarm": "terraform-module",
    }
    prod = units["envs/prod"]
    assert prod["manifest"] == "envs/prod/main.tf" and prod["tech"] == [
        "terraform",
        "aws",
        "random",
    ]
    detail = prod["detail"]
    assert detail["root_because"] == [
        "backend block", "provider configuration", "lock file", "auto-loaded tfvars", "environment folder",
    ]  # fmt: skip
    assert detail["state"] == {
        "type": "s3", "bucket": "acme-tfstate", "key": "prod/app.tfstate", "region": "eu-west-1",
    }  # fmt: skip
    assert detail["environment"] == "prod" and "workspaces" not in detail
    assert detail["resources"] == {
        "aws": {"aws_lambda_function": 1, "aws_iam_role": 1, "aws_iam_role_policy": 1}
    }
    assert (detail["resource_count"], detail["variables"], detail["outputs"]) == (3, 2, 1)
    assert detail["data_sources"] == {"terraform_remote_state": 1}
    assert detail["required_providers"] == {
        "aws": {"source": "hashicorp/aws", "version": "~> 5.0"},
        "random": {"source": "hashicorp/random", "version": "~> 3.0"},
    }
    assert {"name": "queue", "source": "../../modules/queue", "path": "modules/queue"} in detail[
        "calls"
    ]
    assert [c["name"] for c in detail["calls"]] == [
        "queue",
        "db",
        "legacy",
    ]  # not the commented one

    network = units["envs/prod-network"]["detail"]
    assert network["workspaces"] is True
    assert network["resources"]["google"] == {
        "google_sql_database_instance": 1, "google_cloud_run_v2_service": 1,
    }  # fmt: skip
    assert units["bootstrap"]["detail"]["root_because"] == ["named by .github/workflows/infra.yml"]
    assert units["bootstrap"]["detail"]["state"] == {"type": "local", "implicit": True}
    alarm = units["modules/alarm"]["detail"]  # JSON syntax
    assert alarm["resources"]["aws"] == {"aws_cloudwatch_metric_alarm": 1, "aws_s3_bucket": 1}
    assert alarm["variables"] == 1 and "root_because" not in alarm


def test_one_apply_entry_per_root_module(tmp_path: Path) -> None:
    result = survey(tmp_path, INFRA)
    entries = [e for e in result["entry_points"] if e["what"] == "infra-apply"]
    assert {(e["name"], e["path"], e["line"], e["trigger_kind"]) for e in entries} == {
        ("envs/prod", "envs/prod/main.tf", 1, "pipeline"),
        ("envs/prod-network", "envs/prod-network/backend.tf", 1, "pipeline"),
        ("bootstrap", "bootstrap/main.tofu", 1, "pipeline"),
    }
    assert all("apply" in e["trigger"] for e in entries)


def test_dependencies(tmp_path: Path) -> None:
    result = survey(tmp_path, INFRA)
    deps = {(d["unit"], d["on"], d["kind"]) for d in result["dependencies"]}
    assert {
        ("envs/prod", "hashicorp/aws", "provider"),
        ("envs/prod", "hashicorp/random", "provider"),
        ("envs/prod", "modules/queue", "module"),
        ("envs/prod", "terraform-aws-modules/rds/aws", "registry-module"),
        ("envs/prod", "git::https://example.com/infra/legacy.git//net?ref=v1.2.0", "git-module"),
        ("envs/prod", "envs/prod-network", "remote-state"),
        ("modules/queue", "modules/alarm", "module"),
    } <= deps
    assert not [d for d in deps if "ghost" in d[1]]
    call = next(d for d in result["dependencies"] if d["on"] == "modules/queue")
    assert (call["path"], call["line"]) == ("envs/prod/main.tf", 20)


def test_runtime_rows_only_for_stores_queues_workloads(tmp_path: Path) -> None:
    result = survey(tmp_path, INFRA)
    rows = {r["detail"].get("resource") or r["detail"]["module_call"]: r for r in result["runtime"]}
    assert set(rows) == {
        "aws_lambda_function.worker", "module.db", "google_sql_database_instance.main",
        "azurerm_storage_account.files", "google_cloud_run_v2_service.api", "aws_sqs_queue.this",
        "aws_sqs_queue.dead", "aws_sns_topic.events", "aws_s3_bucket.logs", "aws_dynamodb_table.locks",
    }  # fmt: skip
    worker = rows["aws_lambda_function.worker"]
    assert (worker["kind"], worker["name"], worker["path"], worker["line"]) == (
        "workload", "orders-worker", "envs/prod/main.tf", 44,
    )  # fmt: skip
    assert (
        worker["detail"]["handler"] == "worker.handler"
        and worker["detail"]["module"] == "envs/prod"
    )
    sql = rows["google_sql_database_instance.main"]
    assert (sql["kind"], sql["name"]) == ("datastore", "orders-db")
    assert (sql["detail"]["role"], sql["detail"]["engine"]) == ("database", "postgres")
    assert rows["azurerm_storage_account.files"]["name"] == "azurerm_storage_account.files"
    assert rows["aws_sqs_queue.this"]["detail"]["role"] == "queue"
    assert rows["module.db"]["detail"]["proof"] == "registry module"
    assert rows["aws_s3_bucket.logs"]["line"] == 1  # JSON syntax has no line numbers


def test_many_resources_of_one_type_fold(tmp_path: Path) -> None:
    body = "".join(
        f'resource "aws_s3_bucket" "b{n}" {{\n  bucket = "acme-{n}"\n}}\n' for n in range(7)
    )
    result = survey(tmp_path, {"main.tf": 'provider "aws" {}\n' + body})
    (row,) = result["runtime"]
    assert (row["kind"], row["name"], row["line"]) == ("datastore", "7 aws_s3_bucket", 2)
    assert row["detail"]["count"] == 7 and row["detail"]["names"][:2] == ["acme-0", "acme-1"]
    assert by_path(result)["."]["kind"] == "terraform-root"
    assert len([x for x in result["literals"] if x["kind"] == "s3-bucket"]) == 7


def test_literals(tmp_path: Path) -> None:
    result = survey(tmp_path, INFRA)
    found = {(x["kind"], x["value"], x["path"], x["line"]) for x in result["literals"]}
    assert {
        ("queue", "orders-dead-letter", "modules/queue/main.tf", 6),
        ("topic", "order-events", "modules/queue/main.tf", 10),
        ("table", "tf-locks", "bootstrap/main.tofu", 2),
        ("s3-bucket", "acme-alarm-logs", "modules/alarm/main.tf.json", 1),
        ("env", "QUEUE_URL", "envs/prod/main.tf", 51),
        ("env", "LOG_LEVEL", "envs/prod/main.tf", 52),
        ("env", "DATABASE_HOST", "envs/prod-network/main.tf", 21),
        (
            "image",
            "europe-docker.pkg.dev/acme/apps/orders-api:1.4.2",
            "envs/prod-network/main.tf",
            19,
        ),
        ("terraform-variable", "region", "envs/prod/variables.tf", 1),
        ("terraform-variable", "image_tag", "envs/prod/variables.tf", 5),
        ("terraform-output", "worker_arn", "envs/prod/outputs.tf", 1),
        ("terraform-output", "vpc_id", "envs/prod-network/main.tf", 28),
    } <= found
    values = {x["value"] for x in result["literals"]}
    assert "bad-name" not in values and "AKIANOTCOPIED" not in str(result["units"])
    # A child module's inputs are wiring inside the source, not names the outside sets.
    assert ("terraform-variable", "name", "modules/queue/variables.tf", 1) not in found
    assert not [x for x in found if x[0] == "queue" and x[1] != "orders-dead-letter"]


def test_references(tmp_path: Path) -> None:
    found = refs(survey(tmp_path, INFRA))
    main = "envs/prod/main.tf"
    assert {
        (main, "modules/queue/main.tf"),  # module source: every file of the folder
        (main, "modules/queue/variables.tf"),
        (main, "modules/queue/outputs.tf"),  # also `module.queue.queue_url`
        (main, "envs/prod/policy.json"),  # file("${path.module}/...")
        (main, "envs/prod-network/backend.tf"),  # terraform_remote_state, matched by bucket and key
        (main, "envs/prod-network/main.tf"),  # ...outputs.vpc_id
        ("modules/queue/main.tf", "modules/alarm/main.tf.json"),
        ("envs/prod/terraform.tfvars", "envs/prod/variables.tf"),
    } <= found
    assert not [pair for pair in found if "ghost" in pair[1] or ".terraform/" in pair[1]]


def test_remote_state_by_local_path_and_var_file_above(tmp_path: Path) -> None:
    tree = {
        "network/main.tf": 'provider "aws" {}\noutput "subnet" {\n  value = "s"\n}\n',
        "app/main.tf": (
            'provider "aws" {}\n'
            'data "terraform_remote_state" "net" {\n'
            '  backend = "local"\n'
            '  config = {\n    path = "../network/terraform.tfstate"\n  }\n'
            "}\n"
            'data "terraform_remote_state" "other" {\n'
            '  backend = "s3"\n'
            '  config = {\n    bucket = "elsewhere"\n    key = "x.tfstate"\n  }\n'
            "}\n"
            'variable "size" {}\n'
            "locals {\n  s = data.terraform_remote_state.net.outputs.subnet\n}\n"
        ),
        "app/vars/prod.tfvars": "size = 3\n",
    }
    result = survey(tmp_path, tree)
    assert {("app/main.tf", "network/main.tf"), ("app/vars/prod.tfvars", "app/main.tf")} <= refs(
        result
    )
    deps = {(d["unit"], d["on"], d["kind"]) for d in result["dependencies"]}
    assert {
        ("app", "network", "remote-state"),
        ("app", "s3:elsewhere/x.tfstate", "remote-state"),
    } <= deps


# -- terragrunt --------------------------------------------------------------------------------


def test_terragrunt_units_and_parent_config(tmp_path: Path) -> None:
    result = survey(tmp_path, LIVE)
    names = {e["name"] for e in result["ecosystems"]}
    assert {"terraform", "terragrunt"} <= names
    assert not [p for p in result["files"] if ".terragrunt-cache" in p]
    units = {u["path"]: u for u in result["units"] if u["kind"] == "terragrunt-unit"}
    assert set(units) == {"live/prod/vpc", "live/prod/app", "live/prod/db"}  # not the parent config
    app = units["live/prod/app"]
    assert app["manifest"] == "live/prod/app/terragrunt.hcl"
    assert app["detail"] == {
        "source": "${get_repo_root()}/modules//app",
        "module": "modules/app",
        "includes": ["live/terragrunt.hcl"],
        "waits_for": ["live/prod/db", "live/prod/vpc"],
        "inputs": ["db_url", "size", "vpc_id"],
        "state": {"type": "s3", "declared_in": "live/terragrunt.hcl", "bucket": "acme-live-state"},
        "environment": "prod",
    }
    assert units["live/prod/db"]["detail"]["module"] == "modules/db"
    assert "module" not in units["live/prod/vpc"]["detail"]
    # The modules are still terraform's units, and nothing here is a terraform root.
    kinds = {u["path"]: u["kind"] for u in result["units"] if u["kind"].startswith("terraform")}
    assert kinds == {"modules/app": "terraform-module", "modules/db": "terraform-module"}


def test_terragrunt_entries_and_dependencies(tmp_path: Path) -> None:
    result = survey(tmp_path, LIVE)
    entries = {(e["what"], e["name"], e["path"], e["trigger_kind"]) for e in result["entry_points"]}
    assert entries == {
        ("infra-apply", "live/prod/vpc", "live/prod/vpc/terragrunt.hcl", "pipeline"),
        ("infra-apply", "live/prod/app", "live/prod/app/terragrunt.hcl", "pipeline"),
        ("infra-apply", "live/prod/db", "live/prod/db/terragrunt.hcl", "pipeline"),
    }
    deps = {(d["unit"], d["on"], d["kind"], d["detail"]) for d in result["dependencies"]}
    assert deps == {
        ("live/prod/app", "modules/app", "module", None),
        ("live/prod/app", "live/prod/vpc", "terragrunt-dependency", "vpc"),
        ("live/prod/app", "live/prod/db", "terragrunt-dependency", "db"),
        ("live/prod/db", "modules/db", "module", None),
        ("live/prod/db", "live/prod/vpc", "terragrunt-dependency", None),
        ("live/prod/vpc", "tfr:///terraform-aws-modules/vpc/aws?version=5.1.0", "tfr-module", None),
    }
    store = next(r for r in result["runtime"] if r["kind"] == "datastore")
    assert store["name"] == "orders" and store["detail"]["repeated_by"] == "count"
    assert store["detail"]["engine"] == "postgres" and store["detail"]["module"] == "modules/db"


def test_terragrunt_references(tmp_path: Path) -> None:
    found = refs(survey(tmp_path, LIVE))
    app = "live/prod/app/terragrunt.hcl"
    assert {
        (app, "live/terragrunt.hcl"),  # include
        (app, "live/prod/env.hcl"),  # find_in_parent_folders("env.hcl")
        (app, "live/prod/vpc/terragrunt.hcl"),  # dependency
        (app, "live/prod/db/terragrunt.hcl"),
        (app, "modules/app/main.tf"),  # source
        (app, "modules/app/variables.tf"),
        (app, "modules/db/outputs.tf"),  # dependency.db.outputs.url
        ("live/prod/db/terragrunt.hcl", "live/prod/vpc/terragrunt.hcl"),  # dependencies { paths }
        ("live/prod/db/terragrunt.hcl", "modules/db/main.tf"),
    } <= found
