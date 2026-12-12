"""The serverless and edge packs: serverless_framework, aws_sam, aws_cdk, cloudflare_workers,
vercel, netlify, firebase, azure_functions and gcp_functions."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems
from codeatlas.explore.ecosystems.shared.serverless_functions import (
    handler_files,
    strip_jsonc,
    yaml_tree,
)
from codeatlas.explore.survey import survey_source

NEW = {
    "serverless_framework", "aws_sam", "aws_cdk", "cloudflare_workers", "vercel", "netlify",
    "firebase", "azure_functions", "gcp_functions",
}  # fmt: skip


def _repo(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _survey(tmp_path: Path, files: dict[str, str]) -> dict[str, Any]:
    return survey_source("s", _repo(tmp_path, files))


def _on(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def _entries(result: dict[str, Any]) -> set[tuple[str, str, str, str]]:
    return {(e["what"], e["name"], e["path"], e["trigger_kind"]) for e in result["entry_points"]}


def _entry(result: dict[str, Any], what: str, name: str) -> dict[str, Any]:
    return next(e for e in result["entry_points"] if e["what"] == what and e["name"] == name)


def _literals(result: dict[str, Any], kind: str, role: str | None = "any") -> set[str]:
    return {
        x["value"] for x in result["literals"]
        if x["kind"] == kind and (role == "any" or x["role"] == role)
    }  # fmt: skip


def _refs(result: dict[str, Any]) -> set[tuple[str, str]]:
    return {(r[0], r[1]) for r in result["references"]}


def _unit(result: dict[str, Any], kind: str) -> dict[str, Any]:
    return next(u for u in result["units"] if u["kind"] == kind)


def _stores(result: dict[str, Any]) -> dict[str, str]:
    return {r["name"]: r["detail"]["engine"] for r in result["runtime"] if r["kind"] == "datastore"}


def _ignored(result: dict[str, Any]) -> set[str]:
    return {d["path"] for d in result["ignored"]}


PLAIN = {
    "pyproject.toml": '[project]\nname = "plain"\ndependencies = ["flask"]\n',
    "plain/app.py": "from flask import Flask\napp = Flask(__name__)\n\n@app.route('/x')\ndef x(): ...\n",
    "package.json": '{"name": "plain", "dependencies": {"express": "^4"}}',
    "src/index.ts": "export default { fetch() {} };\nexport const onRequest = () => {};\n",
    "template.yaml": "Resources:\n  Thing:\n    Type: Custom::Thing\n    Properties:\n      Handler: src/index.fetch\n",
    "config/app.yml": "handler: src/index.fetch\nfunctions:\n  a:\n    handler: src/index.fetch\n",
    "host.json": '{"name": "not azure"}',
    "api/hello.ts": "export default () => {};\n",
    "netlify/functions/hi.ts": "export default () => {};\n",
}


def test_packs_load_with_a_guide_each() -> None:
    packs = ecosystems()
    assert NEW <= set(packs)
    for name in NEW:
        guide = packs[name].guide
        assert guide is not None, name
        assert len(guide.read_text(encoding="utf-8").splitlines()) <= 45, name


def test_none_switches_on_without_its_marker(tmp_path: Path) -> None:
    result = _survey(tmp_path, PLAIN)
    assert not (_on(result) & NEW)
    kinds = {u["kind"] for u in result["units"]}
    assert not kinds & {"serverless-service", "sam-application", "vercel-project", "netlify-site"}
    assert ("template.yaml", "src/index.ts") not in _refs(result)
    assert ("config/app.yml", "src/index.ts") not in _refs(result)


# -- shared readers -----------------------------------------------------------------------


def test_handler_strings_resolve_by_language_convention() -> None:
    known = {
        "svc/src/handlers/orders.ts", "svc/jobs/report.py", "svc/cmd/worker/main.go",
        "svc/goapp/main.go", "svc/java/src/main/java/com/shop/Worker.java",
        "svc/dotnet/Functions/OrderFunction.cs", "svc/a/Dup.cs", "svc/b/Dup.cs",
    }  # fmt: skip
    assert handler_files(known, "svc", "src/handlers/orders.create") == [
        "svc/src/handlers/orders.ts"
    ]
    assert handler_files(known, "svc", "jobs.report.run") == ["svc/jobs/report.py"]
    assert handler_files(known, "svc", "bin/worker") == ["svc/cmd/worker/main.go"]
    assert handler_files(known, "svc/goapp", "bootstrap") == ["svc/goapp/main.go"]
    assert handler_files(known, "svc/java", "com.shop.Worker::handleRequest") == [
        "svc/java/src/main/java/com/shop/Worker.java"
    ]
    assert handler_files(known, "svc", "com.shop.Worker") == [
        "svc/java/src/main/java/com/shop/Worker.java"
    ]
    assert handler_files(known, "svc", "Shop::Shop.Functions.OrderFunction::Run") == [
        "svc/dotnet/Functions/OrderFunction.cs"
    ]
    # Ambiguous, missing or held in a variable: no guess.
    assert handler_files(known, "svc", "Shop::Shop.Dup::Run") == []
    assert handler_files(known, "svc", "src/handlers/missing.handler") == []
    assert handler_files(known, "svc", "${self:custom.handler}") == []


def test_config_readers() -> None:
    tree = yaml_tree(
        ["events:", "  - http:", "      path: /a", "  - sqs: arn:aws:sqs:x:1:jobs", "tags: [a, b]"]
    )
    events = tree.get("events")
    assert events is not None and [list(e.map) for e in events.seq] == [["http"], ["sqs"]]
    assert events.seq[0].text("http", "path") == "/a" and events.seq[1].map["sqs"].line == 4
    tags = tree.get("tags")
    assert tags is not None and tags.strings() == ["a", "b"]
    text = '{\n  // why\n  "a": "http://x/y", /* gone */\n  "b": [1, 2,],\n}\n'
    assert strip_jsonc(text).count("\n") == text.count("\n")
    assert json.loads(strip_jsonc(text)) == {"a": "http://x/y", "b": [1, 2]}


# -- serverless framework -----------------------------------------------------------------

SERVERLESS_YML = """\
service: shop-orders
plugins:
  - serverless-offline
