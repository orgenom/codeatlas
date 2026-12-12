# Field guide: Node jobs (BullMQ, Bull, cron)

On where a `package.json` lists `bullmq`, `bull`, `node-cron`, `cron` or `node-schedule` as a dependency. Workers, queue and job names are read only inside the packages that depend on a queue library; a `queue` literal carries its end as `role` (producer or consumer). Assumes BullMQ 4 or 5, Bull 4, node-cron 3.

## How queues are put together

- **A queue is a name in Redis.** Nothing else connects the two ends. `new Queue("emails")` is a handle for adding jobs, `new Worker("emails", fn)` is the code that does them. They are often in different files, different processes, sometimes different repositories.
- **BullMQ splits the roles.** `Queue` adds (`queue.add("welcome", data)`), `Worker` processes, `QueueEvents` listens, `FlowProducer` adds trees of jobs. The first argument of `add` is a job name within the queue: a worker may switch on `job.name`.
- **Bull (older) puts both on one object.** `new Bull("thumbnails")`, then `queue.add(data)` on one side and `queue.process(fn)` on the other.
- **Repeatable jobs are timers kept in Redis.** `add(name, data, { repeat: { pattern: "0 3 * * *" } })` or `upsertJobScheduler(...)`. They fire with no caller, as long as some worker is running.
- **Cron libraries are timers kept in the process.** `cron.schedule("*/5 * * * *", fn)` (node-cron), `new CronJob(...)` (cron), `scheduleJob(...)` (node-schedule). They fire in every process that runs the file: two replicas, two runs.

## Entry points

- `queue-worker`: the start of everything a job does. Its name is the queue name when it is quoted on the line. Trigger: a job is taken from the queue (kind `event`).
- `schedule`: a cron expression or a repeat option (kind `timer`). The name is the expression when quoted.
- A file with only `new Queue(...)` is a producer and starts nothing. The request or timer that calls `add` is the start.

## Links, and the ones a regex cannot see

- Seen: every queue name at `new Queue`, `new Worker`, `new QueueEvents`, as a `queue` literal, also when the name is a constant defined in the same file. Pair producer and worker by equal value. Job names given to `add` are `job` literals. A `redis` store is proposed in `runtime` for each package that depends on BullMQ or Bull.
- Not seen: a queue name imported from another file or built from a template or an env value, a worker given a file path as its processor (sandboxed: `new Worker("q", "./processor.js")`), and which process runs which file (see `package.json` scripts, the Dockerfile or the process manager config).
- The link from producer to worker is not an import. Write it as the producer `notifies` or enqueues to the worker, with the queue name as the label, and cite both lines.

## Story skeleton

Request or timer -> handler calls `queue.add(name, data)` -> job stored in Redis -> worker process takes it -> processor function -> store or outside API -> job completed, or failed and retried with backoff -> after the last attempt, the failed set (`worker.on("failed")`, `QueueEvents`).

## Traps

- The worker is often a separate deployable sharing the code. Model it as its own running thing where a start script or container proves it.
- A job's data is a contract between two versions of the code: old jobs outlive a deploy.
- `new Worker("./file.js")` from `worker_threads` is a thread, not a queue worker. The survey leaves it out.
- NestJS wraps these (`@Processor`, `@InjectQueue`, `@Cron`): see the nestjs guide.
