"""The web packs: astro, nextjs, vite and react, on top of node, tsconfig and js_literals."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems
from codeatlas.explore.survey import survey_source


def _tree(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _names(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def _entries(result: dict[str, Any]) -> dict[tuple[str, str], dict[str, Any]]:
    return {(e["what"], e["path"]): e for e in result["entry_points"]}


def _literals(result: dict[str, Any], kind: str) -> set[tuple[str, str]]:
    return {(x["value"], x["path"]) for x in result["literals"] if x["kind"] == kind}


def _refs(result: dict[str, Any]) -> dict[tuple[str, str], str]:
    return {(r[0], r[1]): r[3] for r in result["references"]}


def _kinds(unit: dict[str, Any]) -> list[str]:
    """A unit's kind, and the kinds of the framework units folded into it."""
    return [unit["kind"], *unit["detail"].get("also", [])]


def _unit(result: dict[str, Any], kind: str) -> dict[str, Any]:
    return next(u for u in result["units"] if kind in _kinds(u))


PLAIN_NODE = {
    "package.json": '{"name": "tool", "dependencies": {"preact": "10", "astro": "5", "next": "15", "vite": "7"}}',
    "src/index.ts": 'import { a } from "./a";\nconst k = process.env.API_KEY;\n',
    "src/a.ts": "export const a = 1;\n",
    "src/pages/index.astro": "---\n---\n<Counter client:load />\n",
    "app/page.tsx": "export default function Page() { return null }\n",
    "index.html": '<script type="module" src="/src/index.ts"></script>\n',
}


def test_no_web_pack_without_its_config_file(tmp_path: Path) -> None:
    """A dependency, a pages folder or an index.html alone switches nothing on."""
    result = survey_source("n", _tree(tmp_path, PLAIN_NODE))
    assert _names(result) == {"node"}
    assert [_kinds(u) for u in result["units"]] == [["node-package"]]
    assert not result["literals"], "js_literals is on only where a pack requires it"
    assert not {"island", "app-pages", "spa-entry"} & {e["what"] for e in result["entry_points"]}


def test_the_packs_load_and_build_on_node() -> None:
    packs = ecosystems()
    for name, marker in (("astro", "astro.config.mjs"), ("nextjs", "next.config.ts"),
                         ("vite", "vite.config.ts")):  # fmt: skip
        pack = packs[name]
        assert pack.requires == ["node", "tsconfig", "js_literals"] and pack.guide is not None
        assert pack.present([f"web/{marker}"]) and not pack.present(["web/package.json"])
        assert all(rule.trigger and rule.trigger_kind for rule in pack.entries)
        assert len(pack.guide.read_text(encoding="utf-8").splitlines()) <= 42
    # One alias resolver, the tsconfig pack's, plus what only vite.config can say.
    resolvers = {r.resolve for name in ("astro", "nextjs", "vite") for r in packs[name].references}
    assert resolvers == {
        "node-relative",
        "tsconfig-alias",
        "astro-collection",
        "vite-html",
        "vite-alias",
    }
    # The shared rows have one owner, and it is never on by itself.
    owner = packs["js_literals"]
    assert {rule.kind for rule in owner.literals} == {"env", "route"}
    assert not owner.present(["package.json", "src/a.ts"])
    for name in ("astro", "nextjs", "vite", "react"):
        assert not [
            r
            for r in packs[name].literals
            if "fetch" in r.pattern or r.pattern.startswith("process")
        ]


