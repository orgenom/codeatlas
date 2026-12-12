"""More file-routed web packs: nuxt, sveltekit, remix (and React Router framework mode), vue."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems
from codeatlas.explore.survey import survey_source

MINE = {"nuxt", "sveltekit", "remix", "vue"}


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


def _unit(result: dict[str, Any], kind: str) -> dict[str, Any]:
    return next(u for u in result["units"] if u["kind"] == kind)


# A React SPA with a pages folder, a routes folder and lookalike file names, and no framework.
PLAIN_NODE = {
    "package.json": '{"name": "tool", "dependencies": {"react": "18", "react-router": "7", "svelte": "5"}}',
    "svelte.config.js": "import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';\nexport default { preprocess: vitePreprocess() };\n",
    "src/routes/+page.svelte": "<h1>not a kit app</h1>\n",
    "src/main.ts": 'import { createApp } from "h3";\nconst app = createApp();\nconst k = env.NOT_COLLECTED;\n',
    "app/root.tsx": "export default function Root() { return null }\n",
    "app/routes/_index.tsx": "export const loader = async () => null;\nexport default function Home() { return null }\n",
    "pages/index.vue": "<template><div /></template>\n",
    "server/api/hello.get.ts": "export default defineEventHandler(() => 'hi');\n",
}


def test_nothing_switches_on_without_its_marker_or_dependency(tmp_path: Path) -> None:
    result = survey_source("n", _tree(tmp_path, PLAIN_NODE))
    assert not MINE & _names(result)
    assert {u["kind"] for u in result["units"]} == {"node-package"}
    assert not result["literals"] and not result["entry_points"]


def test_the_packs_load_with_their_presence_rules() -> None:
    packs = ecosystems()
    for name in MINE:
        pack = packs[name]
        assert pack.guide is not None and "node" in pack.requires
        assert len(pack.guide.read_text(encoding="utf-8").splitlines()) <= 42
        assert all(rule.trigger and rule.trigger_kind for rule in pack.entries)
    assert packs["nuxt"].requires == ["node", "tsconfig", "vue"]
    assert packs["nuxt"].present(["web/nuxt.config.ts"]) and not packs["nuxt"].present(
        ["web/package.json"]
    )

    def read(text: str) -> Any:
        return lambda path: text

    kit, remix, vue = packs["sveltekit"], packs["remix"], packs["vue"]
    assert kit.present(["svelte.config.js"], read("import adapter from '@sveltejs/adapter-auto';"))
    assert not kit.present(["svelte.config.js"], read("export default { preprocess: [] };"))
    assert not kit.present(["package.json"], read('"@sveltejs/kit": "2"'))
    assert remix.present(["package.json"], read('{"dependencies": {"@remix-run/react": "2"}}'))
    assert remix.present(
        ["a/package.json"], read('{"devDependencies": {"@react-router/dev": "7"}}')
    )
    assert not remix.present(["package.json"], read('{"dependencies": {"react-router": "7"}}'))
    assert vue.present(["package.json"], read('{"dependencies": {"vue": "^3.4"}}'))
    assert not vue.present(
        ["package.json"], read('{"dependencies": {"vue-tsc": "2", "nuxt": "3"}}')
    )


# -- nuxt -----------------------------------------------------------------------------------

NUXT = {
    "package.json": '{"name": "shop", "scripts": {"dev": "nuxt dev"}, "dependencies": {"nuxt": "^4.0.0", "vue": "^3.5.0", "vue-router": "^4.5.0"}}',
    "nuxt.config.ts": (
        "export default defineNuxtConfig({\n"
        "  modules: ['@pinia/nuxt', ['@nuxtjs/i18n', { locales: ['en'] }]],\n"
        "  runtimeConfig: {\n"
        "    apiSecret: process.env.API_SECRET, // server only\n"
        "    redis: { host: '' },\n"
        "    public: { apiBase: '/api' },\n"
        "  },\n"
        "  nitro: { preset: 'node-server' },\n"
        "})\n"
    ),
    "tsconfig.json": '{ "extends": "./.nuxt/tsconfig.json" }\n',
    "app/app.vue": "<template><NuxtLayout><NuxtPage /></NuxtLayout></template>\n",
    "app/error.vue": "<template><p>error</p></template>\n",
    "app/pages/index.vue": (
        "<script setup lang=\"ts\">\nimport { money } from '~/lib/money'\nimport type { Product } from '#shared/types/product'\n"
        "const cart = useCart()\nconst { data } = await useFetch('/api/products')\n</script>\n"
        "<template>\n  <AppHeader />\n  <LazyBaseButton />\n  <Logo />\n  <span>{{ formatPrice(1) }}</span>\n</template>\n"
    ),
    "app/pages/(shop)/products/[id].vue": (
        "<script setup lang=\"ts\">\nimport db from '~~/server/utils/db'\n"
        "definePageMeta({\n  middleware: ['auth', 'check-stock'],\n  layout: 'admin',\n})\n"
        "const add = () => $fetch(`/api/cart/${id}`, { method: 'POST' })\nconst one = await $fetch<Product>('/api/products/1')\n</script>\n"
        "<template><div /></template>\n"
    ),
    "app/pages/about.vue": "<template><div /></template>\n",
    "app/layouts/default.vue": "<template><slot /></template>\n",
    "app/layouts/admin.vue": "<template><slot /></template>\n",
    "app/middleware/auth.ts": "export default defineNuxtRouteMiddleware(() => {})\n",
    "app/middleware/checkStock.ts": "export default defineNuxtRouteMiddleware(() => {})\n",
    "app/middleware/log.global.ts": "export default defineNuxtRouteMiddleware(() => {})\n",
    "app/plugins/sentry.client.ts": "export default defineNuxtPlugin(() => {})\n",
    "app/components/AppHeader.vue": "<template><header /></template>\n",
    "app/components/base/Button.vue": "<template><button /></template>\n",
    "app/components/Logo.vue": "<template><svg /></template>\n",
    "app/composables/useCart.ts": "export const useCart = () => useState('cart', () => [])\n",
    "app/utils/format.ts": "export function formatPrice(n: number) { return String(n) }\n",
    "app/lib/money.ts": "export const money = 1\n",
    "shared/types/product.ts": "export interface Product { id: string }\n",
    "server/api/products/index.get.ts": "export default defineEventHandler(() => listProducts())\n",
    "server/api/products/[id].ts": "export default defineEventHandler(() => 1)\n",
    "server/api/cart/[id].post.ts": "export default defineEventHandler(() => process.env.STRIPE_KEY)\n",
    "server/routes/sitemap.xml.ts": "export default defineEventHandler(() => '')\n",
    "server/middleware/session.ts": "export default defineEventHandler(() => {})\n",
    "server/plugins/boot.ts": "export default defineNitroPlugin(() => {})\n",
    "server/utils/db.ts": "export const listProducts = () => []\nexport default {}\n",
    "modules/analytics.ts": "export default defineNuxtModule({ setup() {} })\n",
    ".nuxt/tsconfig.json": "{}\n",
    ".output/server/index.mjs": "// built\n",
}

SVELTEKIT = {
    "package.json": '{"name": "notes", "devDependencies": {"@sveltejs/kit": "^2.0.0", "svelte": "^5.0.0", "vite": "^6.0.0"}}',
    "svelte.config.js": "import adapter from '@sveltejs/adapter-node';\nexport default { kit: { adapter: adapter() } };\n",
    "vite.config.ts": "import { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit()] };\n",
    "tsconfig.json": '{ "extends": "./.svelte-kit/tsconfig.json" }\n',
    "src/app.html": "<html><body>%sveltekit.body%</body></html>\n",
    "src/hooks.server.ts": "import { env } from '$env/dynamic/private';\nexport const handle = async ({ event, resolve }) => { env.SESSION_SECRET; return resolve(event); };\n",
    "src/hooks.client.ts": "export const handleError = () => {};\n",
    "src/params/slug.ts": "export const match = (p) => true;\n",
    "src/lib/index.ts": "export const title = 'notes';\n",
    "src/lib/server/db.ts": "import { DATABASE_URL, DB_POOL } from '$env/static/private';\nexport const db = {};\nconst x = process.env.OTHER;\n",
    "src/lib/Note.svelte": "<script>\n  const save = () => fetch('/api/notes', { method: 'POST' });\n</script>\n",
    "src/routes/+layout.svelte": "<script>\n  import { title } from '$lib';\n</script>\n<slot />\n",
    "src/routes/+layout.server.ts": "export const load = async () => ({});\n",
    "src/routes/+error.svelte": "<p>error</p>\n",
    "src/routes/+page.svelte": "<script lang=\"ts\">\n  import Note from '$lib/Note.svelte';\n</script>\n",
    "src/routes/(app)/notes/+page.svelte": "<h1>notes</h1>\n",
    "src/routes/(app)/notes/+page.server.ts": (
        "import { db } from '$lib/server/db';\nexport const load = async () => ({});\n"
        "export const actions = {\n  create: async () => {},\n};\n"
    ),
    "src/routes/(app)/notes/[slug=slug]/+page.svelte": "<h1>note</h1>\n",
    "src/routes/(app)/notes/[slug=slug]/+page.ts": "export const load = async ({ fetch }) => fetch(`/api/notes/${1}`);\n",
    "src/routes/(app)/notes/[slug=slug]/+page.server.ts": "export const load = async () => ({});\n",
    "src/routes/(app)/notes/[slug=slug]/Editor.svelte": "<textarea />\n",
    "src/routes/login/+page@.svelte": '<form method="POST" />\n',
    "src/routes/api/notes/+server.ts": "import { db } from '$lib/server/db';\nexport async function GET() { return new Response(''); }\nexport const POST = async () => new Response('');\n",
    "src/routes/api/notes/[id]/+server.js": "export function DELETE() { return new Response(null); }\n",
    ".svelte-kit/tsconfig.json": "{}\n",
}

REMIX = {
    "package.json": '{"name": "tickets", "dependencies": {"@remix-run/node": "^2.9.0", "@remix-run/react": "^2.9.0", "react": "18"}, "devDependencies": {"@remix-run/dev": "^2.9.0"}}',
    "tsconfig.json": '{ "compilerOptions": { "baseUrl": ".", "paths": { "~/*": ["./app/*"] } } }\n',
    "app/root.tsx": "import { Outlet } from '@remix-run/react';\nexport default function App() { return <Outlet />; }\n",
    "app/entry.server.tsx": "export default function handleRequest() { return new Response(''); }\n",
    "app/entry.client.tsx": "import { hydrateRoot } from 'react-dom/client';\nhydrateRoot(document, <RemixBrowser />);\n",
    "app/db.server.ts": "export const db = connect(process.env.DATABASE_URL, process.env['DB_SSL']);\nconst dev = process.env.NODE_ENV;\n",
    "app/routes/_index.tsx": "export default function Home() { return null; }\n",
    "app/routes/concerts.tsx": "import { db } from '~/db.server';\nexport async function loader() { return db; }\nexport default function Concerts() { return null; }\n",
    "app/routes/concerts.$city.tsx": (
        "import { db } from '~/db.server';\nexport const loader = async () => db;\nexport const action = async () => null;\n"
        'export default function City() {\n  return <Form method="post" action="/logout" />;\n}\n'
    ),
    "app/routes/concerts_.mine.tsx": "export default function Mine() { return null; }\n",
    "app/routes/_auth.tsx": "export default function AuthLayout() { return null; }\n",
    "app/routes/_auth.login.tsx": "export async function action() { return null; }\nexport default function Login() { return null; }\n",
    "app/routes/logout.tsx": "export const action = async () => null;\n",
    "app/routes/[sitemap.xml].tsx": "export const loader = async () => new Response('');\n",
    "app/routes/files.$.tsx": "export async function loader() { return null; }\n",
    "app/routes/account/route.tsx": "import { Panel } from './panel';\nexport default function Account() { return <Panel />; }\n",
    "app/routes/account/panel.tsx": "export function Panel() { return null; }\n",
    "app/routes/concerts.$city.test.tsx": "",
}

REACT_ROUTER = {
    "package.json": '{"name": "rr", "dependencies": {"react-router": "^7.1.0", "@react-router/node": "^7.1.0"}, "devDependencies": {"@react-router/dev": "^7.1.0"}}',
    "react-router.config.ts": "export default { ssr: false } satisfies Config;\n",
    "app/root.tsx": "export default function App() { return null; }\n",
    "app/routes.ts": (
        'import { type RouteConfig, index, layout, prefix, route } from "@react-router/dev/routes";\n'
        "export default [\n"
        '  index("routes/home.tsx"),\n'
        '  route("about", "./routes/about.tsx"),\n'
        '  layout("routes/auth/layout.tsx", [\n'
        '    route("login", "routes/auth/login.tsx"),\n'
        "  ]),\n"
        '  ...prefix("concerts", [\n'
        '    route(":city", "routes/concerts/city.tsx", [\n'
        '      route("trending", "routes/concerts/trending.tsx"),\n'
        "    ]),\n"
        "  ]),\n"
        '  route("api/health", "routes/health.ts"),\n'
        "] satisfies RouteConfig;\n"
    ),
    "app/routes/home.tsx": "export default function Home() { return null; }\n",
    "app/routes/about.tsx": "export default function About() { return null; }\n",
    "app/routes/auth/layout.tsx": "export default function Layout() { return null; }\n",
    "app/routes/auth/login.tsx": "export async function action() { return null; }\nexport async function clientAction() { return null; }\nexport default function Login() { return null; }\n",
    "app/routes/concerts/city.tsx": "export async function loader() { return null; }\nexport default function City() { return null; }\n",
    "app/routes/concerts/trending.tsx": "export default function Trending() { return null; }\n",
    "app/routes/health.ts": "export function loader() { return Response.json({ ok: true }); }\n",
    "app/routes/unlisted.tsx": "export default function Unlisted() { return null; }\n",
    ".react-router/types/+register.ts": "// generated\n",
}

VUE_SPA = {
    "package.json": '{"name": "admin", "dependencies": {"vue": "^3.4.0", "vue-router": "^4.3.0", "pinia": "^2.1.0"}}',
    "vue.config.js": "module.exports = {};\n",
    "src/main.ts": "import { createApp } from 'vue';\nimport App from './App.vue';\nimport router from './router';\ncreateApp(App).use(router).mount('#app');\n",
    "src/App.vue": '<template><router-view /></template>\n<script src="./app-logic.ts"></script>\n<style src="./app.css"></style>\n',
    "src/app-logic.ts": "export default {};\n",
    "src/app.css": "body {}\n",
    "src/router/index.ts": (
        "import { createRouter, createWebHistory } from 'vue-router';\n"
        "const routes = [\n  { path: '/', component: () => import('../views/Home.vue') },\n"
        "  {\n    path: '/users/:id',\n    component: () => import('../views/User.vue'),\n    children: [{ path: 'posts', component: Posts }],\n  },\n];\n"
        "const router = createRouter({ history: createWebHistory(), routes });\n"
        "router.beforeEach((to) => to.meta.public || isLoggedIn());\nexport default router;\n"
    ),
    "src/views/Home.vue": "<template><div /></template>\n",
    "src/views/User.vue": "<template><div /></template>\n",
    "src/router/index.spec.ts": "import { createRouter } from 'vue-router';\ncreateRouter({});\nrouter.beforeEach(() => true);\n",
}


def test_nuxt_app_unit_entries_and_ignores(tmp_path: Path) -> None:
    result = survey_source("n", _tree(tmp_path, NUXT))
    assert _names(result) >= {"nuxt", "vue", "tsconfig", "node"}
    app = _unit(result, "nuxt-app")
    assert (app["name"], app["path"], app["manifest"]) == ("shop", ".", "nuxt.config.ts")
    assert app["tech"] == ["nuxt", "vue"]
    assert app["detail"] == {
        "src_dir": "app",
        "nitro_preset": "node-server",
        "modules": ["@pinia/nuxt", "@nuxtjs/i18n"],
        "pages": 3,
        "layouts": 2,
        "components": 3,
        "composables": 1,
    }
    found = {(e["what"], e["path"], e["count"], e["trigger_kind"]) for e in result["entry_points"]}
    assert found == {
        ("script", "package.json", 1, "person"),
        ("pages", "app/pages", 3, "request"),
        ("route-middleware", "app/middleware/auth.ts", 3, "person"),
        ("app-plugins", "app/plugins/sentry.client.ts", 1, "lifecycle"),
        ("nuxt-modules", "modules/analytics.ts", 1, "pipeline"),
        ("http-routes", "server/api/cart/[id].post.ts", 4, "request"),
        ("http-middleware", "server/middleware/session.ts", 1, "request"),
        ("server-plugins", "server/plugins/boot.ts", 1, "lifecycle"),
    }
    # h3's createRouter / a Nuxt app's lack of createApp: the vue pack adds nothing here.
    assert not any(f.startswith((".nuxt/", ".output/")) for f in result["files"])
    assert {(d["path"], d["rule"]) for d in result["ignored"]} == {
        (".nuxt", "nuxt pack"),
        (".output", "nuxt pack"),
    }


def test_nuxt_literals_routes_runtime_config_and_env(tmp_path: Path) -> None:
    result = survey_source("n", _tree(tmp_path, NUXT))
    routes = [x for x in result["literals"] if x["kind"] == "route"]
    produced = {
        (x["value"], x["path"], x["detail"].get("method"))
        for x in routes
        if x["role"] == "producer"
    }
    assert produced == {
        ("/", "app/pages/index.vue", None),
        ("/about", "app/pages/about.vue", None),
        ("/products/[id]", "app/pages/(shop)/products/[id].vue", None),  # the group adds no segment
        ("/api/products", "server/api/products/index.get.ts", "GET"),
        ("/api/products/[id]", "server/api/products/[id].ts", None),
        ("/api/cart/[id]", "server/api/cart/[id].post.ts", "POST"),
        ("/sitemap.xml", "server/routes/sitemap.xml.ts", None),
    }
    # A template string with `${}` is not a value.
    assert {(x["value"], x["path"]) for x in routes if x["role"] == "consumer"} == {
        ("/api/products", "app/pages/index.vue"),
        ("/api/products/1", "app/pages/(shop)/products/[id].vue"),
    }
    assert _literals(result, "config-key") == {
        ("apiSecret", "nuxt.config.ts"), ("redis.host", "nuxt.config.ts"), ("public.apiBase", "nuxt.config.ts"),
    }  # fmt: skip
    env = {x["value"]: x for x in result["literals"] if x["kind"] == "env"}
    assert set(env) == {
        "API_SECRET",
        "STRIPE_KEY",
        "NUXT_API_SECRET",
        "NUXT_REDIS_HOST",
        "NUXT_PUBLIC_API_BASE",
    }
    assert env["NUXT_PUBLIC_API_BASE"]["detail"] == {"overrides": "public.apiBase"}
    assert (env["NUXT_PUBLIC_API_BASE"]["path"], env["NUXT_PUBLIC_API_BASE"]["line"]) == (
        "nuxt.config.ts",
        6,
    )
    assert env["STRIPE_KEY"]["path"] == "server/api/cart/[id].post.ts"
    assert len(result["literals"]) == len(
        {(x["kind"], x["value"], x["path"], x["line"]) for x in result["literals"]}
    )


def test_nuxt_aliases_named_links_and_auto_imports(tmp_path: Path) -> None:
    refs = {
        (r[0], r[1]): (r[3], r[4]) for r in survey_source("n", _tree(tmp_path, NUXT))["references"]
    }
    index, product = "app/pages/index.vue", "app/pages/(shop)/products/[id].vue"
    assert refs == {
        # `~/` is the source folder (app/ in Nuxt 4), `~~/` the root, `#shared/` is shared/.
        (index, "app/lib/money.ts"): ("path", 1),
        (index, "shared/types/product.ts"): ("path", 1),
        (product, "server/utils/db.ts"): ("path", 1),
        # definePageMeta names middleware (kebab-case of the file) and a layout.
        (product, "app/middleware/auth.ts"): ("name", 1),
        (product, "app/middleware/checkStock.ts"): ("name", 1),
        (product, "app/layouts/admin.vue"): ("name", 1),
        # Auto-imports: components by path (with the Lazy prefix), composables and utils by export.
        (index, "app/components/AppHeader.vue"): ("name", 1),
        (index, "app/components/base/Button.vue"): ("name", 1),
        (index, "app/composables/useCart.ts"): ("name", 1),
        (index, "app/utils/format.ts"): ("name", 1),
        ("server/api/products/index.get.ts", "server/utils/db.ts"): ("name", 1),
    }
    # One-word component names (`<Logo />`) and short names (`db`) are not linked: too ambiguous.
    assert not any(target == "app/components/Logo.vue" for _, target in refs)


def test_nuxt_3_layout_in_a_monorepo_beside_another_package(tmp_path: Path) -> None:
    files = {
        "package.json": '{"name": "mono", "private": true}',
        "apps/web/package.json": '{"name": "@acme/web", "dependencies": {"nuxt": "^3.12.0"}}',
        "apps/web/nuxt.config.ts": "export default defineNuxtConfig({ ssr: false, srcDir: 'src/' })\n",
        "apps/web/src/pages/index.vue": "<script setup>\nimport x from '@/stores/x'\nconst u = useUser()\n</script>\n",
        "apps/web/src/pages/users/[id].vue": "<template><div /></template>\n",
        "apps/web/src/stores/x.ts": "export default 1\n",
        "apps/web/src/composables/useUser.ts": "export const useUser = () => 1\n",
        "apps/web/server/api/ping.ts": "export default defineEventHandler(() => 'pong')\n",
        "apps/api/package.json": '{"name": "@acme/api"}',
        "apps/api/src/pages/index.vue": "<script setup>\nimport x from '~/stores/x'\n</script>\n",
        "apps/api/server/api/not-nitro.ts": "export default 1\n",
    }
    result = survey_source("m", _tree(tmp_path, files))
    app = _unit(result, "nuxt-app")
    assert (app["name"], app["path"]) == ("@acme/web", "apps/web")
    assert app["detail"] == {"src_dir": "src", "ssr": False, "pages": 2, "composables": 1}
    assert _literals(result, "route") == {
        ("/", "apps/web/src/pages/index.vue"), ("/users/[id]", "apps/web/src/pages/users/[id].vue"),
        ("/api/ping", "apps/web/server/api/ping.ts"),
    }  # fmt: skip
    # The node pack already says "pages" for src/pages: it is not said twice.
    pages = [
        e
        for e in result["entry_points"]
        if e["what"] == "pages" and e["path"].startswith("apps/web")
    ]
    assert len(pages) == 1
    refs = _refs(result)
    assert refs[("apps/web/src/pages/index.vue", "apps/web/src/stores/x.ts")] == "path"
    assert refs[("apps/web/src/pages/index.vue", "apps/web/src/composables/useUser.ts")] == "name"
    assert not any(origin.startswith("apps/api/") for origin, _ in refs)


# -- sveltekit ------------------------------------------------------------------------------


def test_sveltekit_app_unit_entries_and_ignores(tmp_path: Path) -> None:
    result = survey_source("s", _tree(tmp_path, SVELTEKIT))
    assert _names(result) >= {"sveltekit", "tsconfig", "node"}
    app = _unit(result, "sveltekit-app")
    assert (app["name"], app["path"], app["manifest"]) == ("notes", ".", "svelte.config.js")
    assert app["tech"] == ["sveltekit", "svelte"]
    assert app["detail"] == {
        "adapter": "@sveltejs/adapter-node",
        "special_files": {
            "+error.svelte": 1, "+layout.server.ts": 1, "+layout.svelte": 1,
            "+page.server.ts": 2, "+page.ts": 1,
        },
        "param_matchers": 1,
    }  # fmt: skip
    found = {(e["what"], e["path"], e["count"], e["trigger_kind"]) for e in result["entry_points"]}
    assert found == {
        ("pages", "src/routes/(app)/notes/+page.svelte", 4, "request"),
        ("http-routes", "src/routes/api/notes/+server.ts", 2, "request"),
        ("server-load", "src/routes/(app)/notes/+page.server.ts", 3, "request"),
        ("form-actions", "src/routes/(app)/notes/+page.server.ts", 1, "request"),
        ("http-middleware", "src/hooks.server.ts", 1, "request"),
        ("client-hooks", "src/hooks.client.ts", 1, "lifecycle"),
    }
    assert not any(f.startswith(".svelte-kit/") for f in result["files"])
    assert (".svelte-kit", "sveltekit pack") in {(d["path"], d["rule"]) for d in result["ignored"]}


def test_sveltekit_routes_env_and_the_lib_alias(tmp_path: Path) -> None:
    result = survey_source("s", _tree(tmp_path, SVELTEKIT))
    routes = [x for x in result["literals"] if x["kind"] == "route"]
    assert {(x["value"], x["path"], x["role"], x["detail"].get("method")) for x in routes} == {
        ("/", "src/routes/+page.svelte", "producer", None),
        ("/notes", "src/routes/(app)/notes/+page.svelte", "producer", None),
        ("/notes/[slug=slug]", "src/routes/(app)/notes/[slug=slug]/+page.svelte", "producer", None),
        ("/login", "src/routes/login/+page@.svelte", "producer", None),
        ("/api/notes", "src/routes/api/notes/+server.ts", "producer", "GET,POST"),
        ("/api/notes/[id]", "src/routes/api/notes/[id]/+server.js", "producer", "DELETE"),
        ("/api/notes", "src/lib/Note.svelte", "consumer", None),
    }
    # $env/static names from the import line, $env/dynamic names from `env.X`; `process.env.X` is the js_literals pack's row.
    assert _literals(result, "env") == {
        ("DATABASE_URL", "src/lib/server/db.ts"), ("DB_POOL", "src/lib/server/db.ts"),
        ("SESSION_SECRET", "src/hooks.server.ts"), ("OTHER", "src/lib/server/db.ts"),
    }  # fmt: skip
    assert len(result["literals"]) == len(
        {(x["kind"], x["value"], x["path"], x["line"]) for x in result["literals"]}
    )
    refs = {(r[0], r[1]): (r[3], r[4]) for r in result["references"]}
    assert refs == {
        ("src/routes/+layout.svelte", "src/lib/index.ts"): ("path", 1),
        ("src/routes/+page.svelte", "src/lib/Note.svelte"): ("path", 1),
        ("src/routes/(app)/notes/+page.server.ts", "src/lib/server/db.ts"): ("path", 1),
        ("src/routes/api/notes/+server.ts", "src/lib/server/db.ts"): ("path", 1),
    }


def test_sveltekit_lib_written_in_a_tsconfig_is_counted_once(tmp_path: Path) -> None:
    # Without the vite config: the vite pack has an alias resolver of its own (being removed).
    files = {k: v for k, v in SVELTEKIT.items() if k != "vite.config.ts"}
    files["tsconfig.json"] = (
        '{ "compilerOptions": { "paths": { "$lib": ["./src/lib"], "$lib/*": ["./src/lib/*"] } } }\n'
    )
    refs = {(r[0], r[1]): r[4] for r in survey_source("s", _tree(tmp_path, files))["references"]}
    assert refs[("src/routes/+page.svelte", "src/lib/Note.svelte")] == 1
    assert refs[("src/routes/+layout.svelte", "src/lib/index.ts")] == 1


# -- remix and react router -----------------------------------------------------------------


def test_remix_file_routes_loaders_and_actions(tmp_path: Path) -> None:
    result = survey_source("r", _tree(tmp_path, REMIX))
    assert _names(result) >= {"remix", "tsconfig", "node"}
    app = _unit(result, "remix-app")
    assert (app["name"], app["path"], app["manifest"]) == ("tickets", ".", "package.json")
    assert app["tech"] == ["remix", "react"]
    assert app["detail"] == {"routing": "file names", "routes": 10, "layouts": 1}
    found = {(e["what"], e["path"], e["count"], e["trigger_kind"]) for e in result["entry_points"]}
    assert found == {
        ("pages", "app/routes/_auth.login.tsx", 6, "request"),
        ("http-routes", "app/routes/[sitemap.xml].tsx", 3, "request"),  # no default export
        ("route-loaders", "app/routes/[sitemap.xml].tsx", 4, "request"),
        ("route-actions", "app/routes/_auth.login.tsx", 3, "request"),
        ("server-entry", "app/entry.server.tsx", 1, "request"),
        ("spa-mount", "app/entry.client.tsx", 1, "lifecycle"),
    }
    routes = [x for x in result["literals"] if x["kind"] == "route"]
    assert {(x["value"], x["path"]) for x in routes if x["role"] == "producer"} == {
        ("/", "app/routes/_index.tsx"),
        ("/concerts", "app/routes/concerts.tsx"),
        ("/concerts/:city", "app/routes/concerts.$city.tsx"),
        ("/concerts/mine", "app/routes/concerts_.mine.tsx"),
        ("/login", "app/routes/_auth.login.tsx"),  # `_auth` is a layout with no segment, and no URL
        ("/logout", "app/routes/logout.tsx"),
        ("/sitemap.xml", "app/routes/[sitemap.xml].tsx"),
        ("/files/*", "app/routes/files.$.tsx"),
        ("/account", "app/routes/account/route.tsx"),  # panel.tsx beside it is a helper
    }
    assert {(x["value"], x["path"]) for x in routes if x["role"] == "consumer"} == {
        ("/logout", "app/routes/concerts.$city.tsx")
    }
    assert _literals(result, "env") == {
        ("DATABASE_URL", "app/db.server.ts"),
        ("DB_SSL", "app/db.server.ts"),
    }
    # `~/x` is the tsconfig pack's: resolved once.
    refs = {(r[0], r[1]): r[4] for r in result["references"]}
    assert refs[("app/routes/concerts.tsx", "app/db.server.ts")] == 1


def test_react_router_routes_ts(tmp_path: Path) -> None:
    result = survey_source("r", _tree(tmp_path, REACT_ROUTER))
    app = _unit(result, "remix-app")
    assert (app["manifest"], app["tech"]) == ("react-router.config.ts", ["react-router", "react"])
    assert app["detail"] == {
        "routing": "routes.ts",
        "routes": 7,
        "layouts": 1,
        "client_loaders": 1,
        "ssr": False,
    }
    found = {(e["what"], e["path"], e["count"]) for e in result["entry_points"]}
    assert found == {
        ("pages", "app/routes/about.tsx", 5),
        ("http-routes", "app/routes/health.ts", 1),
        ("route-loaders", "app/routes/concerts/city.tsx", 2),
        ("route-actions", "app/routes/auth/login.tsx", 1),
    }
    # Full paths: children and `prefix` carry the parent's path. The literal is where it is written.
    assert {(x["value"], x["line"]) for x in result["literals"] if x["kind"] == "route"} == {
        ("/", 3), ("/about", 4), ("/login", 6), ("/concerts/:city", 9),
        ("/concerts/:city/trending", 10), ("/api/health", 13),
    }  # fmt: skip
    assert _literals(result, "route-prefix") == {("/concerts", "app/routes.ts")}
    refs = _refs(result)
    listed = {target for origin, target in refs if origin == "app/routes.ts"}
    assert listed == {
        "app/routes/home.tsx", "app/routes/about.tsx", "app/routes/auth/layout.tsx",
        "app/routes/auth/login.tsx", "app/routes/concerts/city.tsx",
        "app/routes/concerts/trending.tsx", "app/routes/health.ts",
    }  # fmt: skip
    assert not any(f.startswith(".react-router/") for f in result["files"])


def test_a_workspace_root_listing_remix_is_not_an_app(tmp_path: Path) -> None:
    files = {
        "package.json": '{"name": "mono", "devDependencies": {"@remix-run/dev": "2"}}',
        "routes.ts": 'route("x", "./y.ts");\n',
        "y.ts": "export const loader = () => null;\n",
    }
    result = survey_source("w", _tree(tmp_path, files))
    assert "remix" in _names(result)
    assert {u["kind"] for u in result["units"]} == {"node-package"}
    assert not result["entry_points"] and not result["references"]


# -- vue ------------------------------------------------------------------------------------


def test_vue_spa_without_vite(tmp_path: Path) -> None:
    result = survey_source("v", _tree(tmp_path, VUE_SPA))
    assert "vue" in _names(result) and not {"vite", "nuxt"} & _names(result)
    assert {u["kind"] for u in result["units"]} == {"node-package"}  # one entity: no second unit
    found = {(e["what"], e["path"], e["line"], e["trigger_kind"]) for e in result["entry_points"]}
    assert found == {
        ("spa-mount", "src/main.ts", 4, "lifecycle"),
        ("router", "src/router/index.ts", 10, "person"),
        ("route-guard", "src/router/index.ts", 11, "person"),
    }  # the spec file is left out
    assert _literals(result, "route") == {
        ("/", "src/router/index.ts"),
        ("/users/:id", "src/router/index.ts"),
    }
    refs = _refs(result)
    assert refs[("src/App.vue", "src/app-logic.ts")] == "path"  # <script src>
    assert refs[("src/App.vue", "src/app.css")] == "path"


def test_vue_and_vite_say_the_mount_and_the_routes_once(tmp_path: Path) -> None:
    files = dict(VUE_SPA)
    files["vite.config.ts"] = (
        "import vue from '@vitejs/plugin-vue';\nexport default { plugins: [vue()] };\n"
    )
    files["index.html"] = (
        '<div id="app"></div>\n<script type="module" src="/src/main.ts"></script>\n'
    )
    result = survey_source("v", _tree(tmp_path, files))
    assert {"vue", "vite"} <= _names(result)
    whats = [(e["what"], e["path"]) for e in result["entry_points"]]
    assert whats.count(("spa-mount", "src/main.ts")) == 1
    assert whats.count(("router", "src/router/index.ts")) == 1
    routes = [(x["value"], x["line"]) for x in result["literals"] if x["kind"] == "route"]
    assert sorted(routes) == [("/", 3), ("/users/:id", 5)]
