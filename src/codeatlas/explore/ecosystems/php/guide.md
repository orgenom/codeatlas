# Field guide: PHP with Composer

Assumes PHP 8.x, Composer 2 and PSR-4 autoloading. Written from knowledge of these conventions, not checked against current docs. The survey proposes; open the lines before relying on them.

## How a PHP code base is put together

- **`composer.json` is the build unit.** `"type": "project"` is an application (`php-project`); anything else is a package others install (`php-package`, the real type is in `detail.type`). `require` is listed as dependencies; one that lives in this source (a `repositories` entry of type `path`, or another composer.json here) is a `project` link. `require-dev` is left out.
- **`autoload.psr-4` is the map from names to files.** `"App\\": "src/"` means class `App\Billing\Invoice` is `src/Billing/Invoice.php`. The unit's `detail.namespaces` shows the map. Nothing is imported by path: a class is loaded the first time its name is used.
- **`.php` is code. `.blade.php`, `.twig` and `.phtml` are templates** (role `markup`), rendered by code that names them in a string.
- `vendor/` (installed packages) and framework caches are ignored and reported.

## Where execution starts

- `http-app`: `public/index.php`, the front controller. The web server (nginx + PHP-FPM, Apache, FrankenPHP) sends **every** request to it. PHP starts from nothing on each request: there is no long-lived process unless a worker, Octane, Swoole or RoadRunner is in use.
- `cli`: `artisan`, `bin/console`, and programs under Composer's `bin`. Workers and cron jobs are these programs with arguments, named in deployment files (supervisor, systemd, crontab, a Dockerfile), not in PHP.
- `script`: Composer `scripts` someone runs (`composer test`). Hooks Composer runs itself (`post-install-cmd`) are in the unit's `detail.composer_hooks`.

## Links

- Seen, basis `path`: `use Vendor\Pkg\Class;` (groups and aliases too), `\Full\Name` written in place, and bare names resolved as PHP does it against the file's namespace: `new Foo(`, `Foo::`, a type hint `Foo $x`, `extends`, `implements`. Type hints matter: constructor injection is written as nothing else. Also `require`/`include` of a literal path.
- Not seen: class names in strings or built at run time (`new $class`, `app($name)`, `call_user_func`), container lookups, magic methods (`__call`, `__get`), `autoload.files` and `classmap` entries, PSR-0, includes built from variables, and anything in `vendor/`.
- A reference to a class is not a call. Open the line before drawing a runtime arrow.

## Story skeleton

Request -> web server -> `public/index.php` -> `vendor/autoload.php` -> framework kernel or router -> middleware -> controller or handler -> service -> model or repository -> database -> template or JSON -> response. Beside it: cron or a person -> console program -> command -> the same services; a queue worker -> job handler.

## Traps

- One composer.json per deployable is usual, but a monorepo may hold `packages/*` linked by `path` repositories. Those are separate units even though one process loads them all.
- `env('X')` and `getenv('X')` are listed as `env` literals. Values come from `.env`, which is not committed: read `.env.example` for the list of what must be set.
- A framework pack (laravel, symfony) adds a second unit at the same path as the `php-project`. They are one entity: merge them.
- Tests live under `tests/` with their own PSR-4 prefix in `autoload-dev`. Leave them out of the story.