def test_react_is_switched_on_by_the_dependency(tmp_path: Path) -> None:
    """A React app with no Vite: the mount and the router table are still found, tests aside."""
    result = survey_source("r", _tree(tmp_path, {
        "package.json": '{"name": "cra", "dependencies": {\n  "react": "^18.3.0",\n  "react-dom": "^18.3.0"\n}}',
        "src/index.jsx": "import { createRoot } from 'react-dom/client';\ncreateRoot(document.getElementById('root')).render(<App />);\n",
        "src/App.jsx": (
            "export function App() {\n  return (\n    <Routes>\n      <Route path=\"/\" element={<Home />} />\n"
            "      <Route path=\"/users/:id\" element={<User />} />\n    </Routes>\n  );\n}\n"
            "const load = () => fetch('/api/users');\nconst key = process.env.REACT_APP_KEY;\n"
        ),
        "src/App.test.jsx": "createRoot(el).render(<MemoryRouter><Routes><Route path=\"/t\" /></Routes></MemoryRouter>);\n",
    }))  # fmt: skip
    assert _names(result) == {"react", "node", "js_literals"}
    entries = _entries(result)
    assert entries[("spa-mount", "src/index.jsx")]["trigger_kind"] == "lifecycle"
    assert entries[("router", "src/App.jsx")]["trigger_kind"] == "person"
    assert not [path for _, path in entries if path == "src/App.test.jsx"], (
        "tests mount their own tree"
    )
    assert _literals(result, "route") == {
        ("/", "src/App.jsx"),
        ("/users/:id", "src/App.jsx"),
        ("/api/users", "src/App.jsx"),
    }
    assert _literals(result, "env") == {("REACT_APP_KEY", "src/App.jsx")}
    caller = next(x for x in result["literals"] if x["value"] == "/api/users")
    assert caller["role"] == "consumer"

    plain = survey_source("p", _tree(tmp_path / "plain", {
        "package.json": '{"name": "p", "dependencies": {"preact": "10", "react-is": "18"}}',
        "src/index.jsx": "createRoot(el).render(<App />);\n",
    }))  # fmt: skip
    assert "react" not in _names(plain) and plain["entry_points"] == []


# -- astro ----------------------------------------------------------------------------------

ASTRO = {
    "package.json": '{"name": "my-site", "scripts": {"build": "astro build"},\n "dependencies": {"astro": "5"}}',
    "astro.config.mjs": (
        "import { defineConfig, envField } from 'astro/config';\n"
        "import react from '@astrojs/react';\nimport mdx from '@astrojs/mdx';\n"
        "import node from '@astrojs/node';\nimport { fileURLToPath } from 'node:url';\n"
        "export default defineConfig({\n  site: 'https://example.org',\n  output: 'static',\n"
        "  adapter: node({ mode: 'standalone' }),\n  integrations: [react(), mdx()],\n"
        "  env: { schema: {\n    API_URL: envField.string({ context: 'server', access: 'secret' }),\n  } },\n"
        "});\n"
    ),
    "tsconfig.json": (
        '{\n  // Astro presets\n  "extends": "astro/tsconfigs/strict",\n  "compilerOptions": {\n'
        '    "baseUrl": ".",\n    "paths": { "@/*": ["src/*"], "@components/*": ["src/components/*"], },\n  }\n}\n'
    ),
    "src/pages/index.astro": (
        "---\nimport Base from '@/layouts/Base.astro';\nimport Counter from '@components/Counter';\n"
        "import { getCollection } from 'astro:content';\nconst posts = await getCollection('blog');\n"
        "const key = import.meta.env.PUBLIC_KEY;\nconst dev = import.meta.env.DEV;\n---\n"
        "<Base>\n  <Counter client:visible />\n  <Counter client:load />\n  <Avatar server:defer />\n</Base>\n"
    ),
    "src/pages/about.md": "---\nlayout: ../layouts/Base.astro\ntitle: About\n---\nHello.\n",
    "src/pages/guide.mdx": "---\nlayout: '@/layouts/Base.astro'\n---\nimport Counter from '../components/Counter.tsx';\n\n<Counter client:idle />\n",
    "src/pages/blog/index.astro": "---\n---\n<ul />\n",
    "src/pages/blog/[slug].astro": (
        "---\nimport { getCollection, getEntry } from 'astro:content';\n"
        "export async function getStaticPaths() { return (await getCollection('blog')).map((p) => ({ params: { slug: p.id } })); }\n"
        "const author = await getEntry('authors', 'ana');\n---\n<article />\n"
    ),
    "src/pages/[...rest].astro": "---\nexport const prerender = false;\n---\n<p>404</p>\n",
    "src/pages/rss.xml.ts": "export async function GET() { return new Response('') }\n",
    "src/pages/api/subscribe.ts": "export const prerender = false;\nexport const POST = async () => new Response('ok');\n",
    "src/pages/_draft.astro": "---\n---\n",
    "src/pages/blog/_card.astro": "---\n---\n",
    "src/layouts/Base.astro": "---\n---\n<html><slot /></html>\n",
    "src/components/Counter.tsx": (
        "export default function Counter() {\n  const send = () => fetch('/api/subscribe', { method: 'POST' });\n"
        "  const other = fetch(`/api/${id}`);\n  return null;\n}\n"
    ),
    "src/content.config.ts": (
        "import { defineCollection, z } from 'astro:content';\nimport { glob } from 'astro/loaders';\n"
        "const blog = defineCollection({\n  loader: glob({ pattern: '**/*.md', base: './src/content/blog' }),\n"
        "  schema: z.object({ title: z.string() }),\n});\n"
        "export const collections = {\n  blog,\n  authors: defineCollection({ loader: glob({ pattern: '*.json', base: './src/data' }) }),\n};\n"
    ),
    "src/content/blog/hello.md": "---\ntitle: Hello\n---\nHi.\n",
    "src/middleware.ts": "import { defineMiddleware } from 'astro:middleware';\nexport const onRequest = defineMiddleware((ctx, next) => next());\n",
    "src/actions/index.ts": "import { defineAction } from 'astro:actions';\nexport const server = { like: defineAction({ handler: async () => 1 }) };\n",
    "integrations/stamp.ts": "export default () => ({ name: 'stamp', hooks: {\n  'astro:build:done': async () => {},\n} });\n",
    "db/config.ts": "import { defineDb } from 'astro:db';\nexport default defineDb({ tables: {} });\n",
    ".astro/types.d.ts": "// generated\n",
}  # fmt: skip


