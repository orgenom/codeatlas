# Field guide: Next.js

True of every Next.js app (written for Next 13.4 to 16.5, app router and pages router), and not something the survey can decide for you.

Checked: 2026-12-12 against https://nextjs.org/docs/app/api-reference/file-conventions/proxy and https://nextjs.org/blog/native-languages-in-nextjs.

## How a Next.js app is put together

- **File names are the route table.** Under `app/` (or `src/app/`) a folder is a URL segment. `page.tsx` makes it a page, `route.ts` makes it an HTTP handler (exported `GET`, `POST`, ...). `[id]` is a parameter, `[...all]` catches the rest, `(group)` and `@slot` folders add nothing to the URL, `_private` folders are not routes. The survey gives one `route` literal per page and handler.
- **Files around a page wrap it.** `layout` (kept across navigation, nested from the root down), `template`, `loading` (Suspense fallback), `error`, `not-found`, `default`. They are never called by your code: the framework composes them by folder. The unit lists their counts in `detail.special_files`.
- **The older `pages/` router** maps every file to a URL, with `_app` and `_document` wrapping all of them and `pages/api/*` as handlers. Data comes from `getServerSideProps` / `getStaticProps`. Both routers can live in one app.
- **Server by default, client by directive.** In `app/`, components run on the server and can read a database directly. A file starting with `"use client"` is the boundary: it and everything it imports also ships to the browser. `"use server"` marks functions the browser can call (server actions): an RPC surface with no URL.
- **`proxy.ts` (`middleware.ts` before Next 16, still accepted but deprecated)** at the root or in `src/` runs before routing for every request its `matcher` covers, on the Node.js runtime by default since 16. It exports one function, `proxy` or default. `instrumentation.ts` runs `register()` once when a server starts.
- **Go (Next 16.5, experimental, `experimental.goRoutes`).** A `route.go` anywhere in `app/` is a route handler (top-level `GET`, `POST`, ... taking `http.ResponseWriter, *http.Request`); `proxy.go` beside `app/` is the proxy. The survey lists them like `route.ts` and `proxy.ts`; the `go` pack reads them where a `go.mod` exists.
- **`next.config.*`** holds redirects, rewrites, headers, image hosts and `output` (`standalone` for a container, `export` for a static site with no server).

## Entry points

- Pages and route handlers: a request for the URL. Server actions: a form submit or a call from a client component. Middleware: every request. Instrumentation: process start.
- `generateStaticParams`, `generateMetadata`, `GET`, `default export` are called by the framework. `revalidate` / `dynamic` exports and `fetch(..., { next: { tags } })` decide whether a page runs at build time, on a timer, or per request.

## Links a regex cannot see

- Folder nesting: which layouts, loading and error files apply to a page. Parallel routes and intercepting routes.
- A server component passing a server action or data as props to a client component. `children` composition across the client boundary.
- `revalidateTag` / `revalidatePath` reaching cached data elsewhere (the survey collects tags as `cache-tag` literals). Context providers set in a layout. `rewrites` in the config sending a URL to another service.
- `@/x` imports are resolved from `tsconfig.json` / `jsconfig.json` `paths` by the `tsconfig` pack. The app is one entity with its Node package (`detail.also: next-app`). `process.env.NEXT_PUBLIC_*` is baked into the browser bundle at build time.

## Story skeleton

Request -> middleware/proxy -> route match by folder -> root layout ... nested layouts -> page (server component) -> data access (database, `fetch`, cache) -> HTML and component payload stream out -> the browser hydrates `"use client"` components -> a user action calls a server action or a route handler -> mutation -> `revalidateTag`/`revalidatePath` -> the page renders again.

## Traps

- Do not make an entity per page. Group routes by area (often the route groups), and name the data layer, the actions and the shared UI.
- A client component importing a server-only module is not a runtime call: across the boundary only props and server actions travel. Check which side a file is on before writing `calls`.
- Route handlers and server actions are both "the API". Apps often have both. So are `pages/api` files in an app that is mid-migration.
- `.next/` is build output and `next-env.d.ts` is generated: the survey ignores them. `public/` is static.
- One repository may hold several apps (a `next.config` each). Each is its own deployable unit.
