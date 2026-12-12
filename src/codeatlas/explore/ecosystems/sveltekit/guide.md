# Field guide: SvelteKit

True of every SvelteKit app (written for SvelteKit 2 with Svelte 4 or 5 and the default folders; `kit.files` can move them), and not something the survey can decide for you. Web search was not available: conventions are from memory of the official docs.

## How a SvelteKit app is put together

- **`src/routes` is the route table, and a folder is a URL segment.** `[id]` is a parameter, `[[lang]]` optional, `[...rest]` the rest, `(group)` adds nothing to the URL (it exists to share a layout). Only files starting with `+` mean something; anything else in a route folder is the route's own helper.
- **The `+` files of a folder.** `+page.svelte` is the page. `+page.ts` has a `load` that runs on the server for the first request and in the browser afterwards. `+page.server.ts` has a `load` that runs only on the server (database, secrets) and the form `actions`. `+layout.svelte` / `+layout.ts` / `+layout.server.ts` do the same for everything below the folder. `+server.ts` is an endpoint (exported `GET`, `POST`, ...). `+error.svelte` is the error page. The unit counts them in `detail.special_files`.
- **Data arrives as a prop.** The return value of `load` is the page's `data` (Svelte 5: `let { data } = $props()`); layout data is merged in from the root down. `./$types` is generated.
- **`src/hooks.server.ts`** exports `handle`, which wraps every request (auth, locals, headers), plus `handleFetch`, `handleError` and `init`. `hooks.client.ts` is the browser side. `src/params/` holds parameter matchers, `src/service-worker.ts` the service worker.
- **`src/lib` is `$lib`**, the shared code; `$lib/server/` can only be imported by server files. The survey resolves `$lib/...` imports.
- **`svelte.config.js`** names the adapter (`detail.adapter`): `adapter-node` is a Node server, `adapter-static` a static site, the others a platform. `vite.config.ts` holds the build, so the `vite` pack is present too: one entity for the app, not two.

## Entry points

- Pages (`pages`), endpoints (`http-routes`), server load files (`server-load`), form actions (`form-actions`), `hooks.server` (`http-middleware`), client hooks, the service worker.
- `load`, `actions`, `GET`, `handle` are names the framework calls. `export const prerender = true` moves a route to build time; `ssr = false` / `csr = false` switch a side off.

## Links a regex cannot see

- Folder nesting: which layouts, layout loads and error pages apply to a page. `+page@.svelte` resets to an outer layout.
- `load` to component (`data`), action to component (`form`), `event.locals` set in `handle` and read in loads, `depends("app:x")` / `invalidate("app:x")`, `await parent()`.
- `<form method="POST" action="?/login">` to the `login` action in the same folder's `+page.server.ts`. `use:enhance` makes it a fetch.
- `$env/static/private` and `$env/dynamic/private` are the environment (collected as `env` literals); `$app/state`, `$app/navigation`, `$app/forms` are the framework. Custom `kit.alias` entries are not resolved.

## Story skeleton

Request -> `handle` in `hooks.server` -> route match by folder -> `+layout.server` loads from the root down, then `+page.server` load (database, outside API) -> universal loads -> layouts and page render to HTML -> the browser hydrates -> a link navigates on the client: universal loads run in the browser, server loads are fetched as data -> a form POST runs an action -> the loads run again -> the page updates.

## Traps

- Do not make an entity per route folder. Group routes by area (often the route groups) and name `$lib/server` (data access), the stores and the hooks.
- A `+page.ts` load may run on either side: it must reach data through `fetch` to an endpoint, never a database. If it imports server code, the code is wrong or the file is `+page.server.ts`.
- Endpoints (`+server.ts`) and form actions are both "the API". Apps usually have both.
- `.svelte-kit/` is generated and `build/` is output: the survey ignores the first; add the second to `ignore` if git tracks it.
