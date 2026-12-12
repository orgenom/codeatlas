# Field guide: Ruby on Rails

Assumes Rails 7.0 to 8.x with Zeitwerk autoloading. Written from memory of the conventions, not checked against current docs. The survey proposes; open the lines before relying on them.

## What the folders mean (the folder is the role)

- `app/models` records and business rules; `app/controllers` request handlers; `app/views` templates (`.erb`, `.jbuilder`); `app/jobs` background work; `app/mailers` email; `app/channels` WebSocket; `app/helpers` view functions; `app/services` and other `app/*` folders are plain objects the team added; `app/javascript` browser code.
- `config/application.rb` boots everything (`program`); `config/environments/*.rb` differ per deploy; `config/initializers/*.rb` run once at boot in name order; `lib/` is shared code and `lib/tasks/*.rake` are tasks.
- `db/schema.rb` (or `db/structure.sql`) is the current schema: each table is a `tables` finding. `db/migrate` is its history (one `migration` candidate, one `rails-migrations` unit). `config/database.yml` and `cable.yml` adapters are `datastore` runtime rows.
- The `rails-app` unit and the `ruby-app` unit at the same folder are **one entity**; so are a `rails-engine` and its `gem`. `detail` has the app module, `api_only`, file counts per `app/` folder, the queue adapter and how the front end is built (importmap, jsbundling, Turbo, Stimulus).

## Zeitwerk: why there are no requires

A constant is loaded from the file its name maps to: `Admin::UsersController` is `app/controllers/admin/users_controller.rb`, `OrderItem` is `app/models/order_item.rb`. Every `app/*` folder (and each `concerns` folder, and `lib/` if `config.autoload_lib` is set) is a root. The survey declares every such file by its constant's last segment, so `Order.find` in a controller is a reference to the model (`basis: name`). Two files with the same last segment (`UsersController` and `Admin::UsersController`) are both dropped: open them. A name inside a string or after `::` of another namespace can be a false match.

## Entry points

- `http-routes`: one per app, all of `config/routes.rb` and `config/routes/*.rb`. Each path is a `route` literal with nesting applied (`/admin/users/:id`); `mount` is a `route-prefix`. Routes refer to controller files; `resources :orders` means seven actions on `OrdersController`.
- `http-middleware`: `config.middleware.use`. `controller-filters`: `before_action` (inherited from `ApplicationController`: this is where authentication usually is).
- `queue-worker`: Active Job classes (`queue_as` is a `queue` literal). `socket-messages`: Action Cable channels (`stream_from` and class names are `channel` literals, paired with `subscriptions.create` in JavaScript). `schedule`: `config/recurring.yml`. `migration`, `task-pipeline`, `http-app` (`config.ru`).

## Links found by convention

Action -> view of the same name (`OrdersController#show` -> `app/views/orders/show.html.erb`), mailer method -> its view, `render "shared/form"` -> the partial `_form`, `layout "x"`, `belongs_to` / `has_many` -> the other model, `data-controller="cart"` -> `app/javascript/controllers/cart_controller.js`, `class:` in a schedule file -> the job.

## Links a regex cannot see

- A model's table (`Order` -> `orders`) and its columns: only `self.table_name` is written down. Callbacks (`after_commit`), validations, scopes, `accepts_nested_attributes_for`, STI and polymorphic associations.
- `render @orders`, `redirect_to order_path(...)` (route helpers come from route names), `respond_to`, implicit layout `application`, Turbo Stream broadcasts from models (`broadcasts_to`).
- `ActiveSupport::Notifications`, `Rails.application.config.x`, `delegate`, concerns' `included do` blocks, gems that add routes or middleware (Devise, Sidekiq::Web), and the default middleware stack.
- Credentials are never read. `ENV` names are `env` literals; secrets are not.

## Story skeleton

Request -> Rack middleware (`config.middleware`, plus defaults: session, cookies, CSRF) -> `config/routes.rb` -> controller `before_action` filters -> action -> model (query, validation, callbacks) -> database -> view / jbuilder / serializer -> response. Side path: `SomeJob.perform_later` -> queue adapter (Sidekiq, Solid Queue) -> worker process -> `perform` -> model -> mailer or broadcast.

## Traps

- Fat models and concerns hold the rules; controllers are thin. Do not make an entity per model, controller or migration: group by domain and name the central models.
- An engine's routes are relative to where the host mounts it (`route-prefix`).
- The dummy app in `test/dummy` or `spec/dummy` of an engine is a test fixture, not a deployable app.
