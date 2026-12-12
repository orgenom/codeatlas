"""Terraform and OpenTofu: modules, what they call, where state lives and what they create.

Every folder holding ``.tf`` files is a module. A *root* module is one somebody runs
``terraform apply`` in; a *child* module is one another module calls. Nothing in the
language says which is which, so the reasons a folder counts as a root are listed in
its unit detail (a backend, a provider configuration, a lock file, a CI line) for the
agent to check.

The files are read with the tolerant block reader in ``shared/hcl.py``, which says what
it misses: nothing is evaluated, so only plain quoted strings count as values.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, Runtime, SourceFiles, Unit
from .. import resolver
from ..shared.hcl import Attr, Block, folder_of, join
from ..shared.terraform_modules import (
    FOLDER_LIMIT,
    Module,
    environment_of,
    is_local,
    load,
    modules_of,
    source_kind,
)

_ENV_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
#: How many resources of one type in one module are listed one by one before they fold.
FOLD_LIMIT = 5

# -- modules -----------------------------------------------------------------------------------


# -- state -------------------------------------------------------------------------------------

#: Backend settings that say where state is. Credentials are never copied.
_STATE_KEYS = ("bucket", "key", "prefix", "path", "region", "container_name",
               "storage_account_name", "resource_group_name", "dynamodb_table", "organization",
               "hostname", "address", "workspace_key_prefix", "schema_name")  # fmt: skip
#: The settings that pick out one state among those in the same bucket or organization.
_STATE_IDENTITY = ("key", "prefix", "path", "workspace")


@dataclass
class Backend:
    kind: str
    config: dict[str, str]
    path: str
    line: int

    def detail(self) -> dict[str, object]:
        return {"type": self.kind, **self.config} if self.config else {"type": self.kind}


def _settings(attrs: dict[str, Attr]) -> dict[str, str]:
    config = {k: a.plain for k, a in attrs.items() if k in _STATE_KEYS and a.plain}
    workspaces = attrs.get("workspaces")
    name = workspaces.items.get("name") if workspaces else None
    if name and name.plain:
        config["workspace"] = name.plain
    return config


def backend_of(module: Module) -> Backend | None:
    """The ``backend`` or ``cloud`` block of a module: where its state is kept."""
    for path, terraform in module.of("terraform"):
        for block in terraform.blocks:
            if block.kind not in ("backend", "cloud"):
                continue
            kind = block.labels[0] if block.kind == "backend" and block.labels else block.kind
            config = _settings(block.attrs)
            workspaces = block.first("workspaces")
            if workspaces and workspaces.text("name"):
                config["workspace"] = workspaces.text("name") or ""
            return Backend(kind, config, path, block.line)
    return None


def _same_state(wanted: Backend, have: Backend | None, consumer: str, producer: Module) -> bool:
    """Whether the state a ``terraform_remote_state`` block reads is the one a module writes."""
    if wanted.kind == "local":
        if have is not None and have.kind != "local":
            return False
        written = join(
            producer.folder, (have.config.get("path") if have else None) or "terraform.tfstate"
        )
        return "path" in wanted.config and join(consumer, wanted.config["path"]) == written
    if have is None or have.kind.replace("cloud", "remote") != wanted.kind.replace(
        "cloud", "remote"
    ):
        return False
    shared = [k for k in wanted.config if k in have.config and k != "region"]
    return any(k in _STATE_IDENTITY for k in shared) and all(
        wanted.config[k] == have.config[k] for k in shared
    )


def _remote_state(path: str, block: Block) -> Backend | None:
    kind = block.text("backend")
    config = block.attrs.get("config")
    if not kind:
        return None
    return Backend(kind, _settings(config.items) if config else {}, path, block.line)


def state_producer(modules: dict[str, Module], consumer: Module, wanted: Backend) -> Module | None:
    """The one module of this source whose backend is the state ``wanted`` reads."""
    hits = [
        m for m in modules.values()
        if m is not consumer and _same_state(wanted, backend_of(m), consumer.folder, m)
    ]  # fmt: skip
    return hits[0] if len(hits) == 1 else None


def _remote_states(module: Module) -> Iterator[tuple[str, Block]]:
    for path, block in module.of("data"):
        if block.labels[:1] == ["terraform_remote_state"] and len(block.labels) > 1:
            yield path, block


# -- which modules are roots -------------------------------------------------------------------

_AUTO_VARS = re.compile(r"^(?:terraform\.tfvars(?:\.json)?|.*\.auto\.tfvars(?:\.json)?)$")
#: Lines of a pipeline or script that name the folder Terraform runs in.
_RUN_IN = (
    re.compile(r"""-chdir=["']?([\w./-]+)"""),
    re.compile(r"""\bcd\s+["']?([\w./-]+)["']?\s*(?:&&|;)\s*(?:terraform|tofu)\b"""),
    re.compile(
        r"""\b(?:working-directory|working_directory|workingDirectory|TF_ROOT|TF_WORKING_DIR"""
        r"""|tf_actions_working_dir)\s*[:=]\s*["']?(?:\$\{?\w+\}?/)?([\w./-]+)"""
    ),
)
_RUNNERS = re.compile(r"^(?:makefile|jenkinsfile|justfile|taskfile\.ya?ml|.*\.(?:ya?ml|sh|mk))$")


