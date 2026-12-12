# Field guide: Nuxt

True of every Nuxt app (written for Nuxt 3.8 to 4.x with Nitro 2; Nuxt 2 is a different framework and is not covered), and not something the survey can decide for you. Web search was not available: conventions are from memory of the official docs. Read the `vue` guide as well.

## How a Nuxt app is put together

- **Folder names are the wiring.** Nuxt 4 keeps the app in `app/` (`app/pages`, `app/components`, ...), Nuxt 3 at the root; `srcDir` moves it. The unit's `detail.src_dir` says which. `server/`, `modules/`, `shared/` and `public/` are always at the root.
- **`pages/` is the route table.** `pages/users/[id].vue` is `/users/[id]`, `[...slug]` catches the rest, `(group)` folders add nothing, a `users.vue` beside `users/` is the parent that renders the children in `<NuxtPage>`. With no `pages/`, `app.vue` is the whole app. One `route` literal per page.
- **`server/` is a separate program: Nitro.** `server/api/x.ts` answers `/api/x`, `server/routes/x.ts` answers `/x`, and a `.get` / `.post` suffix limits the method (kept in the literal's `detail.method`). `server/middleware/` runs on every request, `server/plugins/` once at server start, `server/tasks/` on a schedule. Server code never reaches the browser, and it cannot import app code.
- **Pages run twice.** By default a page renders on the server for the first request, then hydrates and keeps running in the browser. `ssr: false` (in `detail`) makes it a pure SPA. `routeRules` in the config can make a route static, cached or client-only.
- **`middleware/` is route middleware**, not HTTP middleware: it runs on navigation, on both sides. `auth.global.ts` runs on every route; others run where a page says `definePageMeta({ middleware: "auth" })`. `layouts/default.vue` wraps every page; `layout: "admin"` picks another. `plugins/` run when the Vue app is created.
- **`nuxt.config`** lists `modules` (in `detail.modules`; each can add pages, components, server routes and imports of its own), `runtimeConfig`, `nitro.preset` (where it deploys) and `extends` (layers: another Nuxt app merged under this one).
- **`runtimeConfig` is the configuration contract.** Top-level keys are server-only, `public.*` also reaches the browser. Each key is overridden at run time by `NUXT_<KEY>` / `NUXT_PUBLIC_<KEY>`: the survey lists the key as `config-key` and the derived variable as `env` (not written in the file: it follows from the key).

## Entry points

- Pages (a visit or a client-side navigation), server handlers (`http-routes`), `server/middleware` (`http-middleware`), route middleware, app plugins, Nitro plugins and tasks, local modules (at build).
- `defineEventHandler`, `defineNuxtPlugin`, `setup()`, `useAsyncData` callbacks are called by the framework. Nothing in the code calls them.

## Links a regex cannot see

- **Auto-imports.** Components in `components/` (`base/Button.vue` is `<BaseButton>`), and every export of `composables/`, `utils/`, `shared/utils` and (server side) `server/utils`, are used with no import. The survey declares those names and finds their uses by name (`basis: name`): open one before relying on it. One-word component names, kebab-case tags (`<base-button>`), names two files declare, and anything a module or a layer auto-imports are not linked.
- `~/x` and `@/x` (source folder), `~~/x` (root) and `#shared/x` are resolved; `#imports`, `#app`, `#components` are generated.
- The default layout, `.global` middleware, plugins providing `$x` through `useNuxtApp()`, `useState("key")` shared by key, and `useRuntimeConfig().public.x` reading a `runtimeConfig` key.
- `$fetch("/api/x")` / `useFetch("/api/x")` to `server/api/x.ts`: both ends are `route` literals (consumer and producer), paired by you. On the server render the call is a direct function call, not HTTP.
- Nitro storage and database (`useStorage("redis")`, `useDatabase()`), configured under `nitro` in the config.

## Story skeleton

Request -> `server/middleware` -> Nitro renders the app: plugins -> global and named route middleware -> layout -> page `setup` -> `useFetch`/`useAsyncData` -> `server/api` handler -> database or outside API -> HTML with the data embedded -> the browser hydrates -> a click navigates on the client: route middleware -> page -> `$fetch` over HTTP to `server/api` -> state -> render.

## Traps

- Do not make an entity per page or component. Group by area, and name the server API, the composables/stores, the middleware and the plugins.
- App code and `server/` are two runtimes in one unit. Draw the `$fetch` between them as a call with the route as its label, never as an import.
- A module in `modules` may own whole features (auth, content, i18n) with no files in the repository. Say so on the unit.
- `.nuxt/`, `.output/` and `.nitro/` are generated: the survey ignores them. A monorepo may hold several apps and layers, a `nuxt.config` each.