provider:
  name: aws
  runtime: nodejs20.x
  stage: ${opt:stage, 'dev'}
  environment:
    ORDERS_TABLE: ${self:custom.table}
    STRIPE_KEY: ${env:STRIPE_KEY}
params:
  prod:
    domain: shop.example.com
functions:
  createOrder:
    handler: src/handlers/orders.create
    events:
      - httpApi:
          path: /orders
          method: post
      - httpApi: 'GET /orders/{id}'
  processOrder:
    handler: src/handlers/process.handler
    environment:
      BATCH: 10
    events:
      - sqs:
          arn: !GetAtt OrdersQueue.Arn
  nightly:
    handler: jobs.report.run
    runtime: python3.12
    events:
      - schedule: cron(0 3 * * ? *)
  onUpload:
    handler: src/handlers/upload.handler
    events:
      - s3:
          bucket: shop-uploads
          event: s3:ObjectCreated:*
      - sns: order-events
  internal:
    handler: ${self:custom.internalHandler}
resources:
  extra: ${file(./infra/extra.yml)}
  Resources:
    OrdersQueue:
      Type: AWS::SQS::Queue
      Properties:
        QueueName: orders-queue
    OrdersTable:
      Type: AWS::DynamoDB::Table
      Properties:
        TableName: orders
    Role:
      Type: AWS::IAM::Role
"""

SERVERLESS = {
    "serverless.yml": SERVERLESS_YML,
    "package.json": '{"name": "shop"}',
    "src/handlers/orders.ts": "export const create = async () => {};\n",
    "src/handlers/process.ts": "export const handler = async () => {};\n",
    "src/handlers/upload.ts": "export const handler = async () => {};\n",
    "jobs/report.py": "def run(event, context):\n    pass\n",
    "infra/extra.yml": "x: 1\n",
    ".serverless/state.json": "{}",
}


def test_serverless_framework_functions_events_and_resources(tmp_path: Path) -> None:
    result = _survey(tmp_path, SERVERLESS)
    assert {"serverless_framework"} <= _on(result)
    assert ".serverless" in _ignored(result)
    assert _entries(result) >= {
        ("http-routes", "createOrder", "serverless.yml", "request"),
        ("queue-worker", "processOrder", "serverless.yml", "event"),
        ("schedule", "nightly", "serverless.yml", "timer"),
        ("event-function", "onUpload", "serverless.yml", "event"),
        ("message-listener", "onUpload", "serverless.yml", "event"),
        ("function", "internal", "serverless.yml", "event"),
    }
    create = _entry(result, "http-routes", "createOrder")
    assert create["count"] == 2 and create["line"] == 18
    assert create["trigger"] == "POST /orders; GET /orders/{id} -> src/handlers/orders.ts."
    assert "cron(0 3 * * ? *) -> jobs/report.py" in _entry(result, "schedule", "nightly")["trigger"]
    assert _refs(result) >= {
        ("serverless.yml", "src/handlers/orders.ts"),
        ("serverless.yml", "src/handlers/process.ts"),
        ("serverless.yml", "src/handlers/upload.ts"),
        ("serverless.yml", "jobs/report.py"),
        ("serverless.yml", "infra/extra.yml"),
    }
    assert _literals(result, "route") == {"/orders", "/orders/{id}"}
    # `!GetAtt OrdersQueue.Arn` is followed to the name the resource spells out.
    assert _literals(result, "queue", "consumer") == {"orders-queue"}
    assert _literals(result, "topic", "consumer") == {"order-events"}
    assert _literals(result, "s3-bucket") == {"shop-uploads"}
    assert _literals(result, "table") == {"orders"}
    assert _literals(result, "env") >= {"ORDERS_TABLE", "STRIPE_KEY", "BATCH"}
    assert _stores(result) == {"orders-queue": "sqs", "orders": "dynamodb"}
    unit = _unit(result, "serverless-service")
    assert unit["name"] == "shop-orders" and unit["path"] == "."
    detail = unit["detail"]
    assert detail["provider"] == "aws" and detail["stages"] == ["prod"]
    assert detail["plugins"] == ["serverless-offline"]
    assert detail["resources"]["AWS::IAM::Role"] == 1
    functions = {f["name"]: f for f in detail["functions"]}
    assert functions["nightly"] == {
        "name": "nightly", "handler": "jobs.report.run", "file": "jobs/report.py",
        "runtime": "python3.12", "events": ["cron(0 3 * * ? *)"],
    }  # fmt: skip
    assert "file" not in functions["internal"]


def test_serverless_many_functions_fold_and_typescript_config(tmp_path: Path) -> None:
    many = "service: big\nfunctions:\n" + "".join(
        f"  fn{i}:\n    handler: src/fn{i}.handler\n    events:\n      - http: GET /r{i}\n"
        for i in range(7)
    )
    ts = "const config = {\n  service: 'ts-svc',\n  functions: {\n    a: { handler: 'src/a.main', events: [] },\n  },\n};\nmodule.exports = config;\n"
    result = _survey(tmp_path, {
        "big/serverless.yml": many,
        "tsvc/serverless.ts": ts,
        "tsvc/src/a.ts": "export const main = () => {};\n",
    })  # fmt: skip
    folded = [e for e in result["entry_points"] if e["path"] == "big/serverless.yml"]
    assert len(folded) == 1
    assert folded[0]["name"] == "7 functions in serverless.yml" and folded[0]["count"] == 7
    assert len(_literals(result, "route")) == 7
    units = {u["name"]: u for u in result["units"] if u["kind"] == "serverless-service"}
    assert len(units["big"]["detail"]["functions"]) == 7
    assert units["ts-svc"]["detail"]["handlers"] == ["src/a.main"]
    assert ("tsvc/serverless.ts", "tsvc/src/a.ts") in _refs(result)
    assert ("function", "1 functions in serverless.ts", "tsvc/serverless.ts", "event") in _entries(
        result
    )


# -- aws sam ------------------------------------------------------------------------------

SAM_TEMPLATE = """\
AWSTemplateFormatVersion: '2010-09-09'
Transform: AWS::Serverless-2016-10-31
Globals:
  Function:
    Runtime: python3.12
