# Field guide: Serverless Framework

Assumes Serverless Framework v3/v4 with the AWS provider (other providers load, their events are reported by name only). Written from knowledge of the framework, not checked against a live doc.

## What the files mean

- **`serverless.yml` is one service: one deployable stack.** The survey lists it as a `serverless-service` unit whose `detail.functions` names every function, its handler, the file that handler resolves to and its events. A `package.json` beside it is the same thing seen as a Node package: one entity, not two.
- **`functions:` is the routing table.** Each key is a Lambda function. `handler: src/handlers/orders.create` means file `src/handlers/orders.*`, export `create`. The reference from the config line to that file is exact (`basis: path`).
- **`events:` is what sets a function off.** `http`/`httpApi` (a route), `schedule` (cron or rate), `sqs`, `sns`, `stream`, `s3`, `eventBridge`. A function with no events is called by another function, a Step Functions state or the SDK.
- **`resources.Resources` is raw CloudFormation.** Tables, queues, topics and buckets declared there are runtime rows (`datastore`) with their real name when one is spelled out.
- **`provider.environment` / a function's `environment`** are the names code reads (`env` literals). `${env:NAME}` is read from the deployer's shell (`env-substitution`).

## Where execution starts

Nothing in the repository starts a process. An event arrives at AWS, the platform finds the function whose `events` match, loads the handler file and calls the named export. Each entry candidate is one function and one kind of trigger: `http-routes` (request), `schedule` (timer), `queue-worker`, `message-listener`, `event-function` (event), `function` (no event in the file).

## Links, visible and not

- Visible: config line to handler file; `${file(...)}` to the included file; queue, topic, table and route names as literals (the trigger side is `role: consumer`).
- Invisible: who *sends* to a queue or topic (an SDK call with a URL from an env var: follow the `env` name into the code); `${self:custom.x}`, `${ssm:...}`, `${cf:...}` values; functions kept in an included file (`functions: ${file(functions.yml)}`), which are not read; everything a plugin adds (`serverless-step-functions`, `serverless-offline`, bundlers that move the handler).
- An ARN or `!GetAtt Queue.Arn` names a queue by logical id. The literal appears only when the resource in the same file spells `QueueName`.

## Story skeleton

Event arrives (HTTP request at API Gateway, message on SQS, cron) -> the platform picks the function from `events` -> handler export runs -> reads or writes a store (DynamoDB table, S3) or publishes to a queue/topic -> that queue's consumer function runs next -> response returns only on the HTTP path.

## Traps

- Stages (`dev`, `prod`) are copies of the same service, not separate entities. `detail.stages` lists only names written in the file; `--stage` on the command line is not there.
- One handler file often exports several functions; several functions may share one file. Do not make an entity per function by reflex: group by what they serve.
- `serverless.ts` is code: the survey reads its `handler:` lines but cannot attribute events. Open it.
- A monorepo has one `serverless.yml` per service; cross-service calls go through queues, topics or HTTP, never imports.
