# Field guide: Netlify

Assumes current `netlify.toml`, Functions 2.0 (default export plus exported `config`) alongside the older `handler` export, and Deno edge functions. Written from knowledge of the platform, not checked against a live doc.

## What the files mean

- **`netlify.toml` marks a site**: a `netlify-site` unit with build command, publish folder, contexts, plugins and counts in `detail`. The framework's own unit beside it is the same thing: one entity.
- **A file in the functions folder is a function** (`netlify/functions` unless `[functions] directory` or `[build] functions` says otherwise): `name.ts`, `name/index.ts` or `name/name.ts`. Its URL is `/.netlify/functions/<name>`, unless its exported `config` sets `path`. Both are `route` literals. The survey gives one `http-routes` candidate for the folder with a count.
- **Scheduled functions** carry a cron in `config.schedule`, in a `schedule("...", handler)` wrapper, or in `[functions."name"] schedule`: one `schedule` candidate each (timer). **Background functions** (`-background` suffix) return 202 and keep working: `event-function` candidates.
- **Edge functions** (`netlify/edge-functions`) run before the origin on paths from `[[edge_functions]]` or their own `config.path`: `http-middleware` candidates.
- **`[[redirects]]` and `_redirects`**: status 200 is a rewrite. A rewrite to `/.netlify/functions/x` is how a clean URL reaches code (reference from the config line to the function file); a rewrite to another host is a proxy (`detail.proxies_to`).

## Where execution starts

A request arrives at the CDN -> edge functions for that path -> redirects and rewrites -> a static file from the publish folder, or a function. Timers call scheduled functions. Build plugins and the build command run in the deploy pipeline, not at request time.

## Links, visible and not

- Visible: redirect to function file; `[[edge_functions]]` to file; `[functions."name"]` to file; imports between functions (node pack).
- Invisible: environment variables and secrets (site settings); forms and identity events handled by specially named functions (`submission-created`, `identity-signup`), which are event triggers by file name and are reported only as ordinary functions; Blobs and other stores reached through SDK calls; `_redirects` inside an ignored build folder.

## Story skeleton

Browser request -> edge function (auth, geo) -> redirect rule -> function in `netlify/functions` -> outside API or store named by an env var -> response. Timer: cron -> scheduled function. Async: caller posts to a `-background` function, gets 202, work continues.

## Traps

- `[context.production]`, `deploy-preview` and branch contexts are variants of one site, not separate entities.
- A function that sets `config.path` is no longer served at `/.netlify/functions/<name>`.
- `.netlify/` is local state and is ignored.
