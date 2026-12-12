"""The php, laravel and symfony packs. The fixtures are small trees written inline."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest

from codeatlas.explore.survey import survey_source


def _survey(root: Path, files: dict[str, str], git: bool = False) -> dict[str, Any]:
    """Survey a tree written from ``files``. ``git`` makes it a checkout: outside one, the
    file listing leaves out every folder named ``bin``, which is where PHP keeps its programs."""
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    if git:
        if not shutil.which("git"):
            pytest.skip("git is not installed")
        subprocess.run(["git", "init", "-q", str(root)], check=True)
    return survey_source("s", root)


def _packs(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def _literals(result: dict[str, Any], kind: str) -> set[tuple[str, str]]:
    return {(x["value"], x["path"]) for x in _rows(result, kind)}


def _rows(result: dict[str, Any], kind: str) -> list[dict[str, Any]]:
    """Literals of a kind. Tables and collections a file defines are ``tables`` findings."""
    tables = [{**t, "value": t["name"]} for t in result.get("tables", []) if t["kind"] == kind]
    return [x for x in result["literals"] if x["kind"] == kind] + tables


def _unit(result: dict[str, Any], kind: str) -> dict[str, Any]:
    found = [u for u in result["units"] if u["kind"] == kind]
    assert len(found) == 1, [(u["kind"], u["path"]) for u in result["units"]]
    return found[0]


def _entries(result: dict[str, Any], what: str) -> dict[str, dict[str, Any]]:
    return {e["path"]: e for e in result["entry_points"] if e["what"] == what}


def _refs(result: dict[str, Any]) -> dict[tuple[str, str], list[Any]]:
    return {(r[0], r[1]): r for r in result["references"]}


LIBRARY = {
    "composer.json": json.dumps(
        {
            "name": "acme/billing",
            "type": "library",
            "require": {"php": "^8.2", "ext-json": "*", "psr/log": "^3.0", "acme/money": "*"},
            "require-dev": {"phpunit/phpunit": "^11"},
            "repositories": [
                {"type": "path", "url": "packages/*"},
                {"type": "vcs", "url": "https://example.com/x"},
            ],
            "autoload": {"psr-4": {"Acme\\Billing\\": "src/"}, "files": ["src/helpers.php"]},
            "autoload-dev": {"psr-4": {"Acme\\Billing\\Tests\\": "tests/"}},
            "bin": ["bin/billing"],
            "scripts": {
                "test": "phpunit",
                "lint": ["phpcs", "phpstan"],
                "post-install-cmd": "echo done",
            },
        },
        indent=4,
    ),
    "packages/money/composer.json": json.dumps(
        {"name": "acme/money", "autoload": {"psr-4": {"Acme\\Money\\": ""}}}, indent=4
    ),
    "packages/money/Money.php": "<?php\nnamespace Acme\\Money;\nfinal class Money {}\n",
    "bin/billing": "#!/usr/bin/env php\n<?php\nrequire __DIR__ . '/../src/bootstrap.php';\n",
    "src/bootstrap.php": "<?php\nrequire_once 'helpers.php';\nrequire $dynamic . '/x.php';\n",
    "src/helpers.php": "<?php\nfunction billing_env() { return getenv('BILLING_MODE') ?: $_ENV['BILLING_REGION']; }\n",
    "src/Invoice.php": (
        "<?php\n"
        "namespace Acme\\Billing;\n"
        "\n"
        "use Acme\\Money\\Money;\n"
        "use Acme\\Billing\\Tax\\{Calculator, Rate as TaxRate};\n"
        "use Psr\\Log\\LoggerInterface;\n"
        "use function array_map;\n"
        "\n"
        "class Invoice extends Document implements Payable\n"
        "{\n"
        "    use Tax\\Rounds;\n"
        "    public function __construct(private Calculator $calculator, private LoggerInterface $log) {}\n"
        "    public function lines(): array { return [new Line(), Line::empty()]; }\n"
        "    public function total(): Money { return \\Acme\\Billing\\Tax\\Calculator::sum($this); }\n"
        "    public function send($mailer) { $fn = function () use ($mailer) {}; }\n"
        "}\n"
    ),
    "src/Document.php": "<?php\nnamespace Acme\\Billing;\nabstract class Document {}\n",
    "src/Payable.php": "<?php\nnamespace Acme\\Billing;\ninterface Payable {}\n",
    "src/Line.php": "<?php\nnamespace Acme\\Billing;\nclass Line {}\n",
    "src/Tax/Calculator.php": "<?php\nnamespace Acme\\Billing\\Tax;\nclass Calculator {}\n",
    "src/Tax/Rate.php": "<?php\nnamespace Acme\\Billing\\Tax;\nclass Rate {}\n",
    "src/Tax/Rounds.php": "<?php\nnamespace Acme\\Billing\\Tax;\ntrait Rounds {}\n",
    "tests/InvoiceTest.php": "<?php\nnamespace Acme\\Billing\\Tests;\nuse Acme\\Billing\\Invoice;\nclass InvoiceTest {}\n",
    "templates/invoice.phtml": "<h1><?= $title ?></h1>\n",
    "vendor/psr/log/src/LoggerInterface.php": "<?php\nnamespace Psr\\Log;\ninterface LoggerInterface {}\n",
    "vendor/autoload.php": "<?php\n",
}


def test_php_is_off_without_composer(tmp_path: Path) -> None:
    result = _survey(
        tmp_path, {"index.php": "<?php\necho getenv('HOME');\n", "package.json": '{"name": "x"}'}
    )
    assert not {"php", "laravel", "symfony"} & _packs(result)
    assert not _literals(result, "env")


def test_composer_packages_are_units_with_links(tmp_path: Path) -> None:
    result = _survey(tmp_path, LIBRARY)
    assert "php" in _packs(result)
    assert not {"laravel", "symfony"} & _packs(result)
    units = {u["name"]: u for u in result["units"] if u["kind"] == "php-package"}
    assert set(units) == {"acme/billing", "acme/money"}
    billing = units["acme/billing"]
    assert billing["path"] == "." and billing["tech"] == ["php"]
    assert billing["detail"]["namespaces"] == {
        "Acme\\Billing\\": ["src"],
        "Acme\\Billing\\Tests\\": ["tests"],
    }
    assert billing["detail"]["php"] == "^8.2"
    assert billing["detail"]["path_repositories"] == ["packages/*"]
    assert billing["detail"]["composer_hooks"] == ["post-install-cmd"]
    deps = {(d["on"], d["kind"]) for d in result["dependencies"] if d["unit"] == "acme/billing"}
    assert deps == {("psr/log", "package"), ("acme/money", "project")}  # no php, ext-json, dev


def test_composer_bin_and_scripts_are_entries(tmp_path: Path) -> None:
    result = _survey(tmp_path, LIBRARY, git=True)
    cli = _entries(result, "cli")["bin/billing"]
    assert cli["trigger_kind"] == "person"
    scripts = {e["name"]: e for e in result["entry_points"] if e["what"] == "script"}
    assert set(scripts) == {"test", "lint"}  # the composer hook is not a task
    assert scripts["lint"]["trigger"] == "Someone runs `composer lint` (phpcs && phpstan)."
    assert (
        scripts["test"]["path"] == "composer.json" and scripts["test"]["trigger_kind"] == "person"
    )


def test_php_names_resolve_through_psr4(tmp_path: Path) -> None:
    refs = _refs(_survey(tmp_path, LIBRARY))
    invoice = "src/Invoice.php"
    assert refs[(invoice, "packages/money/Money.php")][3] == "path"  # use, across packages
    assert (invoice, "src/Tax/Rate.php") in refs  # grouped use with an alias
    assert (invoice, "src/Tax/Rounds.php") in refs  # trait, relative to the namespace
    for same_namespace in ("src/Document.php", "src/Payable.php", "src/Line.php"):
        assert (invoice, same_namespace) in refs  # no use line: only the namespace says where
    # The grouped use, and the fully qualified name in total(). The type hint is imported: not counted again.
    assert refs[(invoice, "src/Tax/Calculator.php")][4] == 2
    assert refs[(invoice, "src/Line.php")][4] == 2  # new Line() and Line::empty()
    assert ("tests/InvoiceTest.php", invoice) in refs  # autoload-dev
    assert not [key for key in refs if key[1].startswith("vendor/")]


def test_php_includes_of_literal_paths(tmp_path: Path) -> None:
    refs = _refs(_survey(tmp_path, LIBRARY, git=True))
    assert ("bin/billing", "src/bootstrap.php") in refs  # __DIR__ . '/../src/bootstrap.php'
    assert ("src/bootstrap.php", "src/helpers.php") in refs
    assert (
        len([key for key in refs if key[0] == "src/bootstrap.php"]) == 1
    )  # the variable path is left out


def test_php_literals_languages_and_ignores(tmp_path: Path) -> None:
    result = _survey(tmp_path, LIBRARY)
    assert _literals(result, "env") == {
        ("BILLING_MODE", "src/helpers.php"),
        ("BILLING_REGION", "src/helpers.php"),
    }
    assert all(x["role"] == "consumer" for x in result["literals"] if x["kind"] == "env")
    languages = {row["language"]: row for row in result["languages"]}
    assert languages["php-template"]["role"] == "markup" and languages["php"]["code"]
    assert not [f for f in result["files"] if f.startswith("vendor/")]
    assert any(d["path"].startswith("vendor") for d in result["ignored"])


LARAVEL = {
    "composer.json": json.dumps(
        {
            "name": "acme/shop",
            "type": "project",
            "require": {
                "php": "^8.2",
                "laravel/framework": "^11.0",
                "inertiajs/inertia-laravel": "^1.0",
                "livewire/livewire": "^3.0",
            },
            "autoload": {"psr-4": {"App\\": "app/", "Database\\Seeders\\": "database/seeders/"}},
            "scripts": {"post-autoload-dump": ["@php artisan package:discover --ansi"]},
        },
        indent=4,
    ),
    "artisan": "#!/usr/bin/env php\n<?php\nrequire __DIR__.'/vendor/autoload.php';\n$app = require_once __DIR__.'/bootstrap/app.php';\n",
    "public/index.php": "<?php\nrequire __DIR__.'/../vendor/autoload.php';\n(require_once __DIR__.'/../bootstrap/app.php')->handleRequest(Request::capture());\n",
    "bootstrap/app.php": (
        "<?php\n"
        "use App\\Http\\Middleware\\EnsureTenant;\n"
        "use Illuminate\\Foundation\\Application;\n"
        "return Application::configure(basePath: dirname(__DIR__))\n"
        "    ->withRouting(web: __DIR__.'/../routes/web.php', api: __DIR__.'/../routes/api.php', commands: __DIR__.'/../routes/console.php')\n"
        "    ->withMiddleware(function (Middleware $middleware) {\n"
        "        $middleware->append(EnsureTenant::class);\n"
        "    })->create();\n"
    ),
    "bootstrap/providers.php": "<?php\nreturn [\n    App\\Providers\\AppServiceProvider::class,\n];\n",
    "bootstrap/cache/packages.php": "<?php return [];\n",
    "storage/framework/views/abc.php": "<?php echo 'compiled';\n",
    "routes/web.php": (
        "<?php\n"
        "use App\\Http\\Controllers\\OrderController;\n"
        "use Illuminate\\Support\\Facades\\Route;\n"
        "\n"
        "Route::get('/', fn () => view('welcome'));\n"
        "Route::get('/orders/{order}', [OrderController::class, 'show'])->name('orders.show');\n"
        "Route::middleware('auth')->post('/orders', [OrderController::class, 'store']);\n"
        "Route::prefix('admin')->group(function () {\n"
        "    Route::resource('products', 'ProductController');\n"
        "    Route::match(['get', 'post'], '/reports', 'ReportController@index');\n"
        "});\n"
        "Route::view('/about', 'pages.about');\n"
    ),
    "routes/api.php": "<?php\nuse Illuminate\\Support\\Facades\\Route;\nRoute::apiResource('orders', \\App\\Http\\Controllers\\OrderController::class);\n",
    "routes/console.php": (
        "<?php\n"
        "use Illuminate\\Support\\Facades\\Artisan;\n"
        "use Illuminate\\Support\\Facades\\Schedule;\n"
        "Artisan::command('inspire', function () { $this->comment('hi'); });\n"
        "Schedule::command('orders:prune --days=30')->daily();\n"
        "Schedule::job(new \\App\\Jobs\\SendInvoice)->cron('0 3 * * *');\n"
    ),
    "routes/channels.php": "<?php\nBroadcast::channel('orders.{orderId}', function ($user, $orderId) { return true; });\n",
    "app/Providers/AppServiceProvider.php": (
        "<?php\nnamespace App\\Providers;\nuse Illuminate\\Support\\ServiceProvider;\n"
        "class AppServiceProvider extends ServiceProvider\n{\n    public function boot(): void {}\n}\n"
    ),
    "app/Http/Middleware/EnsureTenant.php": "<?php\nnamespace App\\Http\\Middleware;\nclass EnsureTenant {}\n",
    "app/Http/Controllers/Controller.php": "<?php\nnamespace App\\Http\\Controllers;\nabstract class Controller {}\n",
    "app/Http/Controllers/OrderController.php": (
        "<?php\n"
        "namespace App\\Http\\Controllers;\n"
        "use App\\Jobs\\SendInvoice;\n"
        "use App\\Models\\Order;\n"
        "use Inertia\\Inertia;\n"
        "class OrderController extends Controller\n"
        "{\n"
        "    public function show(Order $order) { return Inertia::render('Orders/Show', ['order' => $order]); }\n"
        "    public function store() {\n"
        "        SendInvoice::dispatch()->onQueue('invoices');\n"
        "        return view('orders.created', ['name' => config('app.name')]);\n"
        "    }\n"
        "}\n"
    ),
    "app/Http/Controllers/ProductController.php": "<?php\nnamespace App\\Http\\Controllers;\nclass ProductController extends Controller {}\n",
    "app/Http/Controllers/ReportController.php": "<?php\nnamespace App\\Http\\Controllers;\nclass ReportController extends Controller {}\n",
    "app/Models/Order.php": (
        "<?php\nnamespace App\\Models;\nuse Illuminate\\Database\\Eloquent\\Model;\n"
        "class Order extends Model\n{\n    protected $table = 'shop_orders';\n"
        "    public function customer() { return $this->belongsTo(Customer::class); }\n}\n"
    ),
    "app/Models/Customer.php": (
        "<?php\nnamespace App\\Models;\nuse Illuminate\\Foundation\\Auth\\User as Authenticatable;\n"
        "class Customer extends Authenticatable\n{\n    public function orders() { return $this->hasMany(Order::class); }\n}\n"
    ),
    "app/Jobs/SendInvoice.php": (
        "<?php\nnamespace App\\Jobs;\nuse Illuminate\\Contracts\\Queue\\ShouldQueue;\n"
        "class SendInvoice implements ShouldQueue\n{\n    public function handle(): void {}\n}\n"
    ),
    "app/Events/OrderShipped.php": (
        "<?php\nnamespace App\\Events;\nclass OrderShipped\n{\n"
        "    public function broadcastOn() { return new PrivateChannel('orders.'.$this->id); }\n}\n"
    ),
    "app/Listeners/NotifyCustomer.php": (
        "<?php\nnamespace App\\Listeners;\nuse App\\Events\\OrderShipped;\n"
        "class NotifyCustomer\n{\n    public function handle(OrderShipped $event): void {}\n}\n"
    ),
    "app/Listeners/UpdateStock.php": "<?php\nnamespace App\\Listeners;\nclass UpdateStock {}\n",
    "app/Console/Commands/PruneOrders.php": (
        "<?php\nnamespace App\\Console\\Commands;\nuse Illuminate\\Console\\Command;\n"
        "class PruneOrders extends Command\n{\n    protected $signature = 'orders:prune {--days=30}';\n}\n"
    ),
    "app/Livewire/Cart/MiniCart.php": "<?php\nnamespace App\\Livewire\\Cart;\nclass MiniCart {}\n",
    "config/database.php": "<?php\nreturn [\n    'default' => env('DB_CONNECTION', 'sqlite'),\n    'connections' => ['pgsql' => ['driver' => 'pgsql', 'host' => env('DB_HOST', '127.0.0.1')]],\n];\n",
    "config/queue.php": "<?php\nreturn [\n    'default' => env('QUEUE_CONNECTION', 'database'),\n];\n",
    ".env.example": "APP_NAME=Shop\nDB_CONNECTION=pgsql\nQUEUE_CONNECTION=redis\n",
    "database/migrations/2024_01_01_000000_create_orders_table.php": (
        "<?php\nreturn new class extends Migration {\n"
        "    public function up(): void { Schema::create('shop_orders', function (Blueprint $table) { $table->id(); }); }\n"
        "    public function down(): void { Schema::dropIfExists('shop_orders'); }\n};\n"
    ),
    "database/migrations/2024_02_01_000000_create_customers_table.php": (
        "<?php\nreturn new class extends Migration {\n    public function up(): void { Schema::create('customers', function (Blueprint $table) {}); }\n};\n"
    ),
    "resources/views/welcome.blade.php": "@extends('layouts.app')\n<x-alert type=\"info\" />\n<livewire:cart.mini-cart />\n",
    "resources/views/layouts/app.blade.php": "<html>@include('partials.nav')</html>\n",
    "resources/views/partials/nav.blade.php": "<nav></nav>\n",
    "resources/views/pages/about.blade.php": "<p>About</p>\n",
    "resources/views/orders/created.blade.php": "<p>Created</p>\n",
    "resources/views/components/alert.blade.php": "<div></div>\n",
    "resources/js/Pages/Orders/Show.vue": "<template><div /></template>\n",
}


def test_laravel_is_on_by_the_dependency_line_only(tmp_path: Path) -> None:
    assert {"laravel", "php"} <= _packs(_survey(tmp_path / "app", LARAVEL))
    package = {
        "composer.json": '{"name": "acme/laravel-addon", "require": {"illuminate/support": "^11.0"}}',
        "artisan": "<?php\n",
        "routes/web.php": "<?php\nRoute::get('/x', fn () => 1);\n",
    }
    result = _survey(tmp_path / "addon", package)
    assert "php" in _packs(result) and "laravel" not in _packs(result)
    assert not _entries(result, "http-routes") and not _literals(result, "route")


def test_laravel_unit_is_beside_the_project_with_facts(tmp_path: Path) -> None:
    result = _survey(tmp_path, LARAVEL)
    assert _unit(result, "php-project")["tech"] == ["php", "laravel", "livewire", "inertia"]
    app = _unit(result, "laravel-app")
    assert app["name"] == "acme/shop" and app["path"] == "."
    assert app["tech"] == ["php", "laravel", "livewire", "inertia"]
    detail = app["detail"]
    assert detail["framework"] == "^11.0" and detail["structure"].startswith("bootstrap/app.php")
    assert detail["route_files"] == ["api.php", "channels.php", "console.php", "web.php"]
    assert detail["models"] == ["Customer", "Order"] and detail["model_count"] == 2
    assert detail["queue_connection"] == "redis"  # .env.example wins over the config fallback
    assert not [e for e in result["entry_points"] if e["what"] == "script"]  # only a composer hook


def test_laravel_entry_points(tmp_path: Path) -> None:
    result = _survey(tmp_path, LARAVEL)
    assert _entries(result, "http-app")["public/index.php"]["trigger_kind"] == "request"
    routes = _entries(result, "http-routes")
    assert set(routes) == {"routes/web.php", "routes/api.php"}
    assert (
        routes["routes/web.php"]["count"] == 6
        and routes["routes/web.php"]["trigger_kind"] == "request"
    )
    cli = {(e["name"], e["path"]) for e in result["entry_points"] if e["what"] == "cli"}
    assert cli == {
        ("artisan", "artisan"),
        ("inspire", "routes/console.php"),
        ("orders:prune", "app/Console/Commands/PruneOrders.php"),
    }
    schedule = _entries(result, "schedule")["routes/console.php"]
    assert schedule["count"] == 2 and schedule["trigger_kind"] == "timer"
    assert _entries(result, "http-middleware")["bootstrap/app.php"]["trigger_kind"] == "request"
    assert (
        _entries(result, "service-provider")["app/Providers/AppServiceProvider.php"]["name"]
        == "AppServiceProvider"
    )
    job = _entries(result, "queue-task")["app/Jobs/SendInvoice.php"]
    assert job["name"] == "SendInvoice" and job["trigger_kind"] == "event"
    listeners = _entries(result, "event-listeners")["app/Listeners/NotifyCustomer.php"]
    assert listeners["count"] == 2 and listeners["trigger_kind"] == "event"
    assert (
        _entries(result, "broadcast-channels")["routes/channels.php"]["trigger_kind"] == "request"
    )
    migrations = [e for e in result["entry_points"] if e["what"] == "migration"]
    assert (
        len(migrations) == 1
        and migrations[0]["count"] == 2
        and migrations[0]["trigger_kind"] == "pipeline"
    )
    assert _unit(result, "laravel-migrations")["path"] == "database/migrations"


def test_laravel_references(tmp_path: Path) -> None:
    refs = _refs(_survey(tmp_path, LARAVEL))
    controller = "app/Http/Controllers/OrderController.php"
    assert refs[("routes/web.php", controller)][3] == "path"  # [OrderController::class, 'show']
    assert ("routes/api.php", controller) in refs  # \App\...\OrderController::class
    assert (
        "routes/web.php",
        "app/Http/Controllers/ProductController.php",
    ) in refs  # resource string
    assert (
        "routes/web.php",
        "app/Http/Controllers/ReportController.php",
    ) in refs  # 'ReportController@index'
    assert ("routes/web.php", "resources/views/welcome.blade.php") in refs
    assert (
        "routes/web.php",
        "resources/views/pages/about.blade.php",
    ) in refs  # Route::view, second argument
    assert (controller, "app/Http/Controllers/Controller.php") in refs
    assert (controller, "app/Models/Order.php") in refs and (
        controller,
        "app/Jobs/SendInvoice.php",
    ) in refs
    assert (controller, "resources/js/Pages/Orders/Show.vue") in refs
    assert (controller, "resources/views/orders/created.blade.php") in refs
    assert ("app/Models/Order.php", "app/Models/Customer.php") in refs  # belongsTo(Customer::class)
    assert ("app/Models/Customer.php", "app/Models/Order.php") in refs
    assert ("routes/console.php", "app/Jobs/SendInvoice.php") in refs
    assert ("bootstrap/providers.php", "app/Providers/AppServiceProvider.php") in refs
    assert ("bootstrap/app.php", "app/Http/Middleware/EnsureTenant.php") in refs
    assert ("public/index.php", "bootstrap/app.php") in refs and (
        "artisan",
        "bootstrap/app.php",
    ) in refs
    assert ("app/Listeners/NotifyCustomer.php", "app/Events/OrderShipped.php") in refs
    welcome = "resources/views/welcome.blade.php"
    assert (welcome, "resources/views/layouts/app.blade.php") in refs
    assert (welcome, "resources/views/components/alert.blade.php") in refs
    assert (welcome, "app/Livewire/Cart/MiniCart.php") in refs
    assert (
        "resources/views/layouts/app.blade.php",
        "resources/views/partials/nav.blade.php",
    ) in refs


def test_laravel_literals(tmp_path: Path) -> None:
    result = _survey(tmp_path, LARAVEL)
    web, api = "routes/web.php", "routes/api.php"
    assert _literals(result, "route") == {
        ("/", web), ("/orders/{order}", web), ("/orders", web), ("products", web), ("/reports", web),
        ("/about", web), ("orders", api),
    }  # fmt: skip
    methods = {
        (x["value"], x["detail"]["method"]) for x in result["literals"] if x["kind"] == "route"
    }
    assert {("/orders", "post"), ("products", "resource"), ("/reports", "match")} <= methods
    assert _literals(result, "route-prefix") == {("admin", web)}
    migrations = "database/migrations/"
    assert _literals(result, "table") == {
        ("shop_orders", "app/Models/Order.php"),
        ("shop_orders", migrations + "2024_01_01_000000_create_orders_table.php"),
        ("customers", migrations + "2024_02_01_000000_create_customers_table.php"),
    }
    assert _literals(result, "queue") == {("invoices", "app/Http/Controllers/OrderController.php")}
    assert _literals(result, "channel") == {
        ("orders.{orderId}", "routes/channels.php"),
        ("orders.", "app/Events/OrderShipped.php"),
    }
    assert _literals(result, "artisan-command") == {
        ("inspire", "routes/console.php"),
        ("orders:prune", "routes/console.php"),
        ("orders:prune", "app/Console/Commands/PruneOrders.php"),
    }
    assert _literals(result, "config-key") == {
        ("app.name", "app/Http/Controllers/OrderController.php")
    }
    env = [(x["value"], x["path"]) for x in result["literals"] if x["kind"] == "env"]
    assert sorted(env) == [
        ("DB_CONNECTION", "config/database.php"),
        ("DB_HOST", "config/database.php"),
        ("QUEUE_CONNECTION", "config/queue.php"),
    ]  # fmt: skip  (a list: each read is reported once, not once per pack)


def test_laravel_stores_and_ignores(tmp_path: Path) -> None:
    result = _survey(tmp_path / "app", LARAVEL)
    stores = [r for r in result["runtime"] if r["kind"] == "datastore"]
    assert [(r["name"], r["path"], r["line"]) for r in stores] == [
        ("postgresql", ".env.example", 2)
    ]
    assert stores[0]["detail"] == {
        "engine": "postgresql",
        "connection": "pgsql",
        "proof": ".env.example DB_CONNECTION",
    }
    brokers = [r for r in result["runtime"] if r["kind"] == "broker"]
    assert [(b["name"], b["path"]) for b in brokers] == [("redis", ".env.example")]
    without = {k: v for k, v in LARAVEL.items() if k != ".env.example"}
    fallback = _survey(tmp_path / "fallback", without)
    stores = [r for r in fallback["runtime"] if r["kind"] == "datastore"]
    assert [(r["name"], r["path"], r["line"]) for r in stores] == [
        ("sqlite", "config/database.php", 3)
    ]
    assert not [r for r in fallback["runtime"] if r["kind"] == "broker"]  # `database` is no broker
    assert _unit(fallback, "laravel-app")["detail"]["queue_connection"] == "database"
    assert not [
        f for f in result["files"] if f.startswith(("storage/framework", "bootstrap/cache"))
    ]
    languages = {row["language"]: row for row in result["languages"]}
    assert languages["blade"]["files"] == 6 and languages["blade"]["role"] == "markup"


def test_laravel_before_11_uses_the_kernels(tmp_path: Path) -> None:
    files = {
        "composer.json": '{"name": "acme/old", "type": "project", "require": {"laravel/framework": "^9.0"}, "autoload": {"psr-4": {"App\\\\": "app/"}}}',
        "app/Http/Kernel.php": (
            "<?php\nnamespace App\\Http;\nclass Kernel extends HttpKernel\n{\n"
            "    protected $middleware = [\n        \\App\\Http\\Middleware\\TrustProxies::class,\n    ];\n"
            "    protected $middlewareGroups = ['web' => []];\n}\n"
        ),
        "app/Http/Middleware/TrustProxies.php": "<?php\nnamespace App\\Http\\Middleware;\nclass TrustProxies {}\n",
        "app/Console/Kernel.php": (
            "<?php\nnamespace App\\Console;\nclass Kernel extends ConsoleKernel\n{\n"
            "    protected function schedule(Schedule $schedule)\n    {\n"
            "        $schedule->command('reports:send')->weekly();\n    }\n}\n"
        ),
        "app/Models/Report.php": "<?php\nnamespace App\\Models;\nclass Report extends Model\n{\n    protected $middleware = 'not a kernel';\n}\n",
    }
    result = _survey(tmp_path, files)
    assert _unit(result, "laravel-app")["detail"]["structure"].startswith("app/Http/Kernel.php")
    middleware = _entries(result, "http-middleware")
    assert (
        set(middleware) == {"app/Http/Kernel.php"}
        and middleware["app/Http/Kernel.php"]["count"] == 2
    )
    assert set(_entries(result, "schedule")) == {"app/Console/Kernel.php"}
    assert ("app/Http/Kernel.php", "app/Http/Middleware/TrustProxies.php") in _refs(result)
    assert not [r for r in result["runtime"] if r["kind"] in ("datastore", "broker")]


SYMFONY = {
    "composer.json": json.dumps(
        {
            "name": "acme/desk",
            "type": "project",
            "require": {
                "php": ">=8.2",
                "symfony/framework-bundle": "7.1.*",
                "doctrine/orm": "^3.0",
                "symfony/messenger": "7.1.*",
            },
            "autoload": {"psr-4": {"App\\": "src/"}},
        },
        indent=4,
    ),
    "bin/console": "#!/usr/bin/env php\n<?php\nrequire_once dirname(__DIR__).'/vendor/autoload_runtime.php';\n",
    "public/index.php": "<?php\nuse App\\Kernel;\nreturn fn (array $context) => new Kernel($context['APP_ENV'], (bool) $context['APP_DEBUG']);\n",
    "src/Kernel.php": "<?php\nnamespace App;\nclass Kernel extends BaseKernel {}\n",
    "config/bundles.php": (
        "<?php\nreturn [\n    Symfony\\Bundle\\FrameworkBundle\\FrameworkBundle::class => ['all' => true],\n"
        "    Doctrine\\Bundle\\DoctrineBundle\\DoctrineBundle::class => ['all' => true],\n];\n"
    ),
    "config/routes.yaml": (
        "controllers:\n    resource:\n        path: ../src/Controller/\n        namespace: App\\Controller\n    type: attribute\n"
        "health:\n    path: /healthz\n    controller: App\\Controller\\HealthController::check\n"
    ),
    "config/services.yaml": (
        "parameters:\n    mail.from: '%env(MAIL_FROM)%'\n"
        "services:\n    _defaults:\n        autowire: true\n"
        "    App\\:\n        resource: '../src/'\n"
        "    App\\Service\\Mailer:\n        arguments: ['%env(resolve:MAILER_DSN)%']\n"
    ),
    "config/packages/messenger.yaml": (
        "framework:\n    messenger:\n        transports:\n            async: '%env(MESSENGER_TRANSPORT_DSN)%'\n"
        "        routing:\n            'App\\Message\\SendTicketMail': async\n"
    ),
    "var/cache/dev/App_KernelDevDebugContainer.php": "<?php\n",
    "src/Controller/TicketController.php": (
        "<?php\n"
        "namespace App\\Controller;\n"
        "use App\\Entity\\Ticket;\n"
        "use App\\Message\\SendTicketMail;\n"
        "use Symfony\\Component\\Routing\\Attribute\\Route;\n"
        "#[Route('/tickets')]\n"
        "class TicketController extends AbstractController\n"
        "{\n"
        "    #[Route('/{id}', name: 'ticket_show', methods: ['GET'])]\n"
        "    public function show(Ticket $ticket): Response { return $this->render('ticket/show.html.twig'); }\n"
        "    #[Route(path: '/new', methods: ['POST'])]\n"
        "    public function create(MessageBusInterface $bus): Response { $bus->dispatch(new SendTicketMail()); }\n"
        "}\n"
    ),
    "src/Controller/HealthController.php": "<?php\nnamespace App\\Controller;\nclass HealthController {}\n",
    "src/Entity/Ticket.php": (
        "<?php\nnamespace App\\Entity;\nuse Doctrine\\ORM\\Mapping as ORM;\n"
        "#[ORM\\Entity(repositoryClass: TicketRepository::class)]\n#[ORM\\Table(name: 'tickets')]\n"
        "class Ticket\n{\n    #[ORM\\ManyToOne(targetEntity: Agent::class)]\n    private $agent;\n}\n"
    ),
    "src/Entity/Agent.php": "<?php\nnamespace App\\Entity;\nuse Doctrine\\ORM\\Mapping as ORM;\n#[ORM\\Entity]\nclass Agent {}\n",
    "src/Service/Mailer.php": "<?php\nnamespace App\\Service;\nclass Mailer {}\n",
    "src/Message/SendTicketMail.php": "<?php\nnamespace App\\Message;\nclass SendTicketMail {}\n",
    "src/MessageHandler/SendTicketMailHandler.php": (
        "<?php\nnamespace App\\MessageHandler;\nuse App\\Message\\SendTicketMail;\nuse App\\Service\\Mailer;\n"
        "#[AsMessageHandler]\nfinal class SendTicketMailHandler\n{\n"
        "    public function __construct(private Mailer $mailer) {}\n    public function __invoke(SendTicketMail $message): void {}\n}\n"
    ),
    "src/Command/CloseStaleCommand.php": (
        "<?php\nnamespace App\\Command;\n#[AsCommand(name: 'app:close-stale', description: 'Close old tickets')]\n"
        "class CloseStaleCommand extends Command {}\n"
    ),
    "src/EventSubscriber/LocaleSubscriber.php": "<?php\nnamespace App\\EventSubscriber;\nclass LocaleSubscriber implements EventSubscriberInterface {}\n",
    "src/Scheduler/Nightly.php": "<?php\nnamespace App\\Scheduler;\n#[AsCronTask('0 2 * * *')]\nclass Nightly {}\n",
    "migrations/Version20240101120000.php": "<?php\nfinal class Version20240101120000 extends AbstractMigration {}\n",
    "migrations/Version20240301120000.php": "<?php\nfinal class Version20240301120000 extends AbstractMigration {}\n",
    "templates/base.html.twig": "<html>{% block body %}{% endblock %}</html>\n",
    "templates/ticket/show.html.twig": "{% extends 'base.html.twig' %}\n{{ include('ticket/_row.html.twig') }}\n",
    "templates/ticket/_row.html.twig": "<tr></tr>\n",
}


def test_symfony_is_on_by_the_framework_bundle_only(tmp_path: Path) -> None:
    result = _survey(tmp_path / "app", SYMFONY)
    assert {"symfony", "php"} <= _packs(result) and "laravel" not in _packs(result)
    tool = {
        "composer.json": '{"name": "acme/tool", "require": {"symfony/console": "^7.0"}}',
        "src/Run.php": "<?php\n#[AsCommand(name: 'run')]\nclass Run {}\n",
    }
    result = _survey(tmp_path / "tool", tool)
    assert "symfony" not in _packs(result) and not _entries(result, "cli")


def test_symfony_unit_and_entry_points(tmp_path: Path) -> None:
    result = _survey(tmp_path, SYMFONY, git=True)
    app = _unit(result, "symfony-app")
    assert app["tech"] == ["php", "symfony", "doctrine", "messenger"]
    assert app["detail"]["bundles"] == ["FrameworkBundle", "DoctrineBundle"]
    assert app["detail"]["entities"] == ["Agent", "Ticket"] and app["detail"]["entity_count"] == 2
    routes = _entries(result, "http-routes")
    assert set(routes) == {"src/Controller/TicketController.php", "config/routes.yaml"}
    assert routes["src/Controller/TicketController.php"]["count"] == 3
    cli = {(e["name"], e["path"]) for e in result["entry_points"] if e["what"] == "cli"}
    assert cli == {
        ("bin/console", "bin/console"),
        ("app:close-stale", "src/Command/CloseStaleCommand.php"),
    }
    handler = _entries(result, "message-listener")["src/MessageHandler/SendTicketMailHandler.php"]
    assert handler["trigger_kind"] == "event"
    assert set(_entries(result, "event-listeners")) == {"src/EventSubscriber/LocaleSubscriber.php"}
    assert _entries(result, "schedule")["src/Scheduler/Nightly.php"]["trigger_kind"] == "timer"
    assert _entries(result, "http-app")["public/index.php"]["trigger_kind"] == "request"
    migrations = [e for e in result["entry_points"] if e["what"] == "migration"]
    assert len(migrations) == 1 and migrations[0]["count"] == 2
    assert _unit(result, "doctrine-migrations")["detail"]["first"] == "Version20240101120000.php"


def test_symfony_references(tmp_path: Path) -> None:
    refs = _refs(_survey(tmp_path, SYMFONY))
    controller = "src/Controller/TicketController.php"
    assert ("config/routes.yaml", controller) in refs  # the imported folder
    assert (
        "config/routes.yaml",
        "src/Controller/HealthController.php",
    ) in refs  # folder, and controller:
    assert (
        "config/services.yaml",
        "src/Service/Mailer.php",
    ) in refs  # a service id that is a class
    assert [key[1] for key in refs if key[0] == "config/services.yaml"] == [
        "src/Service/Mailer.php"
    ]
    assert (controller, "src/Entity/Ticket.php") in refs and (
        controller,
        "src/Message/SendTicketMail.php",
    ) in refs
    assert (controller, "templates/ticket/show.html.twig") in refs
    assert ("templates/ticket/show.html.twig", "templates/base.html.twig") in refs
    assert ("templates/ticket/show.html.twig", "templates/ticket/_row.html.twig") in refs
    assert ("src/Entity/Ticket.php", "src/Entity/Agent.php") in refs  # targetEntity: Agent::class
    handler = "src/MessageHandler/SendTicketMailHandler.php"
    assert (handler, "src/Service/Mailer.php") in refs  # constructor injection is a type hint
    assert ("public/index.php", "src/Kernel.php") in refs


def test_symfony_literals_and_ignores(tmp_path: Path) -> None:
    result = _survey(tmp_path, SYMFONY)
    controller = "src/Controller/TicketController.php"
    assert _literals(result, "route-prefix") == {("/tickets", controller)}
    assert _literals(result, "route") == {
        ("/{id}", controller),
        ("/new", controller),
        ("/healthz", "config/routes.yaml"),
    }
    assert _literals(result, "table") == {("tickets", "src/Entity/Ticket.php")}
    assert _literals(result, "env") == {
        ("MAIL_FROM", "config/services.yaml"),
        ("MAILER_DSN", "config/services.yaml"),
        ("MESSENGER_TRANSPORT_DSN", "config/packages/messenger.yaml"),
    }
    assert _literals(result, "queue") == {("async", "config/packages/messenger.yaml")}
    assert not [f for f in result["files"] if f.startswith("var/cache")]
    assert {row["language"]: row["role"] for row in result["languages"]}["twig"] == "markup"
