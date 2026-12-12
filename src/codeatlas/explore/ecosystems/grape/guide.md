# Field guide: Grape

Assumes Grape 1.x or 2.x. Written from memory, not checked against current docs.

## How it is put together

- **An API is a class extending `Grape::API`** (one `http-routes` candidate per class file). Endpoints are verb blocks: `get :status do`, `post do`, `get ":id" do`.
- **Paths are built from nesting**: `prefix :api`, `version "v1", using: :path`, then `resource :orders do` / `namespace` / `route_param :id do`, then the endpoint's own segment. The survey lists each endpoint segment as a `route` literal and each prefix or resource as a `route-prefix`; the full path is the chain, which you assemble by reading the block.
- **APIs compose with `mount`**: a root API mounts versioned or per-resource APIs, and the root is mounted in `config.ru` (`run API`) or in Rails routes (`mount API => "/"`).
- `params do ... end` before an endpoint declares and validates its input. `helpers do` adds methods. `before` / `after` are filters. `rescue_from` maps errors to responses. `present x, with: Entity` shapes the output (grape-entity).

## Links a regex cannot see

- `mount Other::API` names a constant, not a file. In Rails it resolves by name; elsewhere follow the requires.
- `version` with `using: :header` puts the version in the `Accept` header, not in the path.
- Entities and helpers modules included by name; authentication done in a `before` block or by middleware (`use`, `auth`).

## Story skeleton

Request -> Rack / Rails router -> mounted root API -> version and prefix match -> `before` filters -> `params` validation -> endpoint block -> model or service -> `present` with an entity -> formatter (JSON) -> response.

## Traps

- A bare `get do` serves the path of the blocks around it: it has no literal of its own.
- With Rails present, Grape classes usually live in `app/api` and are autoloaded.
