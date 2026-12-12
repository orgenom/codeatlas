# Field guide: Sinatra

Assumes Sinatra 3.x or 4.x. Written from memory, not checked against current docs.

## How it is put together

- **Classic style**: `require "sinatra"` and routes at the top level of one file; running the file starts the server. **Modular style**: `class App < Sinatra::Base`, started from `config.ru` with `run App`. Both are `http-app` candidates.
- **A route is a verb, a path and a block**: `get "/orders/:id" do ... end`. A file of them is one `http-routes` candidate; each string path is a `route` literal with its method. Regex routes are counted, not listed.
- `before` / `after` blocks are filters for every route of the app (or for a path pattern). `helpers do` adds methods the blocks can call. `set :x, value` and `configure :production do` are settings.
- `use Middleware` inside the class or in `config.ru` is Rack middleware, in order. `register Extension` adds routes or helpers from elsewhere.

## Links a regex cannot see

- Several modular apps combined in `config.ru` with `map "/api" do run Api end`, or `use OtherApp`: the prefix is in `config.ru`, not on the routes.
- Templates by symbol: `erb :index` is `views/index.erb` (the `views` folder beside the app file, unless `set :views`).
- `halt`, `pass` and `redirect` change the flow inside a block; route order decides which block wins.

## Story skeleton

Request -> Rack server -> `config.ru` -> `use` middleware -> app class -> `before` filters -> first matching route block -> helper / model -> `erb :view` or `json` -> `after` filters -> response.

## Traps

- Small apps keep everything in one file: do not invent layers that are not there.
- Sinatra is often mounted inside a larger Rack or Rails app (`mount App => "/x"`). Then its routes are relative to the mount.