def _run_folders(files: SourceFiles, modules: dict[str, Module]) -> dict[str, str]:
    """Module folders a pipeline or script names as the place Terraform runs, and that file."""
    named: dict[str, str] = {}
    for path in files.files:
        if not _RUNNERS.match(path.rsplit("/", 1)[-1].lower()):
            continue
        text = files.text(path) or ""
        if "terraform" not in text and "tofu" not in text:
            continue
        for line in text.splitlines():
            for pattern in _RUN_IN:
                for match in pattern.finditer(line):
                    folder = join("", match.group(1))
                    if folder and folder in modules:
                        named.setdefault(folder, path)
    return named


def called_folders(modules: dict[str, Module]) -> set[str]:
    """Folders some module of this source calls with a relative ``source``."""
    out: set[str] = set()
    for module in modules.values():
        for _, call in module.of("module"):
            source = call.text("source")
            if source and is_local(source):
                out.add(join(module.folder, source))
    return out


def _root_reasons(module: Module, files: SourceFiles, named: dict[str, str]) -> list[str]:
    """Why a folder looks like a place ``apply`` is run. Empty for a module that is only called."""
    reasons: list[str] = []
    backend = backend_of(module)
    if backend:
        reasons.append(f"{'cloud' if backend.kind == 'cloud' else 'backend'} block")
    if module.of("provider"):
        reasons.append("provider configuration")
    beside = [p.rsplit("/", 1)[-1].lower() for p in files.files if folder_of(p) == module.folder]
    if ".terraform.lock.hcl" in beside:
        reasons.append("lock file")
    if any(_AUTO_VARS.match(name) for name in beside):
        reasons.append("auto-loaded tfvars")
    if module.folder in named:
        reasons.append(f"named by {named[module.folder]}")
    if environment_of(module.folder):
        reasons.append("environment folder")
    return reasons


# -- what a module holds -----------------------------------------------------------------------


def provider_of(kind: str, block: Block | None = None) -> str:
    """The provider of a resource type: its ``provider`` argument, else the type's prefix."""
    chosen = block.attrs.get("provider") if block else None
    if chosen and chosen.word:
        return chosen.word.split(".", 1)[0]
    return kind.split("_", 1)[0]


def _required(module: Module) -> dict[str, tuple[str, str | None, str, int]]:
    """``required_providers`` as local name to ``(source, version, file, line)``."""
    out: dict[str, tuple[str, str | None, str, int]] = {}
    for path, terraform in module.of("terraform"):
        for block in terraform.all("required_providers"):
            for name, attr in block.attrs.items():
                source, version = attr.items.get("source"), attr.items.get("version")
                out[name] = (
                    (source.plain if source else None) or f"hashicorp/{name}",
                    version.plain if version else attr.plain,
                    path,
                    attr.line,
                )
    return out