def test_astro_site_unit_and_what_the_config_states(tmp_path: Path) -> None:
    result = survey_source("a", _tree(tmp_path, ASTRO))
    assert _names(result) >= {"astro", "node", "tsconfig", "js_literals"}
    # One entity: the site is the Node package it lives in, with what the config adds.
    assert [_kinds(u) for u in result["units"]] == [["node-package", "astro-site"]]
    site = _unit(result, "astro-site")
    assert (site["name"], site["path"], site["manifest"]) == ("my-site", ".", "package.json")
    assert site["tech"] == ["javascript", "astro", "react", "mdx"]
    assert site["detail"] == {
        "also": ["astro-site"],
        "output": "static",
        "adapter": "@astrojs/node",
        "integrations": ["@astrojs/react", "@astrojs/mdx"],
        "site": "https://example.org",
    }
    assert [(r["kind"], r["name"], r["path"]) for r in result["runtime"]] == [
        ("datastore", "astro:db", "db/config.ts")
    ]
    languages = {x["language"]: x for x in result["languages"]}
    assert languages["mdx"]["role"] == "docs" and languages["astro"]["code"]
    # Generated types are left out, and the survey says which rule did it.
    assert not any(f.startswith(".astro/") for f in result["files"])
    assert {d["rule"] for d in result["ignored"]} & {"astro pack", ".astro"}


def test_astro_entry_candidates_are_one_per_surface(tmp_path: Path) -> None:
    entries = _entries(survey_source("a", _tree(tmp_path, ASTRO)))
    endpoints = entries[("endpoints", "src/pages/api/subscribe.ts")]
    assert (endpoints["name"], endpoints["count"], endpoints["trigger_kind"]) == (
        "2 endpoints",
        2,
        "request",
    )
    assert entries[("http-middleware", "src/middleware.ts")]["trigger_kind"] == "request"
    assert entries[("server-actions", "src/actions/index.ts")]["trigger_kind"] == "request"
    content = entries[("content-collections", "src/content.config.ts")]
    assert (content["name"], content["count"], content["trigger_kind"]) == (
        "blog, authors",
        2,
        "data",
    )
    # Two directives in one file are one candidate with a count, named by the file.
    island = entries[("island", "src/pages/index.astro")]
    assert (island["name"], island["count"], island["trigger_kind"]) == (
        "src/pages/index.astro",
        2,
        "lifecycle",
    )
    assert ("island", "src/pages/guide.mdx") in entries
    assert entries[("server-island", "src/pages/index.astro")]["trigger_kind"] == "request"
    on_demand = {path for what, path in entries if what == "on-demand-route"}
    assert on_demand == {"src/pages/[...rest].astro", "src/pages/api/subscribe.ts"}
    assert entries[("integration-hook", "integrations/stamp.ts")]["trigger_kind"] == "pipeline"
    # The node pack already counts the pages. This pack does not say it again.
    assert len([e for e in entries.values() if e["what"] == "pages"]) == 1
    assert all(e["trigger"] and e["trigger_kind"] for e in entries.values())