Resources:
  HelloFunction:
    Type: AWS::Serverless::Function
    Properties:
      CodeUri: hello_world/
      Handler: app.lambda_handler
      Events:
        Hello:
          Type: Api
          Properties:
            Path: /hello
            Method: get
        Nightly:
          Type: Schedule
          Properties:
            Schedule: rate(1 day)
  WorkerFunction:
    Type: AWS::Serverless::Function
    Properties:
      CodeUri: worker
      Handler: com.shop.Worker::handleRequest
      Runtime: java21
      Events:
        Jobs:
          Type: SQS
          Properties:
            Queue: !GetAtt JobsQueue.Arn
        Uploaded:
          Type: S3
          Properties:
            Bucket: !Ref Uploads
  GoFunction:
    Type: AWS::Serverless::Function
    Properties:
      CodeUri: goapp/
      Handler: bootstrap
      Runtime: provided.al2023
  JobsQueue:
    Type: AWS::SQS::Queue
    Properties:
      QueueName: jobs
  Uploads:
    Type: AWS::S3::Bucket
  Orders:
    Type: AWS::Serverless::SimpleTable
    Properties:
      TableName: orders
  Flow:
    Type: AWS::Serverless::StateMachine
    Properties:
      DefinitionUri: statemachine/flow.asl.json
      Events:
        Daily:
          Type: Schedule
          Properties:
            Schedule: cron(0 8 * * ? *)
  Api:
    Type: AWS::Serverless::Api
    Properties:
      StageName: prod
"""

CFN_TEMPLATE = """\
AWSTemplateFormatVersion: '2010-09-09'
Resources:
  Db:
    Type: AWS::RDS::DBInstance
    Properties:
      Engine: postgres
  Fn:
    Type: AWS::Lambda::Function
    Properties:
      Handler: index.handler
  Map:
    Type: AWS::Lambda::EventSourceMapping
    Properties:
      FunctionName: !Ref Fn
      EventSourceArn: arn:aws:sqs:eu-west-1:123:legacy-jobs
"""

SAM = {
    "template.yaml": SAM_TEMPLATE,
    "infra/network.yaml": CFN_TEMPLATE,
    "samconfig.toml": 'version = 0.1\n[default.deploy.parameters]\nstack_name = "x"\n[prod.deploy.parameters]\nstack_name = "y"\n',
    "hello_world/app.py": "def lambda_handler(event, context):\n    pass\n",
    "worker/src/main/java/com/shop/Worker.java": "package com.shop;\nclass Worker {}\n",
    "goapp/main.go": "package main\n",
    "statemachine/flow.asl.json": "{}",
    ".aws-sam/cache/x.txt": "x",
}


def test_sam_is_found_by_content_and_reads_functions(tmp_path: Path) -> None:
    result = _survey(tmp_path, SAM)
    assert "aws_sam" in _on(result) and ".aws-sam" in _ignored(result)
    assert _entries(result) >= {
        ("http-routes", "HelloFunction", "template.yaml", "request"),
        ("schedule", "HelloFunction", "template.yaml", "timer"),
        ("queue-worker", "WorkerFunction", "template.yaml", "event"),
        ("event-function", "WorkerFunction", "template.yaml", "event"),
        ("function", "GoFunction", "template.yaml", "event"),
        ("schedule", "Flow", "template.yaml", "timer"),
        ("queue-worker", "Fn", "infra/network.yaml", "event"),
    }
    assert (
        _entry(result, "http-routes", "HelloFunction")["trigger"]
        == "GET /hello -> hello_world/app.py."
    )
    assert _refs(result) >= {
        ("template.yaml", "hello_world/app.py"),
        ("template.yaml", "worker/src/main/java/com/shop/Worker.java"),
        ("template.yaml", "goapp/main.go"),
        ("template.yaml", "statemachine/flow.asl.json"),
    }
    assert _literals(result, "route") == {"/hello"}
    assert _literals(result, "queue", "consumer") == {"jobs", "legacy-jobs"}
    assert _literals(result, "table") == {"orders"}
    # A bucket with no BucketName has no name code could contain: a row, no literal.
    assert _literals(result, "s3-bucket") == set()
    assert _stores(result) == {
        "jobs": "sqs",
        "Uploads": "s3",
        "orders": "dynamodb",
        "Db": "postgres",
    }
    runtime = {(r["kind"], r["name"]) for r in result["runtime"]}
    assert {("aws-state-machine", "Flow"), ("endpoint", "Api")} <= runtime
    assert ("aws-cloudformation-stack", "infra/network.yaml") in runtime
    unit = _unit(result, "sam-application")
    assert unit["manifest"] == "template.yaml"
    assert unit["detail"]["environments"] == ["default", "prod"]
    assert unit["detail"]["resources"]["AWS::Serverless::Function"] == 3
    assert [f["runtime"] for f in unit["detail"]["functions"]] == [
        "python3.12",
        "java21",
        "provided.al2023",
    ]


# -- aws cdk ------------------------------------------------------------------------------

CDK_STACK = """\
import * as cdk from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import * as apigw from 'aws-cdk-lib/aws-apigateway';
import * as path from 'path';

