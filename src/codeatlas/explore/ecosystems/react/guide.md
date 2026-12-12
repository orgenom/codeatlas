# Field guide: React

On where a `package.json` lists `react` as a dependency. Written for React 18 and 19 with React Router 6 or 7, or TanStack Router. True of any bundler (Vite, webpack, Parcel, Create React App). Under Next.js or Remix the framework mounts and routes: this pack then finds nothing and the framework's guide applies.

## How a React app is put together

- **One mount.** `createRoot(el).render(<App />)` (or `hydrateRoot` over server HTML, or the legacy `ReactDOM.render`) in the entry module is where React takes over the page. It is the composition root: providers, stores, the router and global styles are wired here or in `App`. The survey reports it as `spa-mount`.
- **Everything else is components.** A component is a function that returns markup; a hook is a function named `use...`. Nearly every file is one or the other, so neither is an entry candidate.
- **Routing is a table.** `createBrowserRouter([...])`, `<Routes>` with `<Route path>` rows, or TanStack's route tree ties URLs to components. The `router` candidate is that table. Paths written on a `<Route path="...">` line and in `createFileRoute("...")` are `route` literals. Object rows (`{ path: "/x", element }`) are collected only where the `vite` pack is on.
- **The backend is elsewhere.** The app calls it over HTTP. `fetch("/api/x")` with a plain root-relative path is a `route` literal with `role: consumer`: pair it with a server's route. Env names (`process.env.REACT_APP_*`, `import.meta.env.VITE_*`) are `env` literals; both come from the `js_literals` pack.

## Entry points

- The mount, once. After that, work starts from the person (clicks, navigation), timers, and server responses. Trace by route: URL -> route table -> page component -> its data calls.
- Tests and stories mount their own trees and are left out.

## Links a regex cannot see

- State: context providers, Redux, Zustand, Jotai, query caches. The component that writes and the one that reads never import each other, only the store. Find the stores first; they are the hubs.
- Props and children: which component renders which is in the JSX, not in a call. Imports show it roughly.
- Lazy routes written as `lazy(() => import("./x"))` are seen (it is an import). Routes generated from the file tree by a plugin are a convention: read the plugin's options.
- Child route paths without a leading `/`, clients other than `fetch` (`axios`, generated SDKs), and events between distant components (`window` events, an event bus).

## Story skeleton

Visitor opens the URL -> the page loads the entry module -> `createRoot` mounts the app inside its providers -> the router matches the URL -> the page component renders -> a hook, store or query client asks for data -> HTTP call to the backend -> state updates -> components render again. A click repeats the loop from "state" or from "router".

## Traps

- Do not make an entity per component. Group by feature folder, and name the entry, the router, the stores and the API client.
- React Native and server-rendered apps have no `createRoot`: no `spa-mount` is not a fault of the survey.
- A package that only lists `react` as a peer dependency is a component library, not an app: it has no mount and no router.
