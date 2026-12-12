# Field guide: OpenAPI

Assumes OpenAPI 3.0/3.1 and Swagger 2.0 documents in JSON or block-style YAML, and the current config formats of openapi-generator, orval, openapi-typescript, @hey-api/openapi-ts, NSwag, Kiota, datamodel-code-generator and oapi-codegen.

## What the files mean

- **The document is the contract of an HTTP API**: `paths` are the routes, each method under a path is an operation, `operationId` is the name generated clients give it, `servers` (2.0: `host` + `basePath`) say where it is deployed. The survey makes each document an `openapi-document` unit and lists `route`, `operation-id` and `openapi-server` literals.
- **Three roles surround it, usually in different codebases.** The *publisher* implements the routes. A *generator* turns the document into code. The *consumer* calls the generated or hand-written client. Find all three before drawing a link.
- **Who generates is in a file**: a `codegen:<tool>` dependency from the folder with the config (or the script, make rule, `go:generate` line, `<OpenApiReference>`) to the document. When the target is a URL or a path outside the source, the contract lives in another codebase: that is the cross-codebase link, written down.
- **Generated code is a `generated-code` unit** (detail: `by`, `from`, `absent` when the output is not checked in, `only_files` when the folder also holds hand-written files). Tag those entities `generated`, describe them in one line and do not trace flows through their internals.

## Where execution starts

Not in the document. The publisher's route handlers are the entry points, and they come from the language packs (`http-routes`). The `api-operations` candidate (one per document, with the operation count) says "this surface exists": match its routes to handlers.

## Links, and the ones a script cannot see

- Visible: `$ref` between split files; generator config to document; the literals.
- Invisible: **who implements the document.** Nothing in it names the server code. Code-first servers (FastAPI, ASP.NET with Swashbuckle or NSwag, NestJS, springdoc) produce the document at run time or at build, so no file may exist at all; a checked-in document with `written_by` in its unit detail was exported by such a tool. Hand-written clients are tied to the contract only by route strings. Base URLs come from environment, not from `servers`.

## Story skeleton

caller -> generated client method (named by `operationId`) -> HTTP request to `openapi-server` + route -> publisher's middleware -> route handler -> store or other service -> response shaped by the document's schema -> client returns a typed object.

## Traps

- The pack is on when a YAML or JSON file has a top-level `openapi:` or `swagger:` version key, whatever the file is called, or when a generator config (orval, openapi-generator, NSwag, Kiota, Redocly) is present.
- Path templates differ by framework: `/users/{id}` in the document is `/users/:id`, `/users/<int:id>` or `{id:int}` in code. Pair by shape, not by string.
- Several documents may describe one API (versions, a bundled copy next to split sources, a vendored copy of another team's contract). A vendored copy means *consumer*, not publisher.
- Literals are per path, not per method. A document over 512 KB is listed and not read. YAML flow style, anchors and merge keys are not understood, and a JSON document whose version key is not near the top is missed.