def _counts(module: Module) -> tuple[dict[str, dict[str, int]], dict[str, int]]:
    """Resources by provider and type, and data sources by type."""
    resources: dict[str, dict[str, int]] = {}
    data: dict[str, int] = {}
    for _, block in module.of("resource"):
        if block.labels:
            by_type = resources.setdefault(provider_of(block.labels[0], block), {})
            by_type[block.labels[0]] = by_type.get(block.labels[0], 0) + 1
    for _, block in module.of("data"):
        if block.labels:
            data[block.labels[0]] = data.get(block.labels[0], 0) + 1
    return resources, data


def _calls(module: Module) -> list[dict[str, object]]:
    out: list[dict[str, object]] = []
    for _, call in module.of("module"):
        source = call.text("source")
        row: dict[str, object] = {"name": call.labels[0] if call.labels else "", "source": source}
        if source and is_local(source):
            row["path"] = join(module.folder, source) or "."
        if call.text("version"):
            row["version"] = call.text("version")
        out.append(row)
    return out


def _uses_workspace(files: SourceFiles, module: Module) -> bool:
    return any("terraform.workspace" in (files.text(path) or "") for path in module.files)


def _unit(module: Module, files: SourceFiles, reasons: list[str], called: bool) -> Unit:
    resources, data = _counts(module)
    required = _required(module)
    providers = sorted(
        set(resources) | set(required) | {b.labels[0] for _, b in module.of("provider") if b.labels}
    )
    detail: dict[str, object] = {
        "resources": resources,
        "resource_count": sum(n for by_type in resources.values() for n in by_type.values()),
        "variables": len(module.of("variable")),
        "outputs": len(module.of("output")),
    }
    if data:
        detail["data_sources"] = data
    if required:
        detail["required_providers"] = {
            name: {"source": source, "version": version}
            for name, (source, version, _, _) in required.items()
        }
    calls = _calls(module)
    if calls:
        detail["calls"] = calls
    root = bool(reasons) and not called
    if root:
        backend = backend_of(module)
        detail["root_because"] = reasons
        detail["state"] = backend.detail() if backend else {"type": "local", "implicit": True}
    elif reasons:
        detail["also_looks_like_root"] = reasons
    environment = environment_of(module.folder)
    if environment:
        detail["environment"] = environment
    if _uses_workspace(files, module):
        detail["workspaces"] = True
    name = module.folder.rsplit("/", 1)[-1] if module.folder else files.root.name
    kind = "terraform-root" if root else "terraform-module"
    return Unit(kind, name, module.path, module.manifest[0], ["terraform", *providers], detail)


def _dependencies(module: Module, modules: dict[str, Module]) -> Iterator[Dependency]:
    for name, (source, _, path, line) in _required(module).items():
        del name
        yield Dependency(module.path, source, "provider", path, line)
    for path, call in module.of("module"):
        source = call.text("source")
        if not source:
            continue
        if is_local(source):
            yield Dependency(
                module.path, join(module.folder, source) or ".", "module", path, call.line
            )
        else:
            yield Dependency(module.path, source, source_kind(source), path, call.line)
    for path, block in _remote_states(module):
        wanted = _remote_state(path, block)
        if wanted is None:
            continue
        producer = state_producer(modules, module, wanted)
        where = "/".join(v for k, v in wanted.config.items() if k in ("bucket", *_STATE_IDENTITY))
        on = producer.path if producer else f"{wanted.kind}:{where}"
        yield Dependency(module.path, on, "remote-state", path, block.line)


# -- resources that prove something runs or stores ---------------------------------------------