export class ShopStack extends cdk.Stack {
  constructor(scope: cdk.App, id: string) {
    super(scope, id);
    const queue = new sqs.Queue(this, 'Jobs', {
      queueName: 'jobs',
    });
    const table = new dynamodb.Table(this, 'Orders', { tableName: 'orders' });
    const api = new NodejsFunction(this, 'ApiFn', {
      entry: path.join(__dirname, '../lambda/api.ts'),
      handler: 'handler',
    });
    const worker = new lambda.Function(this, 'Worker', {
      runtime: lambda.Runtime.NODEJS_20_X,
      code: lambda.Code.fromAsset('lambda/legacy'),
      handler: 'worker.main',
    });
    worker.addEventSource(new SqsEventSource(queue));
    new apigw.LambdaRestApi(this, 'Rest', { handler: api });
  }
}
"""

CDK_PY_STACK = """\
from aws_cdk import Stack, aws_sns as sns
from aws_cdk.aws_lambda_python_alpha import PythonFunction
from aws_cdk.aws_sns_subscriptions import LambdaSubscription


class NotifyStack(Stack):
    def __init__(self, scope, id):
        super().__init__(scope, id)
        topic = sns.Topic(self, "Events", topic_name="order-events")
        notify = PythonFunction(
            self, "Notify",
            entry="infra/fn_py",
            index="notify.py",
        )
        topic.add_subscription(LambdaSubscription(notify))
"""

CDK = {
    "cdk.json": '{"app": "npx ts-node --prefer-ts-exts src/app.ts"}',
    "package.json": '{"name": "infra"}',
    "src/app.ts": "import * as cdk from 'aws-cdk-lib';\nimport { ShopStack } from '../lib/shop-stack';\nnew ShopStack(new cdk.App(), 'Shop');\n",
    "lib/shop-stack.ts": CDK_STACK,
    "infra/py_stack.py": CDK_PY_STACK,
    "lambda/api.ts": "export const handler = async () => {};\n",
    "lambda/legacy/worker.js": "exports.main = () => {};\n",
    "infra/fn_py/notify.py": "def handler(event, context):\n    pass\n",
    "cdk.out/manifest.json": "{}",
    # Not CDK: the same class names in application code must not count.
    "lambda/models.ts": "const q = new sqs.Queue(this, 'Nope', {});\nclass X extends Function {}\n",
}


def test_cdk_app_stacks_function_constructs_and_stores(tmp_path: Path) -> None:
    result = _survey(tmp_path, CDK)
    assert "aws_cdk" in _on(result) and "cdk.out" in _ignored(result)
    assert _entries(result) >= {
        ("program", tmp_path.name, "src/app.ts", "pipeline"),
        ("cdk-stack", "ShopStack", "lib/shop-stack.ts", "pipeline"),
        ("cdk-stack", "NotifyStack", "infra/py_stack.py", "pipeline"),
        ("http-routes", "ApiFn", "lib/shop-stack.ts", "request"),
        ("queue-worker", "Worker", "lib/shop-stack.ts", "event"),
        ("message-listener", "Notify", "infra/py_stack.py", "event"),
    }
    assert (
        _entry(result, "queue-worker", "Worker")["trigger"]
        == "SQS event source -> lambda/legacy/worker.js."
    )
    assert _entry(result, "http-routes", "ApiFn")["trigger"].endswith("-> lambda/api.ts.")
    assert _refs(result) >= {
        ("lib/shop-stack.ts", "lambda/api.ts"),
        ("lib/shop-stack.ts", "lambda/legacy/worker.js"),
        ("infra/py_stack.py", "infra/fn_py/notify.py"),
    }
    assert _stores(result) == {"jobs": "sqs", "orders": "dynamodb", "order-events": "sns"}
    assert _literals(result, "queue") == {"jobs"} and _literals(result, "table") == {"orders"}
    assert _literals(result, "topic") == {"order-events"}
    unit = _unit(result, "cdk-app")
    assert unit["detail"]["entry"] == "src/app.ts"
    assert unit["detail"]["stack_files"] == ["infra/py_stack.py", "lib/shop-stack.ts"]


# -- cloudflare workers -------------------------------------------------------------------

WRANGLER = """\
name = "shop-edge"
main = "src/index.ts"
compatibility_date = "2024-09-01"
routes = [
  { pattern = "shop.example.com/api/*", zone_name = "example.com" },
]

