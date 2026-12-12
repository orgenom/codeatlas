# Field guide: Remix and React Router (framework mode)

True of every Remix v2 app and every React Router 7 app in framework mode (`@react-router/dev`), which is the same design under a new name, and not something the survey can decide for you. Remix v1's nested `routes/` folders are not read. Web search was not available: conventions are from memory of the official docs.

## How such an app is put together

- **A route module is the unit of everything.** One file holds the server side and the browser side of a URL segment: `loader` (reads data, server), `action` (handles a mutation, server), the default export (the component), plus `meta`, `headers`, `ErrorBoundary`, `clientLoader` / `clientAction` (browser). The compiler strips the server exports from the browser bundle. A module with no default export is a **resource route**: an endpoint.
- **Two ways to declare routes** (`detail.routing` says which). File names, flat, in `app/routes/`: dots are slashes, `$city` is a parameter, `$` alone a splat, `_index` the index, a leading `_` a layout with no URL segment (`_auth.login.tsx` is `/login` inside `_auth.tsx`), a trailing `_` opts out of the parent layout, `(x)` optional, `[.]` literal; a folder with `route.tsx` is one route and its other files are helpers. Or `app/routes.ts` (React Router 7): `route(path, file, children)`, `index(file)`, `layout(file, children)`, `prefix(path, [...])`, or `flatRoutes()` for the file names.
- **Routes nest, and nesting is layout.** `concerts.tsx` renders `<Outlet />` and `concerts.$city.tsx` appears inside it. All matching loaders run in parallel for one URL. `app/root.tsx` is the outermost route: the HTML document, global providers, the root loader.
- **`entry.server.tsx`** turns the rendered tree into the HTTP response; `entry.client.tsx` hydrates. Both are optional (the framework has defaults). The server itself is `remix-serve` / `react-router-serve`, or a custom Express/Hono/worker file that calls `createRequestHandler`: that file is the process start.
- **Config**: `vite.config.ts` with the Remix or React Router plugin, `react-router.config.ts` (`ssr`, `prerender`, `appDirectory`), or the older `remix.config.js`.

## Entry points

- Route modules as pages (`pages`), resource routes (`http-routes`), loaders (`route-loaders`) and actions (`route-actions`): each a request. `entry.server` on every document request, `entry.client` in the browser.
- `loader`, `action`, `default`, `meta` are called by the framework. Nothing in the code calls them.

## Links a regex cannot see

- Loader to component (`useLoaderData()`, or `loaderData` props in React Router 7), action to component (`useActionData()`), parent data (`useRouteLoaderData("routes/x")`, `useMatches()`).
- A `<Form method="post">` with no `action` posts to its own route. With `action="/x"`, or `fetcher.submit(..., { action })` / `fetcher.load("/x")`, the target is collected as a `route` literal: pair it with the route module's.
- After any action every loader on the page runs again: that is how the screen updates, with no code saying so.
- `*.server.ts` files and `.server/` folders never reach the browser; `*.client.ts` never runs on the server. `~/x` imports are a tsconfig path (resolved by the `tsconfig` pack).
- `redirect("/login")` thrown from a loader, sessions and cookies shared through a `*.server.ts` helper.

## Story skeleton

Request -> (custom server ->) request handler -> route match -> root loader and every nested route's `loader` in parallel -> database or outside API -> `entry.server` renders root, layouts and the page to HTML -> the browser hydrates -> a `<Form>` submit: `action` on the server -> mutation -> redirect or data -> all loaders run again -> the page shows the new state. A link navigates on the client and fetches only the loaders that changed.

## Traps

- Do not make an entity per route file. Group routes by area, and name the data layer (`*.server.ts`), the session/auth helpers and the shared UI.
- One file is two runtimes. An import of a database client at the top of a route module is used only by `loader`/`action`: write the link from the route's server side.
- Resource routes, loaders and actions are all "the API". There is rarely a separate backend, but when there is (a `fetch` to another service inside a loader), draw it as a link out.
- `build/`, `public/build/` and `.react-router/` are generated. A plain `react-router` dependency with `createBrowserRouter` is library mode: an SPA, covered by the `vite` pack, not this one.
