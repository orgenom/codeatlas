# Field guide: ASP.NET Core and the generic host

Assumes ASP.NET Core 6 to 11 with the minimal hosting model (`WebApplication.CreateBuilder` in `Program.cs`). Older apps split the same two halves into `Startup.ConfigureServices` and `Startup.Configure`. ASP.NET Core 11 changes no file convention the survey reads: it adds `[ShortCircuit]` endpoints, documents `MapMethods` for verbs such as `QUERY` (read like `MapGet`), and defaults OpenAPI documents to 3.2.

Checked: 2026-12-12 against https://learn.microsoft.com/en-us/aspnet/core/release-notes/aspnetcore-11.

## What the files mean

- **The project file decides the kind.** `Sdk="Microsoft.NET.Sdk.Web"` is a web app, `.Worker` a daemon with no HTTP, `.BlazorWebAssembly` code that runs in the browser, `.Razor` a UI library. The survey reads this into units `aspnet-app`, `dotnet-worker`, `blazor-wasm-app`, `razor-library`, folded into the `dotnet-project` unit of the same folder (`detail.also`): one entity.
- **`Program.cs` has two halves.** Before `builder.Build()`: services are registered (`builder.Services.Add...`). After: the request pipeline and endpoints (`app.Use...`, `app.Map...`). The survey's `http-pipeline` entry is the second half. Its `count` is the number of steps.
- **`appsettings.json`, `appsettings.{Environment}.json`, environment variables and user secrets are one layered configuration.** Later sources win. A key is `A:B` in code and `A__B` as an environment variable.
- **`Properties/launchSettings.json` is for development only.** Its ports are not the deployed ones.
- **`.cshtml` is a server-rendered view or page, `.razor` a Blazor component.** Only those starting with `@page` are routes. `wwwroot/` is served as static files.
- **`.proto` is a gRPC contract** (read by the protobuf pack: `grpc-service`, `grpc-method` literals). The project file's `<Protobuf Include=... GrpcServices="Server|Client">` says which side this project is. The survey lists it as a dependency of kind `grpc-server`, `grpc-client` or `grpc-both`.

## Where execution starts

- The process starts in `Program.cs` (`program`, `http-app`). Then nothing runs until something arrives.
- Requests: minimal API lines and attribute-routed actions (`http-routes`), Razor Pages and Blazor pages (`pages`), SignalR hubs (`signalr-hub`), gRPC services (`grpc-service`).
- Without a request: `BackgroundService` and `IHostedService` classes (`background-service`) start with the host and usually loop on a timer or a queue. Give each its own flow.
- Middleware (`http-middleware`) is not a start. Every request passes through it.

## Links, and which are invisible

- **Visible:** `using` (to a folder), `MapHub<T>`, `MapGrpcService<T>`, `UseMiddleware<T>`, `AddHostedService<T>` (to the class's file), route, config key, environment variable and SignalR method names in `literals`.
- **Dependency injection is invisible.** A class asks for `IOrderStore` in its constructor and the container supplies whatever `AddScoped<IOrderStore, SqlOrderStore>()` registered. To follow a call, search the registrations for the interface. Extension methods named `AddXyz(this IServiceCollection)` hide whole groups of them.
- **Controllers are found by reflection**: any class deriving `ControllerBase` in a referenced assembly is live once `MapControllers()` is called. No line names it.
- **Options binding** (`Configure<SmtpOptions>(config.GetSection("Smtp"))`) ties a class to a config section by property name.
- **MediatR, MassTransit and similar** dispatch by message type: the sender names the message, never the handler. Search for `IRequestHandler<TheMessage`.
- **SignalR clients and gRPC clients** are usually in another codebase. The method and service names in `literals` are the join.

## Story skeleton

Request arrives at Kestrel -> middleware in pipeline order (exception handler, HTTPS, static files, routing, CORS, authentication, authorization) -> endpoint (minimal API lambda, controller action, page, hub method, rpc) -> model binding and filters -> injected services -> store or outside service -> result serialised -> back out through the same middleware in reverse.

## Traps

- Pipeline order is behaviour. `UseAuthentication` after the endpoints protects nothing. Cite the lines in order.
- A route is prefix plus template: `[Route("api/[controller]")]` on the class and `[HttpGet("{id}")]` on the action. `MapGroup("/api")` prefixes everything mapped on the group. The survey lists the pieces, not the joined route.
- `http-routes` with a controller's name and no attribute means convention routing: the URL pattern is in `MapControllerRoute`.
- A Blazor WebAssembly project runs in the browser. It reaches the server over HTTP like any other client: two entities, one `calls` link.
- Scoped services live for one request. A `BackgroundService` has no request, so it creates its own scope: look for `CreateScope()`.
- The pack is on where a project file names a web, worker or Razor SDK, an ASP.NET Core package or the generic host. Its unit is folded into the dotnet pack's project: `detail.also` on the `dotnet-project` unit says `aspnet-app`, `dotnet-worker`, ... One entity.