[triggers]
crons = ["0 3 * * *", "*/15 * * * *"]

[vars]
API_BASE = "https://api.example.com"

[[kv_namespaces]]
binding = "SESSIONS"
id = "abc123"

[[d1_databases]]
binding = "DB"
database_name = "shop"

[[r2_buckets]]
binding = "UPLOADS"
bucket_name = "shop-uploads"

[[durable_objects.bindings]]
name = "CART"
class_name = "Cart"

[[queues.producers]]
binding = "ORDERS"
queue = "orders"

[[queues.consumers]]
queue = "orders"

[[services]]
binding = "AUTH"
service = "auth-worker"

[env.staging]
name = "shop-edge-staging"
"""

WORKER = """\
import { Cart } from './cart';
export { Cart };
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return new Response('ok');
  },
  async scheduled(event: ScheduledEvent, env: Env) {},
  async queue(batch: MessageBatch, env: Env) {},
};
"""

CLOUDFLARE = {
    "wrangler.toml": WRANGLER,
    "src/index.ts": WORKER,
    "src/cart.ts": "export class Cart {}\n",
    ".wrangler/state/x": "x",
    "auth/wrangler.jsonc": '{\n  // a second worker\n  "name": "auth-worker",\n  "main": "worker.js",\n  "kv_namespaces": [{ "binding": "TOKENS", "id": "1" },],\n}\n',
    "auth/worker.js": "const app = makeApp();\nexport default app;\n",
}


def test_cloudflare_worker_ways_in_and_bindings(tmp_path: Path) -> None:
    result = _survey(tmp_path, CLOUDFLARE)
    assert "cloudflare_workers" in _on(result) and ".wrangler" in _ignored(result)
    assert _entries(result) >= {
        ("http-routes", "shop-edge", "wrangler.toml", "request"),
        ("schedule", "shop-edge", "wrangler.toml", "timer"),
        ("queue-worker", "shop-edge: orders", "wrangler.toml", "event"),
        ("http-routes", "auth-worker", "auth/wrangler.jsonc", "request"),
    }
    cron = _entry(result, "schedule", "shop-edge")
    assert (
        cron["count"] == 2 and cron["line"] == 9 and "src/index.ts `scheduled`" in cron["trigger"]
    )
    assert _refs(result) >= {
        ("wrangler.toml", "src/index.ts"),
        ("wrangler.toml", "src/cart.ts"),
        ("auth/wrangler.jsonc", "auth/worker.js"),
    }
    assert _stores(result) == {
        "SESSIONS": "cloudflare-kv", "shop": "d1", "shop-uploads": "r2", "Cart": "durable-object",
        "orders": "cloudflare-queues", "TOKENS": "cloudflare-kv",
    }  # fmt: skip
    assert _literals(result, "queue", "producer") == {"orders"}
    assert _literals(result, "queue", "consumer") == {"orders"}
    assert _literals(result, "route") == {"shop.example.com/api/*"}
    assert _literals(result, "cloudflare-binding") == {
        "SESSIONS",
        "DB",
        "UPLOADS",
        "CART",
        "ORDERS",
        "AUTH",
        "TOKENS",
    }
    assert _literals(result, "d1-database") == {"shop"} and _literals(result, "r2-bucket") == {
        "shop-uploads"
    }
    assert _literals(result, "env") == {"API_BASE"}
    assert {(d["unit"], d["on"], d["kind"]) for d in result["dependencies"]} >= {
        ("shop-edge", "auth-worker", "service-binding")
    }
    units = {u["name"]: u["detail"] for u in result["units"] if u["kind"] == "cloudflare-worker"}
    assert units["shop-edge"]["handlers"] == ["fetch", "scheduled", "queue"]
    assert units["shop-edge"]["environments"] == ["staging"]
    assert (
        units["auth-worker"]["handlers"] == ["fetch"]
        and units["auth-worker"]["main"] == "auth/worker.js"
    )


# -- vercel -------------------------------------------------------------------------------

VERCEL_JSON = """\
{
  "crons": [
    { "path": "/api/cron/daily", "schedule": "0 5 * * *" }
  ],
  "rewrites": [
    { "source": "/legacy/:path*", "destination": "https://old.example.com/:path*" },
    { "source": "/health", "destination": "/api/health" }
  ],
  "redirects": [{ "source": "/old", "destination": "/new" }],
  "functions": {
    "api/users/[id].ts": { "maxDuration": 30 }
  }
}
"""

VERCEL = {
    "vercel.json": VERCEL_JSON,
    "package.json": '{"name": "site"}',
    "api/users/[id].ts": "export default function handler() {}\n",
    "api/users/index.ts": "export default function handler() {}\n",
    "api/cron/daily.ts": "export default function handler() {}\n",
    "api/health.py": "def handler(request): ...\n",
    "api/_lib/db.ts": "export const db = {};\n",
}


def test_vercel_file_functions_crons_and_rewrites(tmp_path: Path) -> None:
    result = _survey(tmp_path, VERCEL)
    assert "vercel" in _on(result)
    assert _entries(result) >= {
        ("api-routes", "4 functions under api", "api/cron/daily.ts", "request"),
        ("schedule", "/api/cron/daily", "vercel.json", "timer"),
    }
    assert _entry(result, "api-routes", "4 functions under api")["count"] == 4
    assert _entry(result, "schedule", "/api/cron/daily")["line"] == 3
    assert _literals(result, "route") == {
        "/api/users/[id]", "/api/users", "/api/cron/daily", "/api/health", "/legacy/:path*", "/health",
    }  # fmt: skip
    assert _refs(result) >= {
        ("vercel.json", "api/cron/daily.ts"),
        ("vercel.json", "api/health.py"),
        ("vercel.json", "api/users/[id].ts"),
    }
    detail = _unit(result, "vercel-project")["detail"]
    assert detail["api_functions"] == 4 and detail["redirects"] == 1 and detail["rewrites"] == 2
    assert detail["proxies_to"] == ["https://old.example.com/:path*"]
    assert detail["crons"] == ["0 5 * * * /api/cron/daily"]


def test_vercel_leaves_a_nextjs_app_to_the_nextjs_pack(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "vercel.json": '{\n  "crons": [{ "path": "/api/cron", "schedule": "0 0 * * *" }]\n}\n',
        "next.config.mjs": "export default {};\n",
        "package.json": '{"name": "web", "dependencies": {"next": "15"}}',
        "app/api/cron/route.ts": "export async function GET() {}\n",
        "app/page.tsx": "export default function Page() { return null; }\n",
    })  # fmt: skip
    assert {"vercel", "nextjs"} <= _on(result)
    assert not [
        e
        for e in result["entry_points"]
        if e["what"] == "api-routes" and e["detail"] == "vercel functions"
    ]
    routes = [x for x in result["literals"] if x["kind"] == "route" and x["value"] == "/api/cron"]
    assert len(routes) == 1  # the nextjs pack's, not a second one from here
    assert ("schedule", "/api/cron", "vercel.json", "timer") in _entries(result)
    assert ("vercel.json", "app/api/cron/route.ts") in _refs(result)


# -- netlify ------------------------------------------------------------------------------

NETLIFY_TOML = """\
[build]
  command = "npm run build"
  publish = "site"

