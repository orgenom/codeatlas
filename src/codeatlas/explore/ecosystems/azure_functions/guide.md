# Field guide: Azure Functions

Assumes Functions runtime v4: Python v2 model (decorators), .NET isolated worker and in-process attributes, Java annotations, Node v4 model (`app.http`), and the older `function.json` model. Written from knowledge of the runtime, not checked against a live doc.

## What the files mean

- **`host.json` marks a function app**: everything in its folder deploys as one unit (`azure-function-app`). The `*.csproj`, `package.json` or `requirements.txt` beside it is the same thing: one entity. `extensions.http.routePrefix` (default `api`) prefixes every HTTP route (`route-prefix` literal when set).
- **A function is a method plus one trigger.** The trigger is a decorator (`@app.route(route="orders")`, `@app.timer_trigger`, `@app.queue_trigger`), an attribute on a parameter (`[HttpTrigger(...)]`, `[TimerTrigger("0 */5 * * * *")]`, `[ServiceBusTrigger("orders")]`), an annotation (Java), or a call (`app.http('name', {...})`).
- **Older model**: each function is a folder with `function.json`; its `bindings` list holds the trigger (`direction: in`, type ending in `Trigger`) and the inputs and outputs. The script is `scriptFile`, else `index.js` / `__init__.py` / `run.csx` beside it (a reference from `function.json`).
- **Bindings other than the trigger** are declarative I/O: an output binding writes to a queue, blob or Cosmos DB without any SDK call in the body.
- **`local.settings.json`** holds local secrets and connection strings; it is ignored.

## Where execution starts

The Functions host starts (`func start`, or the platform), loads the app and listens for every trigger. One candidate per file and kind of trigger: `http-routes` (request), `schedule` (timer), `queue-worker`, `message-listener`, `event-function` (event).

## Links, visible and not

- Visible: `function.json` to its script; queue and topic names on the trigger (`role: consumer`); routes as written (without the prefix).
- Invisible: output bindings (the producer side: read the attributes or `function.json` `direction: out`); names given as `%AppSetting%` (resolved from configuration, not collected); `Connection = "X"` settings that name which storage account or bus; Durable Functions orchestrators and activities, started by other functions (`[OrchestrationTrigger]`, deliberately not entries); dependency injection in the .NET `Program.cs`.

## Story skeleton

HTTP request -> host matches `routePrefix/route` -> function method -> output binding or SDK call puts a message on a queue -> queue-triggered function runs -> writes to a store through an output binding. Timer: NCRONTAB schedule -> function. Durable: HTTP starter -> orchestrator -> activities.

## Traps

- NCRONTAB has six fields (seconds first): `0 */5 * * * *` is every five minutes.
- `[ServiceBusTrigger("a", "b")]` is topic `a`, subscription `b`; with one name it is a queue.
- Python `@app.route(` is matched only with a `route=` or `auth_level=` keyword, so a Flask app in the same source is not mistaken for functions.
