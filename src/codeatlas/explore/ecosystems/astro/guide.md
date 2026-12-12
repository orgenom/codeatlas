# Field guide: Astro

True of every Astro site (written for Astro 5 and 6; older sites differ where noted), and not something the survey can decide for you.

## How an Astro site is put together

- **The folder layout is the architecture.** `src/pages/` is the route table: every `.astro`, `.md`, `.mdx` or `.html` file there is a page, and its path is its URL (`blog/[slug].astro` is `/blog/[slug]`, `[...rest]` catches the rest). A `.ts`/`.js` file there is an **endpoint** (`rss.xml.ts` answers `/rss.xml` with its exported `GET`). Names starting with `_` are not routes. The survey lists each as a `route` literal.
- **An `.astro` file is two programs.** The part between the `---` fences runs on the server, once per render, and never reaches the browser. The template below it becomes HTML. A plain `<script>` tag in the template is the only part that runs in the browser.
- **Build time or request time is a setting, not a property of the code.** With `output: "static"` (the default) every page and endpoint runs once, during `astro build`, and visitors get files. A route with `export const prerender = false`, or everything under `output: "server"`, runs per request and needs an adapter (`@astrojs/node`, `vercel`, ...). The unit's `detail.output` and `detail.adapter`, and the `on-demand-route` candidates, say which.
- **Islands.** A React/Vue/Svelte component is rendered to HTML on the server and ships no JavaScript unless it carries `client:load`, `client:idle`, `client:visible`, `client:media` or `client:only`. Each `island` candidate is a place where code really runs in the browser. `server:defer` is the reverse: a piece of the page fetched from the server after load.
- **Content collections are the data layer.** `src/content.config.ts` (before Astro 5: `src/content/config.ts`) declares named collections with a loader (`glob({ base, pattern })`, `file()`, or a custom one calling an API) and a zod schema. Pages read them with `getCollection("name")` / `getEntry`. The survey points those calls at the config file by name; the Markdown entries themselves are data, reached through the loader.
- **Layouts and components are only conventions** (`src/layouts`, `src/components`). A layout is a component with a `<slot />`. Markdown pages name theirs in frontmatter (`layout: ../layouts/Post.astro`).
- **`astro.config.*` wires the build**: integrations (UI frameworks, `mdx`, `sitemap`, ...), the adapter, `site`, redirects, i18n, the env schema (`envField`). `src/middleware.ts` (`onRequest`) wraps every render. `src/actions/index.ts` holds typed server functions that forms and client scripts call.

## Entry points

- Pages are the real starts: "a visitor opens `/blog/x`" (or, for a static site, "the build renders every page"). Dynamic pages get their list of URLs from `getStaticPaths()`, usually by reading a collection: that call is the link from content to routes.
- Endpoints, middleware, actions, on-demand routes and server islands start on a request. Islands start in the browser. Integration hooks (`astro:build:done` ...) start inside the build.
- `getStaticPaths`, `GET`, `onRequest` are names the framework calls. Nothing in the code calls them.

## Links a regex cannot see

- A page's URL, and which layout wraps it when it is passed as a component, not imported by a fixed path.
- `import.meta.glob("../posts/*.md")` and loaders: files reached by pattern. Template slots and props. `Astro.locals` set in middleware and read in pages. `astro:` virtual modules (`astro:content`, `astro:actions`, `astro:env`). Integrations that inject routes (`injectRoute`) add URLs with no file under `pages`.
- Aliases (`@/x`) are resolved from `tsconfig.json` `paths` by the `tsconfig` pack; an alias defined only in `vite.resolve.alias` is missed. The site is one entity with its Node package (`detail.also: astro-site`); env names and `fetch("/api/x")` callers come from `js_literals`.

## Story skeleton

Static: `astro build` -> content config loads collections -> for each file in `src/pages`: `getStaticPaths` -> frontmatter runs (reads collections, fetches data) -> layout + components render to HTML -> `dist/` -> a host serves files -> the browser hydrates islands.
On demand: request -> adapter -> middleware `onRequest` -> route match -> frontmatter / endpoint handler -> (actions, stores, APIs) -> HTML or JSON -> islands hydrate, server islands fetch.

## Traps

- Do not draw a static site as a server. If nothing is `prerender = false` and `output` is static, there is no runtime backend: the "server" code is a build step. Write its flows as a build pipeline.
- Do not make an entity per page or per component. Group by section of the site, and name layouts, the content config and the few data helpers.
- Content (`src/content`, `src/data`) is usually most of the files and none of the logic. Keep it as one data entity per collection, or ignore it.
- `public/` is copied as is. `.astro/` and `dist/` are generated: the survey ignores them.
