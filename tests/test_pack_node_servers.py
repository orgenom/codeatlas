"""The Node backend packs: express, fastify, hono, nestjs, node_jobs and their shared base."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.survey import survey_source

FRAMEWORK_PACKS = {"express", "fastify", "hono", "node_jobs"}
NODE_PACKS = FRAMEWORK_PACKS | {"nestjs", "node_server", "js_literals"}


def _survey(root: Path, files: dict[str, str]) -> dict[str, Any]:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return survey_source("s", root)


def _entries(result: dict[str, Any]) -> dict[tuple[str, str], dict[str, Any]]:
    return {(e["what"], e["path"]): e for e in result["entry_points"]}


def _literals(result: dict[str, Any], kind: str) -> set[tuple[str, str]]:
    return {(x["value"], x["path"]) for x in result["literals"] if x["kind"] == kind}


def _refs(result: dict[str, Any]) -> dict[tuple[str, str], int]:
    return {(r[0], r[1]): r[4] for r in result["references"]}


EXPRESS = {
    "package.json": '{"name": "shop-api", "scripts": {"start": "node src/server.js"},\n'
    ' "dependencies": {\n  "express": "^4.19.2",\n  "axios": "^1.7.0"\n }}',
    "src/server.js": (
        "const app = require('./app');\n"
        "const port = process.env.PORT || 3000;\n"
        "app.listen(port, () => console.log(process.env['LOG_LEVEL']));\n"
    ),
    "src/app.js": (
        "const express = require('express');\n"
        "const cors = require('cors');\n"
        "const users = require('./routes/users');\n"
        "const { ordersRouter } = require('./routes/orders');\n"
        "const errors = require('./middleware/errors');\n"
        "const app = express();\n"
        "app.use(cors());\n"
        "app.use(express.json());\n"
        "app.use('/users', users);\n"
        "app.use('/api/orders', ordersRouter);\n"
        "app.get('/health', (req, res) => res.send('ok'));\n"
        "app.use(errors);\n"
        "module.exports = app;\n"
    ),
    "src/routes/users.js": (
        "const { Router } = require('express');\n"
        "const router = Router();\n"
        "router.get('/', list);\n"
        "router.get('/:id', show);\n"
        "router.post('/', create);\n"
        "module.exports = router;\n"
    ),
    "src/routes/orders.js": (
        "const express = require('express');\n"
        "const axios = require('axios');\n"
        "const ordersRouter = express.Router();\n"
        "ordersRouter.route('/:id').get(show).delete(remove);\n"
        "const stock = () => axios.get('/stock/levels');\n"
        "module.exports = { ordersRouter };\n"
    ),
    "src/middleware/errors.js": (
        "module.exports = function (err, req, res, next) {\n  res.status(500).end();\n};\n"
    ),
    "src/routes/users.test.js": (
        "const app = require('../app');\nconst fake = express();\napp.get('/only-in-a-test', x);\n"
    ),
}

# A browser package: it calls `.get("/x")` and `.use(...)` too, and none of it is a server.
FRONTEND = {
    "package.json": '{"name": "site", "dependencies": {"axios": "1", "vue": "3"}}',
    "src/main.js": (
        "import { createApp } from 'vue';\n"
        "import router from './router';\n"
        "const app = createApp({});\n"
        "app.use(router);\n"
        "app.get('/not-a-route', x);\n"
        "const key = process.env.API_KEY;\n"
        "const queue = new Queue('not-a-queue');\n"
        "const worker = new Worker('./worker.js');\n"
    ),
    "src/router.js": "export default {};\n",
}


def test_express_app_routers_mounts_and_literals(tmp_path: Path) -> None:
    result = _survey(tmp_path, EXPRESS)
    names = {e["name"] for e in result["ecosystems"]}
    assert names & (NODE_PACKS | {"node"}) == {"express", "node", "node_server", "js_literals"}
    entries = _entries(result)
    assert entries[("http-app", "src/app.js")]["name"] == "app"
    assert entries[("http-app", "src/app.js")]["trigger_kind"] == "lifecycle"
    assert entries[("http-start", "src/server.js")]["trigger_kind"] == "lifecycle"
    assert entries[("error-handler", "src/middleware/errors.js")]["trigger_kind"] == "event"
    # Many routes in a file are one candidate with a count.
    routes = entries[("http-routes", "src/routes/users.js")]
    assert (routes["count"], routes["trigger_kind"], routes["line"]) == (3, "request", 3)
    assert entries[("http-routes", "src/routes/orders.js")]["count"] == 1, (
        "axios.get is not a route"
    )
    assert not [what for what, path in entries if path == "src/routes/users.test.js"], (
        "tests are not the program"
    )
    assert _literals(result, "route") == {
        ("/health", "src/app.js"),
        ("/", "src/routes/users.js"),
        ("/:id", "src/routes/users.js"),
        ("/:id", "src/routes/orders.js"),
    }
    assert _literals(result, "route-prefix") == {
        ("/users", "src/app.js"),
        ("/api/orders", "src/app.js"),
    }
    methods = {
        (x["value"], x["detail"]["method"]) for x in result["literals"] if x["kind"] == "route"
    }
    assert methods == {
        ("/health", "get"),
        ("/", "get"),
        ("/", "post"),
        ("/:id", "get"),
        ("/:id", "route"),
    }
    assert _literals(result, "env") == {("PORT", "src/server.js"), ("LOG_LEVEL", "src/server.js")}
    # Imported and mounted counts twice: once for the require, once for `app.use`.
    refs = _refs(result)
    assert refs[("src/app.js", "src/routes/users.js")] == 2
    assert refs[("src/app.js", "src/routes/orders.js")] == 2
    assert refs[("src/app.js", "src/middleware/errors.js")] == 2
    assert refs[("src/server.js", "src/app.js")] == 1


def test_framework_packs_are_off_without_the_dependency(tmp_path: Path) -> None:
    result = _survey(tmp_path, FRONTEND)
    assert not NODE_PACKS & {e["name"] for e in result["ecosystems"]}
    # The fixture is a Vue app: the vue pack's own mount is the only way in.
    assert {e["what"] for e in result["entry_points"]} <= {"spa-mount"}
    assert result["literals"] == [] and result["runtime"] == []
    assert _refs(result) == {("src/main.js", "src/router.js"): 1}, "`app.use` is not a mount here"
    assert [u["kind"] for u in result["units"]] == ["node-package"]


def test_a_script_named_like_a_library_switches_nothing_on(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "package.json": '{"name": "x", "scripts": {"cron": "node cron.js", "express": "echo"},\n'
        ' "dependencies": {"express-validator": "7", "@types/express": "4"}}',
        "cron.js": "app.get('/x', y);\n",
    })  # fmt: skip
    assert not NODE_PACKS & {e["name"] for e in result["ecosystems"]}
    assert {e["what"] for e in result["entry_points"]} == {"script"}


def test_a_dependency_covers_only_its_own_package(tmp_path: Path) -> None:
    files = {f"api/{name}": text for name, text in EXPRESS.items()}
    files |= {f"web/{name}": text for name, text in FRONTEND.items()}
    result = _survey(tmp_path, files)
    assert {
        e["path"].split("/")[0]
        for e in result["entry_points"]
        if e["what"] not in ("script", "spa-mount")
    } == {"api"}
    assert {path.split("/")[0] for _, path in _literals(result, "route")} == {"api"}
    assert _refs(result)[("web/src/main.js", "web/src/router.js")] == 1, "not a mount"
    # Environment names are js_literals rows. Once a pack needs them they are read in every
    # JS file of the source: the browser package's `process.env.API_KEY` is a name too.
    assert _literals(result, "env") == {
        ("PORT", "api/src/server.js"),
        ("LOG_LEVEL", "api/src/server.js"),
        ("API_KEY", "web/src/main.js"),
    }


def test_two_frameworks_in_one_source_say_each_thing_once(tmp_path: Path) -> None:
    files = {f"api/{name}": text for name, text in EXPRESS.items()}
    files |= {f"svc/{name}": text for name, text in FASTIFY.items()}
    result = _survey(tmp_path, files)
    assert {"express", "fastify"} <= {e["name"] for e in result["ecosystems"]}
    seen = [(e["what"], e["path"]) for e in result["entry_points"]]
    assert len(seen) == len(set(seen))
    assert [path for what, path in seen if what == "http-start"] == [
        "api/src/server.js",
        "svc/src/server.ts",
    ]
    literals = [(x["kind"], x["value"], x["path"], x["line"]) for x in result["literals"]]
    assert len(literals) == len(set(literals))
    refs = _refs(result)
    assert refs[("api/src/app.js", "api/src/routes/users.js")] == 2
    assert refs[("svc/src/server.ts", "svc/src/routes/users.ts")] == 2


FASTIFY = {
    "package.json": '{"name": "svc", "type": "module", "dependencies": {"fastify": "^5.0.0"}}',
    "src/server.ts": (
        "import Fastify from 'fastify';\n"
        "import userRoutes from './routes/users.js';\n"
        "import auth from './plugins/auth.js';\n"
        "const app = Fastify({ logger: true });\n"
        "app.register(auth);\n"
        "app.register(userRoutes, { prefix: '/users' });\n"
        "app.addHook('onClose', async () => {});\n"
        "app.setErrorHandler((error, request, reply) => reply.status(500).send());\n"
        "await app.listen({ port: Number(process.env.PORT) });\n"
    ),
    "src/routes/users.ts": (
        "import type { FastifyInstance } from 'fastify';\n"
        "export default async function users(fastify: FastifyInstance) {\n"
        "  fastify.get('/', async () => []);\n"
        "  fastify.post('/', { schema }, async () => ({}));\n"
        "  fastify.route({\n"
        "    method: 'GET',\n"
        "    url: '/:id',\n"
        "    handler: async () => ({}),\n"
        "  });\n"
        "}\n"
    ),
    "src/plugins/auth.ts": (
        "import fp from 'fastify-plugin';\n"
        "export default fp(async (fastify) => {\n"
        "  fastify.decorate('authenticate', async () => {});\n"
        "  fastify.addHook('onRequest', async (request) => {});\n"
        "  fastify.addHook('preHandler', async (request) => {});\n"
        "});\n"
    ),
}


def test_fastify_instance_plugins_routes_and_hooks(tmp_path: Path) -> None:
    result = _survey(tmp_path, FASTIFY)
    entries = _entries(result)
    assert entries[("http-app", "src/server.ts")]["name"] == "app"
    assert entries[("http-start", "src/server.ts")]["trigger_kind"] == "lifecycle"
    assert entries[("error-handler", "src/server.ts")]["trigger_kind"] == "event"
    assert entries[("server-hooks", "src/server.ts")]["trigger_kind"] == "lifecycle"
    routes = entries[("http-routes", "src/routes/users.ts")]
    assert (routes["count"], routes["trigger_kind"]) == (3, "request")
    hooks = entries[("request-hooks", "src/plugins/auth.ts")]
    assert (hooks["count"], hooks["trigger_kind"]) == (2, "request")
    assert not [e for e in result["entry_points"] if e["what"] == "http-routes"][1:]
    assert _literals(result, "route") == {
        ("/", "src/routes/users.ts"),
        ("/:id", "src/routes/users.ts"),
    }
    assert _literals(result, "route-prefix") == {("/users", "src/server.ts")}
    assert _literals(result, "env") == {("PORT", "src/server.ts")}
    refs = _refs(result)
    assert refs[("src/server.ts", "src/routes/users.ts")] == 2, "imported, then registered"
    assert refs[("src/server.ts", "src/plugins/auth.ts")] == 2


HONO = {
    "package.json": '{"name": "edge", "dependencies": {"hono": "^4.6.0",\n'
    ' "@hono/node-server": "^1.13.0"}}',
    "src/index.ts": (
        "import { serve } from '@hono/node-server';\n"
        "import { Hono } from 'hono';\n"
        "import { books } from './routes/books';\n"
        "const app = new Hono().basePath('/api');\n"
        "app.route('/books', books);\n"
        "app.get('/health', (c) => c.text(c.env.BUILD_ID));\n"
        "app.onError((err, c) => c.text('failed', 500));\n"
        "serve({ fetch: app.fetch, port: 3000 });\n"
    ),
    "src/routes/books.ts": (
        "import { Hono } from 'hono';\n"
        "export const books = new Hono()\n"
        "  .get('/', (c) => c.json([]))\n"
        "  .post('/', (c) => c.json({}, 201))\n"
        "  .get('/:id', (c) => c.json({}));\n"
    ),
    "src/worker.ts": (
        "import { Hono } from 'hono';\n"
        "const app = new Hono<{ Bindings: Env }>();\n"
        "app.get('/edge', (c) => c.text('hi'));\n"
        "export default app;\n"
    ),
    "functions/api.ts": (
        "import { handle } from 'hono/aws-lambda';\n"
        "import app from '../src/worker';\n"
        "export const handler = handle(app);\n"
    ),
    "src/util.ts": "export const cache = new Map();\ncache.get('/not-a-route');\n",
}


def test_hono_apps_mounts_and_runtime_adapters(tmp_path: Path) -> None:
    result = _survey(tmp_path, HONO)
    entries = _entries(result)
    assert entries[("http-app", "src/index.ts")]["name"] == "app"
    assert entries[("http-app", "src/routes/books.ts")]["name"] == "books"
    assert entries[("http-routes", "src/routes/books.ts")]["count"] == 3, "a chain of verbs"
    assert entries[("http-routes", "src/index.ts")]["trigger_kind"] == "request"
    start = entries[("http-start", "src/index.ts")]
    assert (start["name"], start["trigger_kind"]) == ("@hono/node-server", "lifecycle")
    assert entries[("fetch-handler", "src/worker.ts")]["trigger_kind"] == "request"
    assert ("fetch-handler", "src/index.ts") not in entries, "served by Node: one start, not two"
    function = entries[("serverless-handler", "functions/api.ts")]
    assert (function["name"], function["trigger_kind"]) == ("aws-lambda", "request")
    assert entries[("error-handler", "src/index.ts")]["trigger_kind"] == "event"
    assert not [e for e in result["entry_points"] if e["path"] == "src/util.ts"]
    assert _literals(result, "route") == {
        ("/health", "src/index.ts"),
        ("/", "src/routes/books.ts"),
        ("/:id", "src/routes/books.ts"),
        ("/edge", "src/worker.ts"),
    }
    assert _literals(result, "route-prefix") == {
        ("/api", "src/index.ts"),
        ("/books", "src/index.ts"),
    }
    assert _literals(result, "env") == {("BUILD_ID", "src/index.ts")}  # c.env: the runtime's
    assert _refs(result)[("src/index.ts", "src/routes/books.ts")] == 2, "imported, then mounted"


JOBS = {
    "package.json": '{"name": "mailer", "dependencies": {\n  "bullmq": "^5.12.0",\n'
    '  "node-cron": "^3.0.3"\n}}',
    "src/queues.ts": (
        "import { Queue } from 'bullmq';\n"
        "export const EMAILS = 'emails';\n"
        "export const emails = new Queue(EMAILS, { connection });\n"
        "export const reports = new Queue<ReportJob>('reports', { connection });\n"
        "export const seen = new Set<string>();\n"
        "await emails.add('welcome', { to });\n"
        "seen.add('not-a-job');\n"
        "await reports.add('nightly', {}, { repeat: { pattern: '0 3 * * *' } });\n"
    ),
    "src/worker.ts": (
        "import { Worker } from 'bullmq';\n"
        "import { Worker as Thread } from 'node:worker_threads';\n"
        "const worker = new Worker('emails', async (job) => send(job.data), { connection });\n"
        "const resize = new Thread('./resize.js');\n"
        "worker.on('failed', (job, err) => log(process.env.SENTRY_DSN));\n"
    ),
    "src/cron.ts": (
        "import cron from 'node-cron';\n"
        "cron.schedule('*/5 * * * *', () => sweep());\n"
        "cron.schedule('0 0 * * *', () => rotate());\n"
    ),
    "legacy/package.json": '{"name": "legacy", "dependencies": {"bull": "^4.16.0"}}',
    "legacy/jobs.js": (
        "const Bull = require('bull');\n"
        "const thumbs = new Bull('thumbnails', process.env.REDIS_URL);\n"
        "thumbs.process(async (job) => render(job.data));\n"
        "thumbs.add({ id: 1 });\n"
    ),
}


def test_queues_workers_and_schedules(tmp_path: Path) -> None:
    result = _survey(tmp_path, JOBS)
    entries = _entries(result)
    worker = entries[("queue-worker", "src/worker.ts")]
    assert (worker["name"], worker["trigger_kind"], worker["count"]) == ("emails", "event", 1)
    assert entries[("queue-worker", "legacy/jobs.js")]["trigger_kind"] == "event"
    schedule = entries[("schedule", "src/cron.ts")]
    assert (schedule["name"], schedule["trigger_kind"], schedule["count"]) == (
        "*/5 * * * *",
        "timer",
        2,
    )
    assert entries[("schedule", "src/queues.ts")]["trigger_kind"] == "timer", "a repeatable job"
    assert ("queue-worker", "src/queues.ts") not in entries, "a producer starts nothing"
    # The same name at the producer and at the worker is what pairs them.
    assert _literals(result, "queue") == {
        ("emails", "src/queues.ts"),  # through the constant EMAILS
        ("reports", "src/queues.ts"),
        ("emails", "src/worker.ts"),
        ("thumbnails", "legacy/jobs.js"),
    }
    roles = {(x["value"], x["path"], x["role"]) for x in result["literals"] if x["kind"] == "queue"}
    assert ("emails", "src/queues.ts", "producer") in roles
    assert ("emails", "src/worker.ts", "consumer") in roles
    assert _literals(result, "job") == {("welcome", "src/queues.ts"), ("nightly", "src/queues.ts")}
    assert _literals(result, "env") == {
        ("SENTRY_DSN", "src/worker.ts"),
        ("REDIS_URL", "legacy/jobs.js"),
    }
    stores = {
        (r["kind"], r["name"], r["path"], r["detail"]["needed_by"]) for r in result["runtime"]
    }
    assert stores == {
        ("datastore", "redis", "package.json", "bullmq"),
        ("datastore", "redis", "legacy/package.json", "bull"),
    }
    assert next(r["line"] for r in result["runtime"] if r["path"] == "package.json") == 2


NEST = {
    "nest-cli.json": '{"collection": "@nestjs/schematics", "sourceRoot": "src"}',
    "package.json": '{"name": "orders", "dependencies": {"@nestjs/core": "^10.4.0",\n'
    ' "@nestjs/common": "^10.4.0"}}',
    "src/main.ts": (
        "import { NestFactory } from '@nestjs/core';\n"
        "import { AppModule } from './app.module';\n"
        "async function bootstrap() {\n"
        "  const app = await NestFactory.create(AppModule);\n"
        "  await app.listen(process.env.PORT ?? 3000);\n"
        "}\n"
        "bootstrap();\n"
    ),
    "src/app.module.ts": (
        "import { Module } from '@nestjs/common';\n"
        "import { APP_GUARD } from '@nestjs/core';\n"
        "import { OrdersModule } from './orders/orders.module';\n"
        "import { RolesGuard } from './roles.guard';\n"
        "@Module({\n"
        "  imports: [\n"
        "    ConfigModule.forRoot({ isGlobal: true }),\n"
        "    BullModule.registerQueue({ name: 'invoices' }),\n"
        "    forwardRef(() => OrdersModule),\n"
        "  ],\n"
        "  providers: [{ provide: APP_GUARD, useClass: RolesGuard }],\n"
        "})\n"
        "export class AppModule {}\n"
    ),
    "src/roles.guard.ts": (
        "import { CanActivate, Injectable } from '@nestjs/common';\n"
        "@Injectable()\n"
        "export class RolesGuard implements CanActivate {\n  canActivate() { return true; }\n}\n"
    ),
    "src/orders/orders.module.ts": (
        "import { Module } from '@nestjs/common';\n"
        "import { OrdersController } from './orders.controller';\n"
        "import { OrdersService } from './orders.service';\n"
        "import { OrdersGateway } from './orders.gateway';\n"
        "@Module({ controllers: [OrdersController],"
        " providers: [OrdersService, OrdersGateway], exports: [OrdersService] })\n"
        "export class OrdersModule {}\n"
    ),
    "src/orders/orders.controller.ts": (
        "import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';\n"
        "import { OrdersService } from './orders.service';\n"
        "@Controller('orders')\n"
        "@UseGuards(RolesGuard)\n"
        "export class OrdersController {\n"
        "  constructor(private readonly orders: OrdersService) {}\n"
        "  @Get()\n"
        "  list(@Query('page') page: number) { return this.orders.list(); }\n"
        "  @Get(':id')\n"
        "  one() {}\n"
        "  @Post()\n"
        "  create() {}\n"
        "  @MessagePattern({ cmd: 'order.total' })\n"
        "  total() {}\n"
        "  @EventPattern('order.paid')\n"
        "  paid() {}\n"
        "}\n"
    ),
    "src/orders/orders.service.ts": (
        "import { Injectable } from '@nestjs/common';\n"
        "@Injectable()\n"
        "export class OrdersService {\n"
        "  constructor(@InjectQueue('invoices') private queue: Queue,"
        " private config: ConfigService) {}\n"
        "  list() { return this.config.get<string>('DATABASE_URL')"
        " + this.config.get('database.host'); }\n"
        "  @Cron('0 2 * * *')\n"
        "  purge() {}\n"
        "  @Interval(60000)\n"
        "  poll() {}\n"
        "}\n"
    ),
    "src/orders/orders.gateway.ts": (
        "@WebSocketGateway()\n"
        "export class OrdersGateway {\n"
        "  @SubscribeMessage('order:watch')\n"
        "  watch() {}\n"
        "}\n"
    ),
    "src/orders/invoices.processor.ts": (
        "@Processor('invoices')\n"
        "export class InvoicesProcessor extends WorkerHost {\n  async process() {}\n}\n"
    ),
}


def test_nestjs_modules_controllers_and_handlers(tmp_path: Path) -> None:
    result = _survey(tmp_path, NEST)
    names = {e["name"] for e in result["ecosystems"]}
    assert names & (NODE_PACKS | {"node"}) == {"nestjs", "node", "js_literals"}
    units = {(u["kind"], u["name"]): u for u in result["units"]}
    # One entity: the Nest application is the Node package beside nest-cli.json.
    app = units[("node-package", "orders")]
    assert (app["path"], app["tech"]) == (".", ["javascript", "typescript", "nestjs"])
    assert app["detail"] == {"also": ["nestjs-app"], "source_root": "src", "entry": "src/main.ts"}
    orders = units[("nestjs-module", "OrdersModule")]
    assert (orders["path"], orders["manifest"]) == ("src/orders", "src/orders/orders.module.ts")
    assert orders["detail"] == {
        "controllers": ["OrdersController"],
        "providers": ["OrdersService", "OrdersGateway"],
        "exports": ["OrdersService"],
    }
    # A provider registered under a token (a global guard) keeps both names.
    assert units[("nestjs-module", "AppModule")]["detail"] == {
        "providers": ["APP_GUARD: RolesGuard"]
    }
    imports = {
        (d["unit"], d["on"], d["line"])
        for d in result["dependencies"]
        if d["kind"] == "nestjs-import"
    }
    assert imports == {
        ("AppModule", "ConfigModule", 5),
        ("AppModule", "BullModule", 5),
        ("AppModule", "OrdersModule", 5),
    }
    entries = _entries(result)
    boot = entries[("nestjs-bootstrap", "src/main.ts")]
    assert (boot["name"], boot["trigger_kind"], boot["line"]) == ("create", "lifecycle", 4)
    routes = entries[("http-routes", "src/orders/orders.controller.ts")]
    assert (routes["count"], routes["trigger_kind"]) == (3, "request")
    assert ("graphql-resolvers", "src/orders/orders.controller.ts") not in entries, (
        "@Query inside a parameter list is the REST decorator"
    )
    messages = entries[("message-handlers", "src/orders/orders.controller.ts")]
    assert (messages["count"], messages["trigger_kind"]) == (2, "event")
    timers = entries[("schedule", "src/orders/orders.service.ts")]
    assert (timers["count"], timers["trigger_kind"]) == (2, "timer")
    assert entries[("socket-messages", "src/orders/orders.gateway.ts")]["trigger_kind"] == "event"
    assert entries[("queue-worker", "src/orders/invoices.processor.ts")]["trigger_kind"] == "event"
    assert _literals(result, "route-prefix") == {("orders", "src/orders/orders.controller.ts")}
    assert _literals(result, "route") == {(":id", "src/orders/orders.controller.ts")}
    assert next(x for x in result["literals"] if x["kind"] == "route")["detail"] == {
        "method": "Get"
    }
    assert _literals(result, "nestjs-message-pattern") == {
        ("order.total", "src/orders/orders.controller.ts"),
        ("order.paid", "src/orders/orders.controller.ts"),
    }
    assert _literals(result, "nestjs-socket-message") == {
        ("order:watch", "src/orders/orders.gateway.ts")
    }
    roles = {(x["path"], x["role"]) for x in result["literals"] if x["kind"] == "queue"}
    assert roles == {
        ("src/app.module.ts", None),
        ("src/orders/orders.service.ts", "producer"),
        ("src/orders/invoices.processor.ts", "consumer"),
    }
    assert _literals(result, "queue") == {
        ("invoices", "src/app.module.ts"),
        ("invoices", "src/orders/orders.service.ts"),
        ("invoices", "src/orders/invoices.processor.ts"),
    }
    assert _literals(result, "env") == {
        ("PORT", "src/main.ts"),
        ("DATABASE_URL", "src/orders/orders.service.ts"),
    }
    # The module graph is already in the imports the node pack reads.
    refs = _refs(result)
    assert ("src/app.module.ts", "src/orders/orders.module.ts") in refs
    assert ("src/orders/orders.module.ts", "src/orders/orders.controller.ts") in refs


def test_nestjs_monorepo_projects_are_units(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "nest-cli.json": (
            '{"monorepo": true, "root": "apps/api", "sourceRoot": "apps/api/src", "projects": {\n'
            ' "api": {"type": "application", "root": "apps/api", "entryFile": "main",'
            ' "sourceRoot": "apps/api/src"},\n'
            ' "billing": {"type": "application", "root": "apps/billing", "entryFile": "worker",'
            ' "sourceRoot": "apps/billing/src"},\n'
            ' "common": {"type": "library", "root": "libs/common",'
            ' "sourceRoot": "libs/common/src"}}}'
        ),
        "package.json": '{"name": "platform", "dependencies": {"@nestjs/core": "^10.4.0"}}',
        "apps/api/src/main.ts": "const app = await NestFactory.create(ApiModule);\n",
        "apps/billing/src/worker.ts": (
            "const app = await NestFactory.createMicroservice(BillingModule, {});\n"
        ),
        "libs/common/src/index.ts": "export const x = 1;\n",
    })  # fmt: skip
    units = {
        (u["kind"], u["name"], u["path"]) for u in result["units"] if u["kind"] != "node-package"
    }
    assert units == {
        ("nestjs-app", "api", "apps/api"),
        ("nestjs-app", "billing", "apps/billing"),
        ("nestjs-library", "common", "libs/common"),
    }
    details = {u["name"]: u["detail"] for u in result["units"] if u["kind"].startswith("nestjs-")}
    assert details["billing"] == {
        "source_root": "apps/billing/src",
        "entry": "apps/billing/src/worker.ts",
    }
    assert details["common"] == {"source_root": "libs/common/src"}
    names = {(e["what"], e["name"], e["path"]) for e in result["entry_points"]}
    assert ("nestjs-bootstrap", "create", "apps/api/src/main.ts") in names
    assert ("nestjs-bootstrap", "createMicroservice", "apps/billing/src/worker.ts") in names


def test_nestjs_is_on_by_the_dependency_alone_and_off_without_it(tmp_path: Path) -> None:
    files = {name: text for name, text in NEST.items() if name != "nest-cli.json"}
    result = _survey(tmp_path / "by-hand", files)
    assert "nestjs" in {e["name"] for e in result["ecosystems"]}
    kinds = {u["kind"] for u in result["units"]}
    assert kinds == {"node-package", "nestjs-module"}, "no nest-cli.json: no application unit"
    assert ("http-routes", "src/orders/orders.controller.ts") in _entries(result)

    files["package.json"] = '{"name": "orders", "dependencies": {"type-graphql": "2"}}'
    result = _survey(tmp_path / "other", files)
    assert "nestjs" not in {e["name"] for e in result["ecosystems"]}
    assert not [u for u in result["units"] if u["kind"].startswith("nestjs-")]
    assert not [
        e for e in result["entry_points"] if e["what"] in ("nestjs-bootstrap", "http-routes")
    ]


def test_nestjs_module_in_a_string_is_not_a_unit(tmp_path: Path) -> None:
    """nestjs/nest's own error messages quote `@Module(` and go on with "class that ..."."""
    files = {name: text for name, text in NEST.items() if name != "nest-cli.json"}
    files["src/errors.ts"] = (
        "export const hint = `\n"
        "  @Module({\n"
        "    imports: [ /* the Module containing ${name} */ ]\n"
        "  })\n"
        "\n"
        "If ${name} is a provider, is it part of the current module? A class that is\n"
        "exported by another module must be imported.`;\n"
    )
    files["src/global.module.ts"] = (
        "@Module({ providers: [Cache] })\n@Global()\nexport class SharedModule {}\n"
    )
    result = _survey(tmp_path, files)
    names = {u["name"] for u in result["units"] if u["kind"] == "nestjs-module"}
    assert "that" not in names and "SharedModule" in names


