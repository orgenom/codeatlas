# Field guide: Hanami

Assumes Hanami 2.x (app and slices, dry-system container). Hanami 1.x apps (`apps/web`) are laid out differently and are not covered. Written from memory, not checked against current docs.

## How it is put together

- **`config/app.rb`** defines `class App < Hanami::App` (`program`): settings, middleware and providers hang off it. `config/settings.rb` declares typed settings read from `ENV`.
- **`config/routes.rb`** is the only routing file (`http-routes`): `get "/books/:id", to: "books.show"`. The `to:` string is a container key, and by convention `app/actions/books/show.rb` (class `Actions::Books::Show`). The survey resolves it to that file and lists each path as a `route` literal.
- **One class per action**, with a `handle(request, response)` method. Views are `app/views/books/show.rb` with templates in `app/templates`; persistence is ROM-based: `app/relations`, `app/repos`, `app/structs`.
- **Slices** (`slices/admin/...`) are modules of the app with their own actions and container, mounted with `slice :admin, at: "/admin" do` (a `route-prefix` literal).
- **Providers** (`config/providers/*.rb`) register outside things (database, mailer) in the container.

## Links a regex cannot see

- **Dependency injection**: `include Deps["repos.book_repo"]` gives an action its collaborators by container key. The key maps to a file by the same convention (`app/repos/book_repo.rb`), with no require and no constant at the call site.
- Auto-registration of every class under `app/` and each slice; slice imports and exports.
- Action -> view pairing by name, and `before` / `after` callbacks on actions.

## Story skeleton

Request -> Rack middleware (`config.middleware.use`) -> router -> slice (if mounted) -> action `handle` -> params validation -> injected repo or operation -> ROM relation -> database -> view and template or `response.format = :json` -> response.

## Traps

- Container keys look like method chains but are strings: search for the string when tracing.
- Inside a `slice` block the route path is a suffix of the slice's `at:` prefix.