#: Resource type to ``(runtime kind, role, engine)``. Only types whose whole purpose is to be a
#: data store, a queue or stream, a place code runs, or a public way in. Networking, IAM,
#: monitoring and the many "attachment" types are left to the per-module counts: they shape a
#: deployment and are not parts of the system. An engine starting with ``@`` is read from that
#: argument (``engine = "postgres"``) when it is a plain string.
RESOURCES: dict[str, tuple[str, str, str]] = {
    # AWS: stores
    "aws_db_instance": ("datastore", "database", "@engine"),
    "aws_rds_cluster": ("datastore", "database", "@engine"),
    "aws_dynamodb_table": ("datastore", "database", "dynamodb"),
    "aws_docdb_cluster": ("datastore", "database", "documentdb"),
    "aws_redshift_cluster": ("datastore", "database", "redshift"),
    "aws_s3_bucket": ("datastore", "object-store", "s3"),
    "aws_elasticache_cluster": ("datastore", "cache", "@engine"),
    "aws_elasticache_replication_group": ("datastore", "cache", "redis"),
    "aws_opensearch_domain": ("datastore", "search", "opensearch"),
    "aws_elasticsearch_domain": ("datastore", "search", "elasticsearch"),
    # AWS: queues and streams
    "aws_sqs_queue": ("datastore", "queue", "sqs"),
    "aws_sns_topic": ("datastore", "queue", "sns"),
    "aws_kinesis_stream": ("datastore", "stream", "kinesis"),
    "aws_msk_cluster": ("datastore", "stream", "kafka"),
    "aws_mq_broker": ("datastore", "queue", "@engine_type"),
    # AWS: where code runs
    "aws_lambda_function": ("workload", "function", "lambda"),
    "aws_ecs_service": ("workload", "service", "ecs"),
    "aws_apprunner_service": ("workload", "service", "apprunner"),
    "aws_instance": ("workload", "vm", "ec2"),
    "aws_autoscaling_group": ("workload", "vm", "ec2"),
    "aws_eks_cluster": ("workload", "cluster", "kubernetes"),
    # AWS: public ways in
    "aws_api_gateway_rest_api": ("endpoint", "api-gateway", "apigateway"),
    "aws_apigatewayv2_api": ("endpoint", "api-gateway", "apigateway"),
    "aws_lb": ("endpoint", "load-balancer", "elb"),
    "aws_alb": ("endpoint", "load-balancer", "elb"),
    "aws_cloudfront_distribution": ("endpoint", "cdn", "cloudfront"),
    "aws_lambda_function_url": ("endpoint", "function-url", "lambda"),
    # Google Cloud
    "google_sql_database_instance": ("datastore", "database", "@database_version"),
    "google_spanner_instance": ("datastore", "database", "spanner"),
    "google_bigtable_instance": ("datastore", "database", "bigtable"),
    "google_bigquery_dataset": ("datastore", "database", "bigquery"),
    "google_firestore_database": ("datastore", "database", "firestore"),
    "google_storage_bucket": ("datastore", "object-store", "gcs"),
    "google_redis_instance": ("datastore", "cache", "redis"),
    "google_pubsub_topic": ("datastore", "queue", "pubsub"),
    "google_cloud_run_service": ("workload", "service", "cloud-run"),
    "google_cloud_run_v2_service": ("workload", "service", "cloud-run"),
    "google_cloud_run_v2_job": ("workload", "job", "cloud-run"),
    "google_cloudfunctions_function": ("workload", "function", "cloud-functions"),
    "google_cloudfunctions2_function": ("workload", "function", "cloud-functions"),
    "google_compute_instance": ("workload", "vm", "compute-engine"),
    "google_container_cluster": ("workload", "cluster", "kubernetes"),
    "google_compute_global_forwarding_rule": ("endpoint", "load-balancer", "gclb"),
    "google_api_gateway_gateway": ("endpoint", "api-gateway", "api-gateway"),
    # Azure
    "azurerm_storage_account": ("datastore", "object-store", "azure-storage"),
    "azurerm_mssql_database": ("datastore", "database", "sqlserver"),
    "azurerm_postgresql_flexible_server": ("datastore", "database", "postgresql"),
    "azurerm_postgresql_server": ("datastore", "database", "postgresql"),
    "azurerm_mysql_flexible_server": ("datastore", "database", "mysql"),
    "azurerm_cosmosdb_account": ("datastore", "database", "cosmosdb"),
    "azurerm_redis_cache": ("datastore", "cache", "redis"),
    "azurerm_servicebus_namespace": ("datastore", "queue", "servicebus"),
    "azurerm_eventhub_namespace": ("datastore", "stream", "eventhub"),
    "azurerm_linux_web_app": ("workload", "service", "app-service"),
    "azurerm_windows_web_app": ("workload", "service", "app-service"),
    "azurerm_linux_function_app": ("workload", "function", "azure-functions"),
    "azurerm_windows_function_app": ("workload", "function", "azure-functions"),
    "azurerm_container_app": ("workload", "service", "container-apps"),
    "azurerm_linux_virtual_machine": ("workload", "vm", "azure-vm"),
    "azurerm_windows_virtual_machine": ("workload", "vm", "azure-vm"),
    "azurerm_kubernetes_cluster": ("workload", "cluster", "kubernetes"),
    "azurerm_api_management": ("endpoint", "api-gateway", "api-management"),
    "azurerm_application_gateway": ("endpoint", "load-balancer", "application-gateway"),
    "azurerm_cdn_frontdoor_profile": ("endpoint", "cdn", "front-door"),
    # Workloads created through the kubernetes and helm providers
    "kubernetes_deployment": ("workload", "service", "kubernetes"),
    "kubernetes_deployment_v1": ("workload", "service", "kubernetes"),
    "helm_release": ("workload", "release", "helm"),
}

