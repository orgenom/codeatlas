# Field guide: Terraform and OpenTofu

Assumes Terraform 1.x / OpenTofu 1.6+ and HCL2 (`.tf`, `.tofu`, `.tf.json`). Written from knowledge of the language, not checked against a live doc. Files are read by a tolerant block reader that evaluates nothing: only plain quoted strings count as names.

## What the files mean

- **A folder of `.tf` files is one module.** File names inside it mean nothing: `main.tf`, `variables.tf` and `outputs.tf` are habit. All files of a folder are one namespace.
- **`terraform-root` units are where `apply` runs.** Each has its own state. The unit's `root_because` lists the evidence (a `backend`/`cloud` block, a `provider` configuration, a lock file, an auto-loaded tfvars file, a CI line with `-chdir=`, an environment folder). `state` says where state lives; no backend block means a local file. One root per environment folder (`envs/prod`, `envs/staging`) is one deployment each, usually of the same child modules.
- **`terraform-module` units are reusable.** They do nothing until a root calls them, and one called three times creates three sets of resources. A module nobody here calls is either published for others or a root with no evidence: check. `also_looks_like_root` marks a called module that also configures a provider.
- **Unit detail holds the inventory**: resources counted by provider and type, data sources, variable and output counts, `required_providers`, `calls`. Do not make an entity per resource.
- **Runtime rows are the parts of the system the code proves**: `datastore` (role database, cache, queue, stream, search, object-store), `workload` (function, service, vm, cluster) and `endpoint` (api-gateway, load-balancer, cdn), from a short table of AWS, Google and Azure types and a few registry modules. More than five of one type in a module fold into one row. VPCs, IAM, DNS and alarms are only in the counts.
- **`.tfvars`** are input values; `terraform.tfvars` and `*.auto.tfvars` load by themselves, others need `-var-file`. **`.terraform.lock.hcl`** pins provider versions.

## Where execution starts

Nothing in the language starts anything. A person or a pipeline runs `plan`/`apply` in a root module: one `infra-apply` entry candidate per root, trigger kind `pipeline`. Look for the CI job that runs it (a `deploy-job` runtime row from a CI pack) and tie the two together. `terraform.workspace` in a module (`workspaces: true`) means one root is applied several times, once per workspace.

## Links, visible and not

- Visible: `module "x" { source = "../y" }` (dependency kind `module`, references to that folder's files); `module.x.out` (reference to the file declaring the output); registry and git sources (`registry-module`, `git-module`: outside packages); `required_providers` (`provider`); `terraform_remote_state` matched to another root's backend by bucket and key (`remote-state`); `"${path.module}/..."` to files, often a Lambda's source folder; tfvars to the variable they set.
- Literals: `queue`, `topic`, `table`, `secret`, `config-key`, `route`, `s3-bucket`, `gcs-bucket` names written as plain strings; `env` names a workload is started with; `image`; a root's `terraform-variable` and `terraform-output` names. Search application code and CI for the same strings (`TF_VAR_<name>`, `terraform output <name>`).
- Invisible: resource-to-resource references (`aws_sqs_queue.orders.arn` inside the same module) are not listed, read the file; names built from `${var.env}` or `local.x`; anything in `jsonencode(...)` or a heredoc (ECS container definitions, IAM policies); `for_each`/`count`/`dynamic` expansion; `-var`, `-var-file` and `-backend-config` given on the command line; state read through a data source of another provider (SSM parameters, `aws_*` lookups by name or tag); modules downloaded into `.terraform`.

## Story skeleton

Change merged -> pipeline runs `plan` then `apply` in a root module -> variables come from tfvars and `TF_VAR_*` -> module calls expand into resources -> providers call the cloud APIs and create stores, queues, workloads and endpoints -> state is written to the backend -> outputs feed other roots (`terraform_remote_state`) and applications (env values, parameters, secrets).

## Traps

- Terraform describes what exists, not what calls what. A queue and a function in one module are not connected unless an event source mapping, a subscription or an env value says so.
- A root and the modules it calls are one deployment: model the root as the deployable and the modules as its parts, not as separate systems.
- The same module under `envs/dev` and `envs/prod` is one design deployed twice. Do not draw every store twice unless environments are the story.
- A runtime row found in a child module is listed once at the module, however many roots call it.
- A `terragrunt.hcl` in the same folder as a root module is the same thing: one entity.
