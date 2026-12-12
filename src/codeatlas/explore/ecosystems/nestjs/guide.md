# Field guide: NestJS

Assumes NestJS 9 to 12 with the standard CLI layout (`nest-cli.json`, `src/main.ts`, one folder per feature). On where a `package.json` lists `@nestjs/core`, or a `nest-cli.json` exists. Without `nest-cli.json` there is no `nestjs-app` fact, only modules and handlers. The app is one entity with the Node package beside `nest-cli.json` (`detail.also: nest-app`).

Nest 12 ships ESM packages but keeps CommonJS apps working; an ESM app imports relative files as `./x.js` (resolved to `x.ts`), awaits `bootstrap()`, and tests with Vitest instead of Jest. `@MessagePattern()` and `@EventPattern()` may take a `RegExp` on Kafka: the survey lists only string patterns. `nest-cli.json` may name `rspack` as the builder.

Checked: 2026-12-12 against https://docs.nestjs.com/migration-guide.

## How a Nest application is put together

- **Modules are the structure.** `@Module({ imports, controllers, providers, exports })` in `x.module.ts` owns a feature. The survey lists each as a `nestjs-module` unit with its controllers, providers and exports, and each import as a `nestjs-import` dependency: that is the module graph, ready made. `AppModule` is the root.
- **Controllers receive, providers do.** `@Controller("orders")` plus `@Get(":id")` is a route at `/orders/:id` (the survey lists `route-prefix` and `route` apart, without leading slashes). `@Injectable()` classes (services, repositories) hold the logic.
- **Injection is by constructor type.** `constructor(private orders: OrdersService)` makes Nest pass the instance. It works only if the provider is in the same module or exported by an imported one. Custom tokens use `@Inject("TOKEN")`.
- **Cross-cutting pieces wrap handlers,** in this order: middleware -> guards (`@UseGuards`, may refuse) -> interceptors (before) -> pipes (validate and transform) -> handler -> interceptors (after) -> exception filters on a throw.
- **Other transports use the same shape.** `@MessagePattern`/`@EventPattern` (microservices), `@SubscribeMessage` in a `@WebSocketGateway`, `@Processor` (queues), `@Cron`/`@Interval` (schedule), `@Query`/`@Mutation` (GraphQL), `@OnEvent` (in-process events).

## Entry points

- `nestjs-bootstrap` (`NestFactory.create...` in `main.ts`) is the start: it names the root module. `createMicroservice` and `connectMicroservice` mean a transport other than HTTP. A monorepo has one per `nestjs-app` unit (`detail.entry` names the file).
- `http-routes`, `graphql-resolvers`, `message-handlers`, `socket-messages`, `queue-worker`, `schedule` and `event-listeners` are one candidate per file and kind, counted.

## Links, and the ones a regex cannot see

- Seen: imports. A module file imports what it lists and a class imports the types it injects, so `refs` holds most of the graph.
- Not seen: global wiring. `{ provide: APP_GUARD, useClass: X }` (shown in the module's providers as `APP_GUARD: X`), `app.useGlobalPipes(...)` in `main.ts` and `@Global()` modules apply everywhere with no line at the place they act.
- Not seen: dynamic modules (`TypeOrmModule.forRoot(...)`, `ConfigModule.forRoot()`): the dependency names the module, the options that pick the database are in the call. Token injection (`@Inject("X")`, `@InjectRepository(Entity)`, `@InjectQueue("name")`), `ModuleRef.get()`, and `forwardRef` cycles.
- Not seen: the sending side of a message. `client.send(pattern)` and `client.emit(pattern)` pair with `message-pattern` literals, and `eventEmitter.emit("x")` with `@OnEvent("x")`. Search for the value.

## Story skeleton

Client request -> middleware -> guard (auth, roles) -> interceptor -> pipe validates the DTO -> controller method -> service -> repository or outside client -> return value serialised -> interceptor -> response. On a throw: exception filter -> error response. For a job or message: transport delivers -> handler method -> service -> store.

## Traps

- Do not make an entity per class. A module is the natural entity, with its controller and main service named inside it.
- DTOs and entities are imported everywhere and inflate `refs`. They are data shapes, not dependencies between features.
- `@Query(` at the start of a line is a GraphQL resolver. Inside a parameter list it reads a query string.
- `ConfigService.get("NAME")` is an `env` literal only when the name is in capitals. Dotted keys point into a config factory: open it to find the variable.
- `*.spec.ts` beside each file are tests built with `Test.createTestingModule`. They are not part of the running graph.