[functions."nightly"]
  schedule = "@daily"

[[redirects]]
  from = "/api/*"
  to = "/.netlify/functions/api/:splat"
  status = 200

[[redirects]]
  from = "/blog/*"
  to = "https://blog.example.com/:splat"
  status = 200

[[redirects]]
  from = "/old"
  to = "/new"

[[edge_functions]]
  path = "/admin/*"
  function = "auth"

[context.deploy-preview]
  command = "npm run build:preview"

[[plugins]]
  package = "@netlify/plugin-lighthouse"
"""

NETLIFY = {
    "netlify.toml": NETLIFY_TOML,
    "netlify/functions/api.ts": "export const handler = async () => ({ statusCode: 200 });\n",
    "netlify/functions/nightly.mts": "export default async () => {};\n",
    "netlify/functions/checkout/index.ts": "export default async () => {};\n",
    "netlify/functions/checkout/helper.ts": "export const x = 1;\n",
    "netlify/functions/items.mts": 'export default async () => new Response("x");\nexport const config = {\n  path: "/api/items",\n};\n',
    "netlify/functions/export-background.ts": "export default async () => {};\n",
    "netlify/edge-functions/auth.ts": "export default async () => {};\n",
    "site/_redirects": "/docs/*  /.netlify/functions/api  200\n/x /y\n",
    ".netlify/state.json": "{}",
}


def test_netlify_functions_edge_functions_and_redirects(tmp_path: Path) -> None:
    result = _survey(tmp_path, NETLIFY)
    assert "netlify" in _on(result) and ".netlify" in _ignored(result)
    assert _entries(result) >= {
        (
            "http-routes",
            "5 functions under netlify/functions",
            "netlify/functions/api.ts",
            "request",
        ),
        ("schedule", "nightly", "netlify/functions/nightly.mts", "timer"),
        ("event-function", "export-background", "netlify/functions/export-background.ts", "event"),
        ("http-middleware", "auth", "netlify/edge-functions/auth.ts", "request"),
    }
    assert "/admin/*" in _entry(result, "http-middleware", "auth")["trigger"]
    assert "@daily" in _entry(result, "schedule", "nightly")["trigger"]
    routes = _literals(result, "route")
    assert routes >= {
        "/.netlify/functions/api", "/.netlify/functions/checkout", "/api/items", "/api/*", "/blog/*",
        "/admin/*", "/docs/*",
    }  # fmt: skip
    # A function with its own path is not at the default URL, and a plain redirect is not a route.
    assert "/.netlify/functions/items" not in routes and "/old" not in routes
    assert _refs(result) >= {
        ("netlify.toml", "netlify/functions/api.ts"),
        ("netlify.toml", "netlify/functions/nightly.mts"),
        ("netlify.toml", "netlify/edge-functions/auth.ts"),
        ("site/_redirects", "netlify/functions/api.ts"),
    }
    detail = _unit(result, "netlify-site")["detail"]
    assert detail["functions"] == 5 and detail["scheduled"] == 1 and detail["edge_functions"] == 1
    assert detail["contexts"] == ["deploy-preview"] and detail["redirects"] == 5
    assert detail["plugins"] == ["@netlify/plugin-lighthouse"]
    assert detail["proxies_to"] == ["https://blog.example.com/:splat"]


# -- firebase -----------------------------------------------------------------------------

FIREBASE_JSON = """\
{
  "functions": [
    { "source": "functions", "codebase": "default", "runtime": "nodejs20" },
    { "source": "pyfn", "codebase": "reports", "runtime": "python312" }
  ],
  "firestore": { "rules": "firestore.rules", "indexes": "firestore.indexes.json" },
  "storage": { "rules": "storage.rules" },
  "hosting": {
    "public": "public",
    "rewrites": [
      { "source": "/api/**", "function": "api" },
      { "source": "**", "destination": "/index.html" }
    ]
  },
  "emulators": { "functions": { "port": 5001 } }
}
"""

FIREBASE_FUNCTIONS = """\
import { onRequest, onCall } from "firebase-functions/v2/https";
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { onMessagePublished } from "firebase-functions/v2/pubsub";
import * as functions from "firebase-functions/v1";