def test_astro_routes_and_other_literals(tmp_path: Path) -> None:
    result = survey_source("a", _tree(tmp_path, ASTRO))
    assert _literals(result, "route") == {
        ("/", "src/pages/index.astro"),
        ("/about", "src/pages/about.md"),
        ("/guide", "src/pages/guide.mdx"),
        ("/blog", "src/pages/blog/index.astro"),
        ("/blog/[slug]", "src/pages/blog/[slug].astro"),
        ("/[...rest]", "src/pages/[...rest].astro"),
        ("/rss.xml", "src/pages/rss.xml.ts"),
        ("/api/subscribe", "src/pages/api/subscribe.ts"),
        ("/api/subscribe", "src/components/Counter.tsx"),  # the caller: fetch("/api/subscribe")
    }
    assert _literals(result, "astro-content-collection") == {
        ("blog", "src/content.config.ts"),
        ("authors", "src/content.config.ts"),
        ("blog", "src/pages/index.astro"),
        ("blog", "src/pages/blog/[slug].astro"),
        ("authors", "src/pages/blog/[slug].astro"),
    }
    assert _literals(result, "env") == {
        ("PUBLIC_KEY", "src/pages/index.astro"),
        ("API_URL", "astro.config.mjs"),
    }


def test_astro_references_resolve_to_paths(tmp_path: Path) -> None:
    refs = _refs(survey_source("a", _tree(tmp_path, ASTRO)))
    assert refs[("src/pages/index.astro", "src/layouts/Base.astro")] == "path"  # @/ alias
    assert refs[("src/pages/index.astro", "src/components/Counter.tsx")] == "path"  # @components/
    assert refs[("src/pages/about.md", "src/layouts/Base.astro")] == "path"  # frontmatter layout
    assert refs[("src/pages/guide.mdx", "src/layouts/Base.astro")] == "path"  # aliased layout
    assert refs[("src/pages/guide.mdx", "src/components/Counter.tsx")] == "path"  # import in mdx
    assert refs[("src/pages/index.astro", "src/content.config.ts")] == "name"  # getCollection
    assert refs[("src/pages/blog/[slug].astro", "src/content.config.ts")] == "name"
    assert not any(
        "astro:content" in target or target.startswith("node_modules") for _, target in refs
    )


def test_astro_legacy_content_config_and_src_dir(tmp_path: Path) -> None:
    _tree(tmp_path, {
        "site/package.json": '{"name": "docs"}',
        "site/astro.config.ts": "export default { srcDir: './app', output: 'server' };\n",
        "site/app/pages/index.astro": "---\n---\n",
        "site/app/content/config.ts": "export const collections = { 'release-notes': notes };\n",
        "site/app/middleware/index.ts": "export const onRequest = (c, next) => next();\n",
        "other/src/pages/x.astro": "---\n---\n",
    })  # fmt: skip
    result = survey_source("a", tmp_path)
    site = _unit(result, "astro-site")
    assert (site["name"], site["path"]) == ("docs", "site")
    assert site["detail"] == {"also": ["astro-site"], "output": "server"}
    entries = _entries(result)
    assert entries[("content-collections", "site/app/content/config.ts")]["name"] == "release-notes"
    assert ("http-middleware", "site/app/middleware/index.ts") in entries
    # Only files of the site are routes: `other/` has no astro.config above it.
    assert _literals(result, "route") == {("/", "site/app/pages/index.astro")}


# -- next.js --------------------------------------------------------------------------------

