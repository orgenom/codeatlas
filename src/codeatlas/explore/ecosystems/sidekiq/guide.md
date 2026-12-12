# Field guide: Sidekiq

Assumes Sidekiq 6.3 to 7.x, with sidekiq-cron or sidekiq-scheduler where a schedule file exists. Written from memory, not checked against current docs.

## How it is put together

- **A job is a class with `include Sidekiq::Job`** (older: `Sidekiq::Worker`) and a `perform` method. Each file of them is a `queue-worker` candidate. Rails Active Job classes run by Sidekiq are reported by the rails pack instead.
- **`config/sidekiq.yml` describes one worker process**: the queues it serves and its concurrency. It is a `worker-process` runtime row, and every queue is a `queue` literal. `sidekiq_options queue: :x` on a class is the other end.
- **Redis is the broker**, always. No file has to say so: look for `REDIS_URL` or `config/initializers/sidekiq.rb` (`Sidekiq.configure_server`) before drawing it.
- **Schedules** (`cron:` or `every:` entries in `config/sidekiq.yml` or `config/schedule.yml`) are one `schedule` candidate per file. Each entry names its job class as a string.

## Entry points

The Sidekiq process is separate from the web process: `bundle exec sidekiq -C config/sidekiq.yml`, usually a line in a Procfile, compose file or systemd unit. The web app only enqueues.

## Links a regex cannot see

- `MyJob.perform_async(args)` / `perform_in` / `perform_at`: the enqueue. With Rails the constant resolves by name; elsewhere search for the class name.
- Arguments cross Redis as JSON: the job loads its records again by id. Retries re-run `perform`, so it may run more than once.
- Server and client middleware (`chain.add`), `Sidekiq::Batch` callbacks, and `mount Sidekiq::Web` (an admin UI served by the web app).

## Story skeleton

Request or timer -> `Job.perform_async(id)` -> Redis list for the queue -> Sidekiq process polls its queues in order -> server middleware -> `perform(id)` -> database / outside API -> on error: retry with backoff, then the dead set.

## Traps

- A queue that no `sidekiq.yml` lists is never drained. Compare the `queue` literals on both sides.
- One codebase, two runtimes: draw the worker as its own process sharing the code.