export const api = onRequest(async (req, res) => { res.send("ok"); });
export const placeOrder = onCall(async (request) => ({}));
export const onOrderWrite = onDocumentWritten("orders/{orderId}", async (event) => {});
export const nightly = onSchedule("every day 03:00", async () => {});
export const onPaid = onMessagePublished("payments", async (event) => {});
export const cleanup = functions.auth.user().onDelete(async (user) => {});
export const legacy = functions.firestore.document("users/{uid}").onCreate(async () => {});
"""

FIREBASE_PY = """\
from firebase_functions import https_fn, scheduler_fn


@https_fn.on_request()
def report(req):
    return "ok"


@scheduler_fn.on_schedule(schedule="every 24 hours")
def weekly(event):
    pass
"""

FIRESTORE_RULES = """\
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /orders/{orderId} {
      allow read: if request.auth != null;
    }
    match /users/{uid} {
      allow read, write: if request.auth.uid == uid;
    }
  }
}
"""

FIREBASE = {
    "firebase.json": FIREBASE_JSON,
    ".firebaserc": '{"projects": {"default": "shop-dev", "prod": "shop-prod"}}',
    "functions/package.json": '{"name": "functions"}',
    "functions/src/index.ts": FIREBASE_FUNCTIONS,
    "functions/lib/index.js": FIREBASE_FUNCTIONS,
    "pyfn/main.py": FIREBASE_PY,
    "firestore.rules": FIRESTORE_RULES,
    "firestore.indexes.json": '{"indexes": [{"collectionGroup": "invoices", "fields": []}]}',
    "storage.rules": "service firebase.storage {}\n",
    "web/app.ts": 'const q = collection(db, "carts");\ndb.collection("audit").add({});\n',
    # Outside the functions folders: the same word is not a trigger.
    "web/hooks.ts": "export const onRequest = (ctx) => next();\nserver.onRequest(handler);\n",
}


def test_firebase_triggers_stores_rules_and_hosting(tmp_path: Path) -> None:
    result = _survey(tmp_path, FIREBASE)
    assert "firebase" in _on(result)
    src = "functions/src/index.ts"
    assert _entries(result) >= {
        ("http-routes", "api", src, "request"),
        ("callable-functions", "placeOrder", src, "request"),
        ("schedule", "nightly", src, "timer"),
        ("message-listener", "onPaid", src, "event"),
        ("event-function", src, src, "event"),
        ("http-routes", "report", "pyfn/main.py", "request"),
        ("schedule", "weekly", "pyfn/main.py", "timer"),
    }
    events = _entry(result, "event-function", src)
    assert events["count"] == 3 and "onOrderWrite: firestore orders/{orderId}" in events["trigger"]
    assert "every 24 hours" in _entry(result, "schedule", "weekly")["trigger"]
    # Compiled output and code outside the functions folders give no candidates.
    paths = {e["path"] for e in result["entry_points"]}
    assert "functions/lib/index.js" not in paths and "web/hooks.ts" not in paths
    assert _refs(result) >= {
        ("firebase.json", "firestore.rules"),
        ("firebase.json", "firestore.indexes.json"),
        ("firebase.json", "storage.rules"),
        ("firebase.json", src),
    }
    assert _literals(result, "collection") == {"orders", "users", "invoices", "carts", "audit"}
    assert _literals(result, "collection", "consumer") == {"orders", "users"}
    assert _literals(result, "topic", "consumer") == {"payments"}
    assert _literals(result, "route") == {"/api/**"}
    assert _stores(result) == {"firestore": "firestore", "cloud-storage": "cloud-storage"}
    hosting = next(r for r in result["runtime"] if r["kind"] == "endpoint")
    assert hosting["detail"]["rewrites"] == ["/api/** -> function api"]
    project = _unit(result, "firebase-project")["detail"]
    assert project["aliases"] == ["default", "prod"] and project["functions"] == [
        "functions",
        "pyfn",
    ]
    codebases = {u["name"]: u for u in result["units"] if u["kind"] == "firebase-functions"}
    assert codebases["functions"]["path"] == "functions"
    assert codebases["functions"]["detail"]["triggers"] == {
        "http": 1, "callable": 1, "firestore": 2, "schedule": 1, "topic": 1, "auth": 1,
    }  # fmt: skip
    assert codebases["reports"]["detail"]["runtime"] == "python312"


# -- azure functions ----------------------------------------------------------------------

AZURE_PY = """\
import azure.functions as func

app = func.FunctionApp()

@app.route(route="hello", auth_level=func.AuthLevel.ANONYMOUS)
def hello(req): ...

@app.timer_trigger(schedule="0 */5 * * * *", arg_name="t")
def tick(t): ...