NEXT = {
    "package.json": '{"name": "shop", "dependencies": {"next": "16", "react": "19"}}',
    "next.config.ts": "export default { output: 'standalone' };\n",
    "next-env.d.ts": "/// <reference types=\"next\" />\n",
    ".next/server/app/page.js": "x\n",
    "tsconfig.json": '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }\n',
    "src/proxy.ts": "export function proxy(request) {}\nexport const config = { matcher: '/account/:path*' };\n",
    "src/instrumentation.ts": "export async function register() {}\n",
    "src/app/layout.tsx": "import './globals.css';\nexport default function Root({ children }) { return children }\n",
    "src/app/page.tsx": "import { Cart } from '@/components/cart';\nimport { db } from '@/lib/db';\nexport default function Home() { return <Cart /> }\n",
    "src/app/loading.tsx": "export default function Loading() { return null }\n",
    "src/app/not-found.tsx": "export default function NotFound() { return null }\n",
    "src/app/(shop)/layout.tsx": "export default function L({ children }) { return children }\n",
    "src/app/(shop)/products/[id]/page.tsx": "export default function Product() { return null }\n",
    "src/app/(shop)/products/[id]/error.tsx": "'use client';\nexport default function E() { return null }\n",
    "src/app/(shop)/cart/page.tsx": "export default function CartPage() { return null }\n",
    "src/app/docs/[[...slug]]/page.mdx": "# Docs\n",
    "src/app/@modal/(.)products/[id]/page.tsx": "export default function Peek() { return null }\n",
    "src/app/_internal/page.tsx": "export default function Hidden() { return null }\n",
    "src/app/api/checkout/route.ts": (
        "import { revalidateTag } from 'next/cache';\n"
        "export async function POST() { revalidateTag('cart'); return Response.json({}) }\n"
    ),
    "src/app/api/health/route.ts": "export const GET = () => new Response('ok');\n",
    "src/app/actions.ts": (
        "'use server';\nimport { db } from '@/lib/db';\n"
        "export async function addToCart() { await db.add(); }\n"
    ),
    "src/components/cart.tsx": (
        '"use client";\nimport { addToCart } from "@/app/actions";\n'
        "export function Cart() {\n  const pay = () => fetch('/api/checkout', { method: 'POST' });\n"
        "  const key = process.env.NEXT_PUBLIC_STRIPE_KEY;\n  return null;\n}\n"
    ),
    "src/lib/db.ts": "const url = process.env.DATABASE_URL;\nconst mode = process.env.NODE_ENV;\nexport const db = { add: async () => {} };\n",
    "pages/api/legacy/[id].ts": "export default function handler(req, res) { res.end() }\n",
    "pages/old/index.tsx": "export default function Old() { return null }\n",
    "pages/_app.tsx": "export default function App({ Component }) { return <Component /> }\n",
}  # fmt: skip


def test_next_app_unit_counts_what_wraps_and_what_crosses_the_boundary(tmp_path: Path) -> None:
    result = survey_source("n", _tree(tmp_path, NEXT))
    assert _names(result) >= {"nextjs", "node", "tsconfig", "js_literals", "react"}
    assert [_kinds(u) for u in result["units"]] == [["node-package", "next-app"]]
    app = _unit(result, "next-app")
    assert (app["name"], app["path"], app["manifest"]) == ("shop", ".", "package.json")
    assert app["detail"] == {
        "also": ["next-app"],
        "special_files": {"error": 1, "layout": 2, "loading": 1, "not-found": 1},
        "routers": ["app", "pages"],
        "output": "standalone",
        "client_files": 2,
        "server_action_files": 1,
    }
    assert not any(f.startswith(".next/") or f == "next-env.d.ts" for f in result["files"])
    assert {d["rule"] for d in result["ignored"]} >= {
        "nextjs pack",
        "nextjs pack, beside next.config.*",
    }


def test_next_entry_candidates_are_one_per_surface(tmp_path: Path) -> None:
    entries = _entries(survey_source("n", _tree(tmp_path, NEXT)))
    pages = entries[("app-pages", "src/app/(shop)/cart/page.tsx")]
    assert (pages["name"], pages["count"], pages["trigger_kind"]) == (
        "4 pages under src/app",
        4,
        "request",
    )
    handlers = entries[("route-handlers", "src/app/api/checkout/route.ts")]
    assert (handlers["count"], handlers["trigger_kind"]) == (2, "request")
    assert entries[("api-routes", "pages/api/legacy/[id].ts")]["trigger_kind"] == "request"
    assert entries[("pages", "pages")]["name"] == "1 pages"
    assert entries[("http-middleware", "src/proxy.ts")]["trigger_kind"] == "request"
    assert entries[("instrumentation", "src/instrumentation.ts")]["trigger_kind"] == "lifecycle"
    assert entries[("server-actions", "src/app/actions.ts")]["trigger_kind"] == "request"
    # "use client" marks most interactive components. It is counted, never an entry.
    assert not any(path == "src/components/cart.tsx" for _, path in entries)


