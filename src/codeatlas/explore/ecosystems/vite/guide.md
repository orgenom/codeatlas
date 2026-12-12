# Field guide: Vite single-page apps

True of every app built with Vite (written for Vite 4 to 7, with React, Vue or Svelte), and not something the survey can decide for you.

## How a Vite app is put together

- **`index.html` is the entry point, not a script.** It sits beside `vite.config.*`, and its `<script type="module" src="/src/main.tsx">` names the first module. `/` there means the folder of the config. The survey reports the page as `spa-entry` and resolves the script as a reference.
- **The entry module mounts the app**: `createRoot(el).render(<App />)` (React), `createApp(App).mount("#app")` (Vue), `mount(App, { target })` (Svelte). This is the composition root: providers, stores, the router and global styles are wired here or in `App`. It is the `spa-mount` candidate (for React, a row of the `react` pack).
- **Routing happens in the browser.** The server sends the same page for every URL, and a route table (`createBrowserRouter([...])`, `<Routes>`, Vue's `createRouter({ routes })`, TanStack's route tree) picks a component. The `router` candidate is that table (React Router's and TanStack's are rows of the `react` pack). Route paths on its lines are collected as `route` literals.
- **There is no backend in the unit.** The app calls one over HTTP. `server.proxy` in `vite.config` is the visible link in development (`proxy-prefix`, `proxy-target` literals), and `import.meta.env.VITE_*` usually holds the address in production. Only `VITE_`-prefixed variables reach the bundle, and they are public.
- **Everything is built into static files** (`dist/`). `public/` is copied unchanged. Library builds (`build.lib`) have no page and appear as `vite-library`.
- Vite also sits under other frameworks (SvelteKit, Nuxt, Remix/React Router, Astro, Vitest). A `vite.config` there makes this pack present, and the framework's own pack and guide take precedence: there is no `index.html`, so no `vite-app` fact. Where there is one, the app is one entity with its Node package (`detail.also: vite-app`).

## Entry points

- One real start per page: the visitor opens it. After that, work starts from the person (clicks, navigation), from timers and from server responses. Trace by route: URL -> route table -> page component -> its data calls.
- React components, hooks, Vue SFCs and Svelte components are not entry points: nearly every file is one. A component matters when a route names it or a provider wraps the app.

## Links a regex cannot see

- State: context providers, Redux/Zustand/Pinia stores, signals. The component that writes and the one that reads never import each other, only the store. Find stores first; they are the hubs.
- Lazy routes written as `lazy(() => import(...))` are found (it is an import). Routes generated from files by a plugin (TanStack Router, `vite-plugin-pages`, `unplugin-vue-router`) are a convention: read the plugin options in the config.
- `import.meta.glob(...)`, Vue's globally registered components, child route paths written without a leading `/`, and aliases given as an array or a computed value in `resolve.alias`.
- Events between distant components (event bus, `window` events, query cache invalidation).

## Story skeleton

Visitor opens the URL -> static host returns `index.html` -> the browser loads the entry module -> the app mounts with its providers -> the router matches the URL -> the page component renders -> it asks a hook/store/query client for data -> HTTP call to the backend (through the proxy in dev) -> state updates -> components render again. A click repeats the loop from "state" or from "router".

## Traps

- The app and the API it calls are different units, often different sources. Draw the HTTP call as a link out, with the path as its label.
- Do not make an entity per component. Group by feature folder, and name the entry, the router, the stores and the API client.
- Generated clients, route trees (`routeTree.gen.ts`) and `dist/` are output, not source. Add them to the source's `ignore` if git tracks them.