@app.queue_trigger(arg_name="msg", queue_name="jobs", connection="AzureWebJobsStorage")
def work(msg): ...
"""

AZURE_CS = """\
public class Orders {
    [Function("GetOrder")]
    public IActionResult Run([HttpTrigger(AuthorizationLevel.Function, "get", Route = "orders/{id}")] HttpRequest req) {}
    [Function("OnOrder")]
    public void OnOrder([ServiceBusTrigger("order-events", "billing", Connection = "Sb")] string msg) {}
    [Function("OnJob")]
    public void OnJob([ServiceBusTrigger("jobs-sb", Connection = "Sb")] string msg) {}
}
"""

AZURE = {
    "host.json": '{\n  "version": "2.0",\n  "extensions": {"http": {"routePrefix": "v1"}}\n}\n',
    "local.settings.json": '{"Values": {}}',
    "function_app.py": AZURE_PY,
    "dotnet/Orders.cs": AZURE_CS,
    "HttpOld/function.json": '{"scriptFile": "handler.py", "bindings": [{"type": "httpTrigger", "direction": "in", "route": "legacy/{id}"}, {"type": "http", "direction": "out"}]}',
    "HttpOld/handler.py": "def main(req): ...\n",
    "QueueOld/function.json": '{\n  "bindings": [\n    {"type": "queueTrigger", "direction": "in", "queueName": "orders"}\n  ]\n}\n',
    "QueueOld/index.js": "module.exports = async () => {};\n",
    "web/flask_app.py": "@app.route('/x')\ndef x(): ...\n",
}


def test_azure_functions_triggers_in_code_and_function_json(tmp_path: Path) -> None:
    result = _survey(tmp_path, AZURE)
    assert "azure_functions" in _on(result) and "local.settings.json" in _ignored(result)
    mine = {e for e in _entries(result) if not e[2].startswith("web/")}
    assert mine >= {
        ("http-routes", "function_app.py", "function_app.py", "request"),
        ("schedule", "function_app.py", "function_app.py", "timer"),
        ("queue-worker", "function_app.py", "function_app.py", "event"),
        ("http-routes", "dotnet/Orders.cs", "dotnet/Orders.cs", "request"),
        ("queue-worker", "dotnet/Orders.cs", "dotnet/Orders.cs", "event"),
        ("http-routes", "HttpOld", "HttpOld/function.json", "request"),
        ("queue-worker", "QueueOld", "QueueOld/function.json", "event"),
    }
    # Flask's positional `@app.route('/x')` is not an Azure function.
    azure_http = [
        e
        for e in result["entry_points"]
        if e["path"] == "web/flask_app.py" and "routePrefix" in (e["trigger"] or "")
    ]
    assert azure_http == []
    assert (
        _entry(result, "queue-worker", "QueueOld")["trigger"]
        == "queueTrigger orders -> QueueOld/index.js."
    )
    assert _refs(result) >= {
        ("HttpOld/function.json", "HttpOld/handler.py"),
        ("QueueOld/function.json", "QueueOld/index.js"),
    }
    assert _literals(result, "queue", "consumer") == {"jobs", "jobs-sb", "orders"}
    assert _literals(result, "topic", "consumer") == {"order-events"}
    assert {"hello", "orders/{id}", "legacy/{id}"} <= _literals(result, "route")
    assert _literals(result, "route-prefix") == {"/v1"}
    unit = _unit(result, "azure-function-app")
    assert unit["path"] == "." and unit["detail"]["function_json"] == 2


# -- google cloud functions ---------------------------------------------------------------

GCF = {
    "package.json": '{\n  "name": "gcf",\n  "scripts": {\n    "start": "functions-framework --target=helloHttp",\n    "deploy": "gcloud functions deploy onOrder --entry-point onOrder --trigger-topic=orders"\n  },\n  "dependencies": {"@google-cloud/functions-framework": "^3"}\n}\n',
    "index.js": "const functions = require('@google-cloud/functions-framework');\nfunctions.http('helloHttp', (req, res) => res.send('ok'));\nfunctions.cloudEvent('onOrder', (event) => {});\n",
}


def test_gcp_functions_by_dependency_line(tmp_path: Path) -> None:
    result = _survey(tmp_path, GCF)
    assert "gcp_functions" in _on(result)
    assert _entries(result) >= {
        ("http-routes", "helloHttp", "index.js", "request"),
        ("event-function", "onOrder", "index.js", "event"),
    }
    targets = {
        (x["value"], x["path"]) for x in result["literals"] if x["kind"] == "gcp-function-target"
    }
    assert targets == {
        ("helloHttp", "index.js"), ("onOrder", "index.js"),
        ("helloHttp", "package.json"), ("onOrder", "package.json"),
    }  # fmt: skip
    assert _literals(result, "topic", "consumer") == {"orders"}


def test_gcp_functions_python_and_go(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "py/requirements.txt": "functions-framework==3.*\n",
        "py/main.py": "import functions_framework\n\n@functions_framework.http\ndef hello(request):\n    return 'ok'\n\n@functions_framework.cloud_event\ndef on_file(event):\n    pass\n",
        "go/go.mod": "module example.com/fn\n\nrequire github.com/GoogleCloudPlatform/functions-framework-go v1.8.0\n",
        "go/fn.go": 'package fn\n\nfunc init() {\n\tfunctions.HTTP("Hello", hello)\n}\n',
    })  # fmt: skip
    assert "gcp_functions" in _on(result)
    assert _entries(result) >= {
        ("http-routes", "py/main.py", "py/main.py", "request"),
        ("event-function", "py/main.py", "py/main.py", "event"),
        ("http-routes", "Hello", "go/fn.go", "request"),
    }
    assert ("Hello", "go/fn.go") in {
        (x["value"], x["path"]) for x in result["literals"] if x["kind"] == "gcp-function-target"
    }