def test_next_go_routes_and_go_proxy(tmp_path: Path) -> None:
    # Next 16.5 (experimental.goRoutes): `route.go` is a route handler, `proxy.go` the proxy.
    files = {
        "package.json": '{"name": "web", "dependencies": {"next": "16.5"}}',
        "next.config.ts": "export default { experimental: { goRoutes: true } };\n",
        "app/page.tsx": "export default function Home() { return null }\n",
        "app/api/hello/route.go": "package route\n\nfunc GET(w http.ResponseWriter, r *http.Request) {}\n",
        "proxy.go": "package proxy\n\nfunc Proxy(w http.ResponseWriter, r *http.Request) {}\n",
    }
    result = survey_source("n", _tree(tmp_path, files))
    entries = _entries(result)
    assert entries[("route-handlers", "app/api/hello/route.go")]["trigger_kind"] == "request"
    assert ("http-middleware", "proxy.go") in entries
    assert ("/api/hello", "app/api/hello/route.go") in _literals(result, "route")


def test_next_routes_come_from_file_paths(tmp_path: Path) -> None:
    result = survey_source("n", _tree(tmp_path, NEXT))
    assert _literals(result, "route") == {
        ("/", "src/app/page.tsx"),
        ("/products/[id]", "src/app/(shop)/products/[id]/page.tsx"),  # the group adds no segment
        ("/cart", "src/app/(shop)/cart/page.tsx"),
        ("/docs/[[...slug]]", "src/app/docs/[[...slug]]/page.mdx"),
        ("/api/checkout", "src/app/api/checkout/route.ts"),
        ("/api/health", "src/app/api/health/route.ts"),
        ("/api/legacy/[id]", "pages/api/legacy/[id].ts"),
        ("/old", "pages/old/index.tsx"),
        ("/api/checkout", "src/components/cart.tsx"),  # the caller
    }
    assert _literals(result, "env") == {
        ("NEXT_PUBLIC_STRIPE_KEY", "src/components/cart.tsx"),
        ("DATABASE_URL", "src/lib/db.ts"),
    }
    assert _literals(result, "nextjs-cache-tag") == {("cart", "src/app/api/checkout/route.ts")}


def test_next_alias_imports_resolve(tmp_path: Path) -> None:
    refs = _refs(survey_source("n", _tree(tmp_path, NEXT)))
    assert refs[("src/app/page.tsx", "src/components/cart.tsx")] == "path"
    assert refs[("src/app/page.tsx", "src/lib/db.ts")] == "path"
    assert refs[("src/components/cart.tsx", "src/app/actions.ts")] == "path"
    assert refs[("src/app/actions.ts", "src/lib/db.ts")] == "path"
    assert not any(origin == "src/app/api/checkout/route.ts" for origin, _ in refs), (
        "next/cache is a package"
    )


def test_next_middleware_at_the_root_and_pages_under_src(tmp_path: Path) -> None:
    _tree(tmp_path, {
        "package.json": '{"name": "blog"}',
        "next.config.mjs": "export default {};\n",
        "middleware.js": "export function middleware() {}\n",
        "src/pages/index.jsx": "export default () => null;\n",
        "src/pages/posts/[slug].jsx": "export default () => null;\n",
        "src/pages/api/hello.js": "export default (req, res) => res.end();\n",
    })  # fmt: skip
    result = survey_source("n", tmp_path)
    entries = _entries(result)
    assert ("http-middleware", "middleware.js") in entries
    assert ("api-routes", "src/pages/api/hello.js") in entries
    # `src/pages` is the node pack's "pages" line. It is said once.
    assert len([e for e in result["entry_points"] if e["what"] == "pages"]) == 1
    assert _unit(result, "next-app")["detail"] == {"also": ["next-app"], "routers": ["pages"]}
    assert {value for value, _ in _literals(result, "route")} == {
        "/",
        "/posts/[slug]",
        "/api/hello",
    }


# -- vite -----------------------------------------------------------------------------------

