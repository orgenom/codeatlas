# Field guide: Symfony

Assumes Symfony 5.4 to 7.x with the Flex layout (`src/`, `config/`, `templates/`, `migrations/`, `public/`, `bin/console`), PHP 8 attributes, Doctrine ORM 2/3 and Twig 3. Docblock annotations (`@Route`) are also matched. Written from knowledge of these conventions, not checked against current docs.

## How an application is put together

- **`symfony-app` and the `php-project` at the same path are one entity.** Its detail lists the bundles from `config/bundles.php` and the Doctrine entities.
- **`src/`** is one namespace (`App\`): `Controller`, `Entity` (Doctrine classes mapped to tables), `Repository` (queries), `Form`, `Command`, `Message` and `MessageHandler`, `EventSubscriber` / `EventListener`, `Security` (voters, authenticators), `Service` or domain folders. `src/Kernel.php` is nearly empty.
- **`config/`**: `services.yaml` (how classes become services), `packages/*.yaml` (one file per bundle: doctrine, security, messenger, framework), `routes.yaml` and `routes/` (usually only "import every controller's attributes"), `bundles.php`. `%env(X)%` is listed as an `env` literal.
- **`templates/`** holds Twig; `migrations/` holds Doctrine migrations (one `migration` candidate).

## Entry points

- `http-app` `public/index.php`; `http-routes`: one per controller file with `#[Route]`, one per YAML route file with paths. A class-level `#[Route('/admin')]` is a `route-prefix` for the methods under it.
- `cli`: `bin/console` and each `#[AsCommand]`. `schedule`: `#[AsPeriodicTask]` / `#[AsCronTask]`, fired by a `messenger:consume` worker.
- `message-listener`: `#[AsMessageHandler]`. `event-listeners`: `#[AsEventListener]` and `EventSubscriberInterface` classes.

## Links a regex cannot see

- **Autowiring.** `services.yaml` registers every class under `src/` as a service and injects by constructor type hint. A hint on a concrete class is seen as a reference; a hint on an **interface** is resolved by an alias, `bind:`, `#[AsAlias]`, `#[Autowire]` or a compiler pass, and only the interface is linked. Tagged services (`#[AutoconfigureTag]`, `!tagged_iterator`) are collected with no reference at all.
- **Messenger.** `$bus->dispatch(new SendMail(...))` links to the message class. The handler is found by the type of `__invoke()`'s argument. Whether it runs in the request or in a worker is decided by `routing:` in `config/packages/messenger.yaml` (transport names are `queue` literals) and the transport DSN in `.env`.
- **Doctrine.** Entity relations (`targetEntity: Order::class`) are seen. Repository queries, DQL strings, lifecycle callbacks and entity listeners are not.
- The security firewall and access rules (`config/packages/security.yaml`), kernel event subscribers that run on every request, param converters / `#[MapEntity]`, form types, and Twig extensions.

## Story skeleton

Request -> `public/index.php` -> `Kernel` -> `kernel.request` listeners (router, firewall, locale) -> controller chosen by `#[Route]` -> argument resolvers inject services and entities -> service -> repository -> Doctrine -> database -> Twig template or JSON -> `kernel.response` listeners -> response. Side paths: `MessageBus::dispatch` -> transport -> `messenger:consume` worker -> handler; scheduler -> message -> handler; `bin/console` -> command -> the same services.

## Traps

- The database is named by `DATABASE_URL` in `.env`; the datastore pack reports it when the URL is in a committed file. `.env` holds defaults and is usually committed, `.env.local` is not.
- Bundles in `bundles.php` are mostly vendor code: list them as dependencies, not as parts.
- Do not make an entity per controller or Doctrine entity. Group by domain; name the central ones.
- API Platform (`#[ApiResource]`) creates routes from entities with no controller and no `#[Route]`: check for it in the unit's `tech`.
