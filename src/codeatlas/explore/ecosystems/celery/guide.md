# Field guide: Celery

Assumes Celery 5.x with lowercase settings (`beat_schedule`, `task_routes`) or the `CELERY_` namespace used with Django.

## How a Celery system is put together

- **Three processes share one codebase.** Producers (a web app, a script, another task) put a message on the broker; `celery worker` takes it and runs the task; `celery beat` is a clock that produces messages on a schedule. They are deployed separately, usually as separate containers started with different commands, and may even live in different repositories.
- **The app object is the worker's root.** `app = Celery("proj", broker=..., backend=...)`, conventionally in `celery.py` or `celery_app.py`. Each is a `celery-app` unit. Where a `pyproject.toml` or a requirements file is beside or above it, the app is folded into that python project unit (`detail.also`, `detail.object`): one entity. The worker command (`celery -A proj worker -Q emails`) is in deployment files, not in Python.
- **A task is a function with a name.** `@app.task` or `@shared_task`. The name on the wire is `name="..."` if given, otherwise `module.function`. The survey lists that name as a `task-name` literal for every task, and the same kind for `send_task("...")`, `signature("...")` and beat entries, so both ends carry the same string.
- **The broker and the result backend are stores.** Redis or RabbitMQ carry messages; the backend (Redis, a database) keeps results. The survey reports one under `runtime` only when a URL in the code proves it: a store (`redis://`, `db+postgresql://`) is a `datastore` row whose `detail.setting` says `broker` or `backend`; `amqp://`, `sqs://` and `rpc://` are `broker` / `result-backend` rows. Usually the URL comes from the environment: look there.
- **Queues split the work.** `task_routes`, `queue="..."` on a task or a call, and `-Q` on the worker decide which worker runs what. Names are `queue` literals.

## Entry points

- `queue-worker` (lifecycle): the app. `queue-task` (python pack, event): one line per file of tasks; each task starts when its message arrives.
- `schedule` (timer): the `beat_schedule` table or `add_periodic_task`. Each row is its own timer: read the table and name the ones that matter. With django-celery-beat the schedule is in the database and no file shows it.

## Links a regex cannot see

- **Producer to task.** `charge.delay(order_id)` is an import the survey sees, but the call crosses a process boundary: write it as `notifies` or an async `calls` through the broker, not as a plain call. `send_task("name")` has no import at all; pair it by the `task-name` literal.
- `app.autodiscover_tasks()` imports `tasks.py` from every Django installed app by convention.
- Chains, groups and chords (`chain(a.s(), b.s())`), `link=` callbacks and retries (`self.retry`, `autoretry_for`): the next step is data, not a call.

## Story skeleton

Request or timer -> producer calls `task.delay(...)` -> message on the broker queue -> worker picks it up -> task runs (database, outside API) -> result stored in the backend or dropped -> on failure: retry with backoff, then a dead-letter or an error log. For beat: clock fires -> beat enqueues -> same path.

## Traps

- A task module that no worker imports is registered nowhere: the message is rejected as unknown.
- Arguments cross the wire serialised (JSON by default): tasks take ids, not objects.
- Calling a task function directly (`charge(order_id)`) runs it in the caller, with no queue.
- Do not make an entity per task. Group by queue or by purpose, and draw the broker as a store.
