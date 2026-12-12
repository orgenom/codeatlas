# Field guide: FastAPI

Assumes FastAPI 0.100 or later with Pydantic v2, served by an ASGI server (uvicorn, hypercorn, gunicorn with uvicorn workers). The survey proposes; open the lines before relying on them.

Checked: 2026-12-12 against https://fastapi.tiangolo.com/fastapi-cli/.

## How a FastAPI service is put together

- **The app object is the root.** `app = FastAPI(...)`, or a factory that returns one. The server is told where it is: `uvicorn app.main:app`, or `fastapi run` / `fastapi dev`, which read `[tool.fastapi] entrypoint = "app.main:app"` in `pyproject.toml` (the FastAPI CLI's recommended form; without it they look for `app` in `main.py` and a few variants). The survey links that `pyproject.toml` line to the module (`fastapi-entrypoint` reference). Otherwise look in a Dockerfile, compose file or Procfile. Each is a `fastapi-app` unit. Where a `pyproject.toml` or a requirements file is beside or above it, the app is folded into that python project unit (`detail.also`, `detail.object`): one entity.
- **Routers are the modules of the API.** A file makes `router = APIRouter(prefix=..., tags=...)`, decorates handlers on it, and the app (or a parent router) mounts it with `include_router`. A router nobody includes serves nothing: check the `refs` from the mounting file.
- **A route's real path is assembled.** App `root_path` + every `prefix` along the include chain + the decorator's path. The survey lists decorator paths (`route`) and prefixes (`route-prefix`) separately; join them yourself, following `include_router`.
- **Dependencies are the wiring.** `Depends(get_db)` in a signature, in `dependencies=[...]` on a router or app, or inside another dependency. FastAPI calls them per request, in order, before the handler. A dependency with `yield` opens something before the handler and closes it after the response. The survey turns `Depends(name)` into a reference to the providing module.
- **Pydantic models are the contract.** Request bodies, `response_model` and settings classes. They become the OpenAPI document at `/openapi.json`, which is what clients and generated SDKs agree on.

## Entry points

- `http-app` and `http-routes` (python pack): the app and each file of handlers. One line per file with a count.
- `lifecycle-hook` (python pack, and this pack for a lifespan function under another name): code that runs once at start and stop (pools, clients, caches, schedulers). Start the "service boots" story here.
- `http-middleware`: runs around every request, outermost first in reverse order of `add_middleware`.
- `background-task`: work queued with `BackgroundTasks`, run in the same process after the response. Not a queue: it is lost on restart.
- WebSocket handlers appear under `http-routes`. A scheduler started in the lifespan is a timer entry of its own.

## Links a regex cannot see

- `app.dependency_overrides` (tests swap dependencies), dependencies declared on `APIRouter(dependencies=...)` far from the handler, and `Annotated[Session, Depends(get_db)]` aliases defined once and imported by type name.
- Settings read from the environment by pydantic-settings: each field is an environment name with no `os.getenv` on the line. Read the `BaseSettings` classes and add those names.
- Routers included in a loop, sub-apps under `app.mount(...)`, exception handlers, and events sent to brokers by client libraries.

## Story skeleton

Client request -> ASGI server -> middleware (CORS, auth, logging) -> router match -> dependencies resolved (session, current user) -> Pydantic validates the body -> handler -> service or repository -> database or outside API -> `response_model` serialises -> middleware on the way out -> background tasks run.

## Traps

- `async def` handlers run on the event loop; plain `def` handlers run in a thread pool. A blocking call inside `async def` stalls every request: worth an insight when you see one.
- `on_event("startup")` is deprecated in favour of `lifespan`; a codebase may have both, and only one is used when `lifespan` is set.
- Do not make an entity per route. Group by router (one per resource), and name the few flows that matter.
- Tests build their own `FastAPI()` or `TestClient(app)`: those are not deployable units.
