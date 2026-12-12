# Field guide: Google Cloud Functions

Assumes the Functions Framework (Node `@google-cloud/functions-framework` 3.x, Python `functions-framework`, Go `functions-framework-go`, Java, C#, Ruby) and 2nd gen functions (Cloud Run functions). Written from knowledge of the framework, not checked against a live doc.

## What the files mean

- **There is no config file.** The framework is a dependency in the language manifest, which is what switches this pack on. The manifest's unit is the function's unit: one entity, and often several functions per unit.
- **A function is registered under a name.** Node: `functions.http('helloHttp', handler)` and `functions.cloudEvent('onOrder', handler)`. Python: `@functions_framework.http` / `@functions_framework.cloud_event` on a function. Go: `functions.HTTP("Name", fn)` in `init()`. Java/C#: a class implementing `HttpFunction` / `CloudEventsFunction`.
- **The deploy command chooses the function and its trigger**: `gcloud functions deploy NAME --entry-point=onOrder --trigger-topic=orders` (or `--trigger-http`, `--trigger-bucket`, `--trigger-event-filters`). Locally, `functions-framework --target=helloHttp`. These live in npm scripts, shell scripts, CI files or Terraform.

## Where execution starts

Each deployed function is its own small HTTP server started by the framework; the platform sends it either a plain HTTP request or a CloudEvent wrapped in one. Candidates: `http-routes` (request) and `event-function` (event), one per file and kind, named by the first registered name.

## Links, visible and not

- Visible: the registered name in code and the same name after `--entry-point` / `--target` in scripts (`gcf-target` literals: pair them); `--trigger-topic` as a `topic` literal with `role: consumer`; `--trigger-bucket` as `gcs-bucket`.
- Invisible: **what sets an event function off, when the deploy command is not in the repository** (console, another repo's Terraform): the code alone cannot say whether a CloudEvent function listens to Pub/Sub, Storage or Firestore, though the handler's payload parsing is a hint; Python and Java targets, which are the function or class name itself; routing inside one HTTP function (often a whole Express or Flask app passed as the handler); Eventarc filters.

## Story skeleton

Publisher puts a message on a Pub/Sub topic -> Eventarc delivers a CloudEvent to the function deployed with `--trigger-topic` -> handler decodes `data.message.data` -> writes to Firestore/BigQuery/Storage or publishes to another topic -> the next function. HTTP path: request to the function URL -> handler -> store -> response.

## Traps

- One HTTP function answers every path and method: there are no `route` literals unless a web framework inside provides them.
- The same source folder is often deployed several times with different `--entry-point` values: separate runtime functions, one code unit.
- Firebase functions are a different SDK over the same platform: see the `firebase` pack.