def test_every_pack_has_a_guide_and_valid_rows() -> None:
    from codeatlas.explore.ecosystems import ecosystems
    from codeatlas.explore.survey import TRIGGER_KINDS

    packs = ecosystems()
    for name in (*FRAMEWORK_PACKS, "nestjs"):
        pack = packs[name]
        assert pack.name == name and not pack.markers and pack.evidence, name
        assert all(rule.file in ("package.json", "nest-cli.json") for rule in pack.evidence)
        assert pack.guide and len(pack.guide.read_text(encoding="utf-8").splitlines()) <= 45
        assert all(rule.trigger and rule.trigger_kind in TRIGGER_KINDS for rule in pack.entries)
    for name in FRAMEWORK_PACKS:
        assert packs[name].requires == ["node_server"]
        assert packs[name].entries, "what the table can say is in the table"
    assert packs["nestjs"].requires == ["node", "js_literals"]
    # The base pack owns the mount row and is on only where a framework pack needs it.
    base = packs["node_server"]
    assert base.requires == ["node", "js_literals"] and [r.resolve for r in base.references] == [
        "node-binding"
    ]
    assert not base.present(["package.json", "src/app.js"])
    assert packs["nestjs"].present(["svc/nest-cli.json"], lambda path: "{}")
    assert not packs["express"].present(["package.json"], lambda path: '{"name": "x"}')