VITE = {
    "package.json": '{"name": "dash", "dependencies": {"react": "19", "react-router-dom": "7"}}',
    "vite.config.ts": (
        "import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\n"
        "import path from 'node:path';\n"
        "export default defineConfig({\n  plugins: [react()],\n"
        "  resolve: {\n    alias: {\n      '@': path.resolve(__dirname, './src'),\n    },\n  },\n"
        "  server: {\n    proxy: {\n      '/api': {\n        target: 'http://localhost:8000',\n        changeOrigin: true,\n      },\n"
        "      '/ws': 'ws://localhost:8001',\n    },\n  },\n});\n"
    ),
    "tsconfig.json": '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }\n',
    "tsconfig.app.json": '{ "compilerOptions": { "paths": { "~lib/*": ["./src/lib/*"] } } }\n',
    "index.html": (
        '<!doctype html>\n<html>\n  <body>\n    <div id="root"></div>\n'
        '    <script type="module" src="/src/main.tsx"></script>\n'
        '    <script src="https://cdn.example.com/analytics.js"></script>\n  </body>\n</html>\n'
    ),
    "public/embed.html": '<script type="module" src="/src/main.tsx"></script>\n',
    "src/main.tsx": (
        "import { createRoot } from 'react-dom/client';\nimport { RouterProvider } from 'react-router-dom';\n"
        "import { router } from '@/router';\n"
        "createRoot(document.getElementById('root')!).render(<RouterProvider router={router} />);\n"
    ),
    "src/router.tsx": (
        "import { createBrowserRouter } from 'react-router-dom';\nimport { Home } from '@/pages/Home';\n"
        "import { api } from '~lib/api';\n"
        "export const router = createBrowserRouter([\n  { path: '/', element: <Home /> },\n"
        "  {\n    path: '/users/:id',\n    lazy: () => import('./pages/User'),\n    children: [{ path: 'edit' }],\n  },\n"
        "  { path: '*', element: null },\n]);\n"
    ),
    "src/pages/Home.tsx": (
        "import { api } from '~lib/api';\n"
        "export function Home() {\n  const options = { path: 'not-a-route' };\n  return null;\n}\n"
    ),
    "src/pages/User.tsx": "export function Component() { return null }\n",
    "src/lib/api.ts": (
        "const base = import.meta.env.VITE_API_URL;\nconst dev = import.meta.env.DEV;\n"
        "export const api = { users: () => fetch('/api/users') };\n"
    ),
}  # fmt: skip


def test_vite_app_starts_at_the_html_page(tmp_path: Path) -> None:
    result = survey_source("v", _tree(tmp_path, VITE))
    assert _names(result) >= {"vite", "react", "node", "tsconfig", "js_literals"}
    app = _unit(result, "vite-app")
    assert (app["name"], app["path"], app["tech"]) == (
        "dash",
        ".",
        ["javascript", "react", "typescript", "vite"],
    )
    assert app["detail"] == {
        "also": ["ts-project", "ts-project", "vite-app"],  # tsconfig.json and tsconfig.app.json
        "solution": True,
        "plugins": ["@vitejs/plugin-react"],
        "pages": ["index.html"],
    }
    entries = _entries(result)
    page = entries[("spa-entry", "index.html")]
    assert (page["name"], page["line"], page["trigger_kind"]) == ("src/main.tsx", 5, "request")
    assert ("spa-entry", "public/embed.html") not in entries, "public/ is copied, not built"
    # The mount and the router table are the react pack's rows: said once, not by both packs.
    assert entries[("spa-mount", "src/main.tsx")]["trigger_kind"] == "lifecycle"
    assert len([e for e in result["entry_points"] if e["what"] in ("spa-mount", "router")]) == 3
    router = entries[("router", "src/router.tsx")]
    assert (router["count"], router["trigger_kind"]) == (1, "person")
    assert ("router", "src/main.tsx") in entries  # <RouterProvider>
    assert not any(path.startswith("src/pages/") for _, path in entries), (
        "components are not entries"
    )


def test_vite_literals_tie_the_app_to_its_backend(tmp_path: Path) -> None:
    result = survey_source("v", _tree(tmp_path, VITE))
    assert _literals(result, "route") == {
        ("/", "src/router.tsx"),
        ("/users/:id", "src/router.tsx"),
        ("*", "src/router.tsx"),
        ("/api/users", "src/lib/api.ts"),
    }
    assert _literals(result, "env") == {("VITE_API_URL", "src/lib/api.ts")}
    assert _literals(result, "route-prefix") == {
        ("/api", "vite.config.ts"),
        ("/ws", "vite.config.ts"),
    }
    assert _literals(result, "http-call") == {
        ("http://localhost:8000", "vite.config.ts"),
        ("ws://localhost:8001", "vite.config.ts"),
    }


