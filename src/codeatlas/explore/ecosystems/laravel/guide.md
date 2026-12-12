# Field guide: Laravel

Assumes Laravel 9 to 12. Laravel 11 moved middleware, exception and schedule setup into `bootstrap/app.php` and `routes/console.php`; before that they were in `app/Http/Kernel.php` and `app/Console/Kernel.php`. The `laravel-app` unit's `detail.structure` says which layout this is. Written from knowledge of these conventions, not checked against current docs.

## How an application is put together

- **`laravel-app` and the `php-project` at the same path are one entity.** Its detail lists route files, model names, and the queue connection.
- **`routes/`**: `web.php` (session, CSRF), `api.php` (served under `/api`, stateless), `console.php` (closure commands and, from 11, the schedule), `channels.php` (who may join a broadcast channel). Each is one `http-routes` candidate with a count. `route` literals are the path as written: add the `route-prefix` of enclosing groups.
- **`app/`** by convention: `Http/Controllers`, `Http/Middleware`, `Http/Requests` (validation and authorisation before the controller runs), `Models` (Eloquent), `Jobs`, `Events`, `Listeners`, `Mail`, `Notifications`, `Policies`, `Providers`, `Console/Commands`, `Livewire`, `View/Components`.
- **`config/*.php`** returns arrays read as `config('file.key')` (`config-key` literals); most values come from `env()`. **`database/migrations`** is the schema's history: one `migration` candidate and `tables` findings from `Schema::create` and model `$table` properties (a `DB::table("x")` call is a `table` literal with role consumer: a use).
- **Views**: Blade files in `resources/views` (`view('users.index')` is `users/index.blade.php`), `<x-name>` components, Livewire classes (server-driven UI over AJAX), or Inertia pages in `resources/js/Pages` rendered by Vue or React. The survey resolves all four.

## Entry points

- `http-app` `public/index.php`, then `http-middleware` (the global and group lists), then `http-routes`.
- `cli`: `artisan`, each `$signature`, each `Artisan::command`. `schedule` (timer): one system cron line runs `schedule:run`; `Schedule::command(...)` lines say what is due. Pair `artisan-command` literals to see which command a schedule runs.
- `queue-task` (event): classes that `implements ShouldQueue`. `event-listeners`: `app/Listeners`. `broadcast-channels`. `service-provider` (lifecycle). `migration` (pipeline).

## Links a regex cannot see

- **The container and facades.** `Cache::get()`, `app(Foo::class)`, `resolve()`, a type-hinted interface: which class answers is decided by `bind`/`singleton` calls in a service provider, or by auto-resolution. Read `app/Providers` before drawing a service.
- **Eloquent.** Tables are the plural snake_case of the model name unless `$table` says so. Relationships (`hasMany(Post::class)`) are seen as references between models; queries, scopes, observers, model events (`created`, `saved`) and `$casts` are not.
- **Events and queues.** `event(new OrderShipped)` reaches listeners through `EventServiceProvider::$listen` or, from 11, by discovery (the type hint of `handle()`). `SendMail::dispatch()` only writes to the queue named by `QUEUE_CONNECTION`: a separate `artisan queue:work` or Horizon process runs `handle()`, and that process is declared in deployment files.
- Route model binding, policies, middleware aliases (`'auth'`), package auto-discovery (`extra.laravel` in vendor packages), and anything behind a string alias.

## Story skeleton

Request -> `public/index.php` -> `bootstrap/app.php` -> providers boot -> global middleware -> route match -> route middleware (auth, throttle) -> form request validation -> controller -> model (Eloquent) -> database -> Blade view, Inertia page or JSON resource -> response. Side paths: controller -> `Job::dispatch()` -> queue store -> worker -> `handle()`; cron -> `schedule:run` -> command; `event()` -> listeners; broadcast event -> channel -> browser.

## Traps

- A `datastore` row from `config/database.php` or `.env.example` is the **default** connection. Production may set `DB_CONNECTION` differently: say so. `QUEUE_CONNECTION=database` or `sync` means no broker.
- Do not make an entity per model, migration or controller. Group by domain; name the few central ones.
- Fat controllers and fat models are both common. Business rules may also sit in `app/Services` or `app/Actions`, which are plain classes with no framework marker.
- Packages built for Laravel (they need `illuminate/support`, not `laravel/framework`) do not switch this pack on.