#: Registry modules that exist to create one such thing. The source without ``//sub`` or host.
REGISTRY_MODULES: dict[str, tuple[str, str, str]] = {
    "terraform-aws-modules/rds/aws": ("datastore", "database", "rds"),
    "terraform-aws-modules/rds-aurora/aws": ("datastore", "database", "aurora"),
    "terraform-aws-modules/dynamodb-table/aws": ("datastore", "database", "dynamodb"),
    "terraform-aws-modules/s3-bucket/aws": ("datastore", "object-store", "s3"),
    "terraform-aws-modules/elasticache/aws": ("datastore", "cache", "elasticache"),
    "terraform-aws-modules/sqs/aws": ("datastore", "queue", "sqs"),
    "terraform-aws-modules/sns/aws": ("datastore", "queue", "sns"),
    "terraform-aws-modules/lambda/aws": ("workload", "function", "lambda"),
    "terraform-aws-modules/eks/aws": ("workload", "cluster", "kubernetes"),
    "terraform-aws-modules/alb/aws": ("endpoint", "load-balancer", "elb"),
    "terraform-google-modules/sql-db/google": ("datastore", "database", "cloud-sql"),
    "terraform-google-modules/cloud-storage/google": ("datastore", "object-store", "gcs"),
    "terraform-google-modules/kubernetes-engine/google": ("workload", "cluster", "kubernetes"),
    "Azure/aks/azurerm": ("workload", "cluster", "kubernetes"),
}

#: The argument holding the name the cloud knows a resource by, most specific first.
_NAME_ATTRS = ("function_name", "bucket", "identifier", "cluster_identifier", "cluster_name",
               "replication_group_id", "cluster_id", "domain_name", "broker_name", "name")  # fmt: skip
#: Arguments worth carrying into a runtime row when they are plain strings.
_FACTS = ("engine_version", "runtime", "handler", "image_uri", "filename", "package_type",
          "launch_type", "instance_class", "node_type", "sku_name", "location", "region")  # fmt: skip

#: Resource type to ``(argument, literal kind)``: names another program must spell the same way.
#: Bucket kinds are stack-specific because the shared list has no kind for them.
NAMES: dict[str, tuple[str, str]] = {
    "aws_sqs_queue": ("name", "queue"),
    "aws_sns_topic": ("name", "topic"),
    "aws_dynamodb_table": ("name", "table"),
    "aws_s3_bucket": ("bucket", "s3-bucket"),
    "aws_secretsmanager_secret": ("name", "secret"),
    "aws_ssm_parameter": ("name", "config-key"),
    "aws_apigatewayv2_route": ("route_key", "route"),
    "google_pubsub_topic": ("name", "topic"),
    "google_pubsub_subscription": ("name", "pubsub-subscription"),
    "google_storage_bucket": ("name", "bucket"),
    "google_secret_manager_secret": ("secret_id", "secret"),
    "azurerm_servicebus_queue": ("name", "queue"),
    "azurerm_servicebus_topic": ("name", "topic"),
    "azurerm_storage_queue": ("name", "queue"),
    "azurerm_storage_container": ("name", "azure-container"),
    "azurerm_key_vault_secret": ("name", "secret"),
}