def test_vite_references_from_html_and_aliases(tmp_path: Path) -> None:
    refs = _refs(survey_source("v", _tree(tmp_path, VITE)))
    assert refs[("index.html", "src/main.tsx")] == "path"
    assert refs[("src/main.tsx", "src/router.tsx")] == "path"  # '@' from vite.config
    assert refs[("src/router.tsx", "src/pages/Home.tsx")] == "path"
    assert refs[("src/router.tsx", "src/lib/api.ts")] == "path"  # paths in tsconfig.app.json
    assert refs[("src/router.tsx", "src/pages/User.tsx")] == "path"  # lazy import, by the node pack
    assert not any(target.endswith("analytics.js") for _, target in refs)
    # Each import is counted once: `~lib/api` by the tsconfig pack alone, `@/...` by vite alone.
    counts = {(r[0], r[1]): r[4] for r in survey_source("v2", tmp_path)["references"]}
    assert counts[("src/router.tsx", "src/lib/api.ts")] == 1
    assert counts[("src/pages/Home.tsx", "src/lib/api.ts")] == 1
    assert counts[("src/main.tsx", "src/router.tsx")] == 1


def test_vite_under_another_framework_is_not_an_app(tmp_path: Path) -> None:
    """A vite.config with no page that loads a module: a library, or a framework's own build."""
    _tree(tmp_path, {
        "kit/package.json": '{"name": "kit"}',
        "kit/vite.config.ts": "import { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit()] };\n",
        "kit/src/routes/+page.svelte": "<h1>hi</h1>\n",
        "lib/package.json": '{"name": "ui"}',
        "lib/vite.config.ts": "export default {\n  build: {\n    lib: { entry: 'src/index.ts' },\n  },\n};\n",
        "lib/src/index.ts": "export const x = 1;\n",
    })  # fmt: skip
    result = survey_source("v", tmp_path)
    assert "vite" in _names(result)
    kinds = {(kind, u["path"]) for u in result["units"] for kind in _kinds(u)}
    assert ("vite-library", "lib") in kinds
    assert not any(kind == "vite-app" for kind, _ in kinds)
    assert not any(e["what"].startswith("spa-") for e in result["entry_points"])


def test_two_stacks_in_one_source_do_not_count_an_import_twice(tmp_path: Path) -> None:
    """Aliases are the tsconfig pack's. No web pack answers for the same import again."""
    _tree(tmp_path, {
        "web/package.json": '{"name": "web"}',
        "web/next.config.js": "module.exports = {};\n",
        "web/jsconfig.json": '{ "compilerOptions": { "baseUrl": "." } }\n',
        "web/app/page.jsx": "import { nav } from 'lib/nav';\nexport default () => nav;\n",
        "web/lib/nav.js": "export const nav = 1;\n",
        "admin/package.json": '{"name": "admin"}',
        "admin/vite.config.js": "export default { resolve: { alias: { '@': '/src' } } };\n",
        "admin/index.html": '<script type="module" src="./src/main.js"></script>\n',
        "admin/src/main.js": "import { createApp } from 'vue';\nimport App from '@/App.vue';\ncreateApp(App).mount('#app');\n",
        "admin/src/App.vue": "<template><div /></template>\n",
        "site/package.json": '{"name": "site"}',
        "site/astro.config.mjs": "export default {};\n",
        "site/tsconfig.json": '{ "compilerOptions": { "paths": { "~/*": ["src/*"] } } }\n',
        "site/src/pages/index.astro": "---\nimport Base from '~/Base.astro';\n---\n<Base />\n",
        "site/src/Base.astro": "---\n---\n<slot />\n",
    })  # fmt: skip
    result = survey_source("m", tmp_path)
    assert _names(result) >= {"astro", "nextjs", "vite", "node", "tsconfig"}
    counts = {(r[0], r[1]): r[4] for r in result["references"]}
    assert counts == {
        ("web/app/page.jsx", "web/lib/nav.js"): 1,  # baseUrl import
        ("admin/index.html", "admin/src/main.js"): 1,
        ("admin/src/main.js", "admin/src/App.vue"): 1,
        ("site/src/pages/index.astro", "site/src/Base.astro"): 1,
    }
    assert {(tuple(_kinds(u)), u["path"]) for u in result["units"]} == {
        (("node-package", "next-app"), "web"),
        (("node-package", "vite-app"), "admin"),
        (("node-package", "astro-site"), "site"),
    }
    assert _literals(result, "route") == {
        ("/", "web/app/page.jsx"),
        ("/", "site/src/pages/index.astro"),
    }
    assert ("spa-mount", "admin/src/main.js") in _entries(result)
