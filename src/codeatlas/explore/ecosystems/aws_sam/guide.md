# Field guide: AWS SAM

Assumes SAM templates with `Transform: AWS::Serverless-2016-10-31` (SAM CLI 1.x). Plain CloudFormation templates in the same source are read too. Written from knowledge of the spec, not checked against a live doc.

## What the files mean

- **`template.yaml` is one application: one CloudFormation stack.** The survey lists a `sam-application` unit; `detail.functions` names each function, handler, resolved file and events, `detail.resources` counts every resource type. A plain CloudFormation template is a `cloudformation-stack` runtime row with the same detail.
- **`AWS::Serverless::Function`** has `CodeUri` (the folder) and `Handler` (file and export inside it). `Globals.Function` supplies defaults. The reference from the `Handler:` line to the file takes both into account.
- **`Events:` under a function** is what sets it off: `Api`/`HttpApi` (route), `Schedule`, `SQS`, `SNS`, `Kinesis`/`DynamoDB` (stream), `S3`, `EventBridgeRule`.
- **`AWS::Serverless::Api` / `HttpApi`** is the HTTP front door (`api-gateway` runtime row); its `DefinitionUri` may point at an OpenAPI file that holds the real routes. **`AWS::Serverless::StateMachine`** is a workflow (`state-machine` row) whose `DefinitionUri` names the `.asl.json` that lists the functions it calls.
- **Stores and queues** (DynamoDB, SQS, SNS, S3, Kinesis, RDS, ElastiCache, OpenSearch) are `datastore` runtime rows, named by `TableName`/`QueueName` when written, else by logical id.
- **`samconfig.toml`** holds deploy environments (`detail.environments`).

## Where execution starts

At AWS, not in the repository. An event matches a function's `Events` entry and the platform calls the handler. Entry candidates sit on the template line of each event.

## Links, visible and not

- Visible: template to handler file, to state machine definition, to OpenAPI document, to nested templates (`Location`). Queue, topic, table names and routes as literals.
- By logical id only: `!Ref`, `!GetAtt` between resources. The survey resolves them to a real name when the target spells one; otherwise the logical id is a label, not a name code will contain.
- Invisible: `!Sub`, `Fn::Join`, parameters and mappings (not evaluated); IAM policies (who may call what); code that reaches a store through an env var set with `!Ref` (read `Environment.Variables` and follow the name); routes inside an OpenAPI `DefinitionBody`.
- In plain CloudFormation a function is wired by separate resources: `AWS::Lambda::EventSourceMapping` is followed, `AWS::Events::Rule` targets and `AWS::Lambda::Permission` are not.

## Story skeleton

Event arrives (API Gateway request, SQS message, schedule) -> platform picks the function from its `Events` -> handler in `CodeUri` runs -> reads/writes a table or bucket, or sends to a queue/topic/state machine -> the consumer function of that queue runs next -> HTTP path returns a response.

## Traps

- Go, Rust and custom runtimes use `Handler: bootstrap`: the code is the `main` of `CodeUri`. Java and .NET handlers name a class, resolved only when one file matches.
- `PackageType: Image` functions have no handler: look at `Metadata.Dockerfile`.
- Nested applications (`AWS::Serverless::Application`) are separate stacks: model them as children, not as code of the parent.
- `.aws-sam/` is build output and is ignored.