#: Container workloads, and the argument that names the image they run.
_IMAGE_ATTRS = ("image", "image_uri", "image_identifier")
_IMAGE_TYPES = frozenset({"aws_lambda_function", "aws_apprunner_service", "google_cloud_run_service",
                          "google_cloud_run_v2_service", "google_cloud_run_v2_job",
                          "azurerm_container_app"})  # fmt: skip
#: Map arguments whose keys are the environment variables a workload is started with.
_ENV_MAPS = ("environment_variables", "app_settings")


def _engine(block: Block, engine: str) -> str | None:
    if not engine.startswith("@"):
        return engine
    value = block.text(engine[1:])
    # Cloud SQL writes engine and version as one word: POSTGRES_15, MYSQL_8_0.
    return value.lower().split("_", 1)[0] if value else None


def _address(block: Block) -> str:
    return ".".join(block.labels[:2])


def _row(module: Module, path: str, block: Block) -> Runtime:
    kind, role, engine = RESOURCES[block.labels[0]]
    name = next((block.text(a) for a in _NAME_ATTRS if block.text(a)), None)
    detail: dict[str, object] = {
        "resource": _address(block),
        "role": role,
        "engine": _engine(block, engine),
        "provider": provider_of(block.labels[0], block),
        "module": module.path,
        "proof": "terraform resource",
    }
    detail.update({a: block.text(a) for a in _FACTS if block.text(a)})
    for repeat in ("count", "for_each"):
        if repeat in block.attrs:
            detail["repeated_by"] = repeat
    return Runtime(kind, name or _address(block), path, block.line, detail)


def _fold(rows: list[Runtime]) -> Runtime:
    """Many resources of one type in one module as one row: forty functions are one line."""
    first = rows[0]
    kind = str(first.detail["resource"]).split(".", 1)[0]
    detail = {k: first.detail[k] for k in ("role", "engine", "provider", "module", "proof")}
    detail.update(resource=kind, count=len(rows), names=[r.name for r in rows[:10]])
    return Runtime(first.kind, f"{len(rows)} {kind}", first.path, first.line, detail)


def _module_rows(module: Module) -> Iterator[Runtime]:
    for path, call in module.of("module"):
        source = (call.text("source") or "").split("//", 1)[0]
        known = REGISTRY_MODULES.get(source.removeprefix("registry.terraform.io/"))
        if known and call.labels:
            detail = {"module_call": f"module.{call.labels[0]}", "role": known[1], "engine": known[2],
                      "source": source, "module": module.path, "proof": "registry module"}  # fmt: skip
            yield Runtime(known[0], call.labels[0], path, call.line, detail)


def _runtime(module: Module) -> list[Runtime]:
    by_type: dict[str, list[Runtime]] = {}
    for path, block in module.of("resource"):
        if len(block.labels) > 1 and block.labels[0] in RESOURCES:
            by_type.setdefault(block.labels[0], []).append(_row(module, path, block))
    out: list[Runtime] = []
    for rows in by_type.values():
        out += rows if len(rows) <= FOLD_LIMIT else [_fold(rows)]
    return out + list(_module_rows(module))


def _env_names(block: Block) -> Iterator[tuple[str, int]]:
    """Environment variables a workload is given, wherever its type nests them."""
    for inner in block.walk():
        maps = [inner.attrs.get(name) for name in _ENV_MAPS]
        if inner.kind == "environment":
            maps.append(inner.attrs.get("variables"))
        for attr in maps:
            for key, value in (attr.items if attr else {}).items():
                if _ENV_NAME.fullmatch(key):
                    yield key, value.line
        name = inner.attrs.get("name") if inner.kind == "env" else None
        if name and name.plain and _ENV_NAME.fullmatch(name.plain):
            yield name.plain, name.line


def _resource_literals(module: Module) -> Iterator[Literal]:
    for path, block in module.of("resource"):
        kind = block.labels[0] if block.labels else ""
        if kind in NAMES:
            attr = block.attrs.get(NAMES[kind][0])
            if attr and attr.plain:
                yield Literal(NAMES[kind][1], attr.plain, path, attr.line)
        if RESOURCES.get(kind, ("",))[0] != "workload":
            continue
        for name, line in _env_names(block):
            yield Literal("env", name, path, line)
        if kind in _IMAGE_TYPES:
            for inner in block.walk():
                for attr in (inner.attrs.get(a) for a in _IMAGE_ATTRS):
                    if attr and attr.plain:
                        yield Literal("image", attr.plain, path, attr.line)


def _root_literals(module: Module) -> Iterator[Literal]:
    """A root module's inputs and outputs: the names a pipeline sets and other programs read."""
    for kind in ("variable", "output"):
        for path, block in module.of(kind):
            if block.labels:
                yield Literal(f"terraform-{kind}", block.labels[0], path, block.line)


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    modules = load(files)
    if not modules:
        return found
    called = called_folders(modules)
    named = _run_folders(files, modules)
    for folder in sorted(modules):
        module = modules[folder]
        unit = _unit(module, files, _root_reasons(module, files, named), folder in called)
        found.units.append(unit)
        found.dependencies += _dependencies(module, modules)
        found.runtime += _runtime(module)
        found.literals += _resource_literals(module)
        if unit.kind != "terraform-root":
            continue
        path, line = module.manifest
        found.entry_points.append(
            EntryPoint(
                "infra-apply", module.path, path, line,
                "A person or a pipeline runs `terraform apply` (or `tofu apply`) in this folder.",
                trigger_kind="pipeline",
            )
        )  # fmt: skip
        found.literals += _root_literals(module)
    return found


# -- references --------------------------------------------------------------------------------


def _under(index: RefIndex, folder: str) -> list[str]:
    prefix = f"{folder}/" if folder else ""
    return sorted(p for p in index.all if p.startswith(prefix))[:FOLDER_LIMIT]


@resolver("terraform-module-source")
def module_source(index: RefIndex, origin: str, target: str) -> str | list[str] | None:
    """``source = "../modules/vpc"``: the files of that module, or the one file it names."""
    path = join(folder_of(origin), target)
    module = modules_of(index).get(path)
    if module and path != folder_of(origin):
        return sorted(module.files)[:FOLDER_LIMIT]
    return path if index.exists(path) else None


def _called(modules: dict[str, Module], folder: str, name: str) -> Module | None:
    """The local module that ``module "name"`` in ``folder`` is sourced from."""
    module = modules.get(folder)
    for _, call in module.of("module") if module else []:
        source = call.text("source")
        if call.labels[:1] == [name] and source and is_local(source):
            return modules.get(join(folder, source))
    return None


@resolver("terraform-module-output")
def module_output(index: RefIndex, origin: str, target: str) -> str | None:
    """``module.network.vpc_id``: the file declaring that output in the called module."""
    name, _, output = target.partition(":")
    module = _called(modules_of(index), folder_of(origin), name)
    return module.declares("output", output) if module else None


@resolver("terraform-path-module")
def path_module(index: RefIndex, origin: str, target: str) -> str | list[str] | None:
    """``"${path.module}/src"``: that file, or the files under that folder."""
    path = join(folder_of(origin), target)
    if index.exists(path):
        return path
    return _under(index, path) if path and path != folder_of(origin) else None


@resolver("terraform-remote-state")
def remote_state(index: RefIndex, origin: str, target: str) -> str | None:
    """A ``terraform_remote_state`` block or a use of it: the root module that writes that state."""
    name, _, output = target.partition(":")
    modules = modules_of(index)
    module = modules.get(folder_of(origin))
    for path, block in _remote_states(module) if module else []:
        wanted = _remote_state(path, block) if block.labels[1] == name else None
        producer = state_producer(modules, module, wanted) if module and wanted else None
        if producer:
            return producer.declares("output", output) if output else producer.manifest[0]
    return None


@resolver("terraform-tfvars")
def tfvars(index: RefIndex, origin: str, target: str) -> str | None:
    """A value in a var file: the file declaring that variable, here or in a module just above."""
    modules = modules_of(index)
    folder = folder_of(origin)
    for _ in range(3):
        if folder in modules:
            return modules[folder].declares("variable", target)
        if not folder:
            break
        folder = folder_of(folder)
    return None
