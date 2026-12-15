import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { notices } from "./notices";

// The one-file viewer: `npm run build` also writes dist/one/index.html, the whole
// viewer in a single page with no other files, which `codeatlas publish --one-file`
// fills with an atlas (see src/pack.ts). A page opened from disk may not load
// scripts or styles from beside it, so everything is inlined, the route worker
// too, as a blob the page makes when it starts. If a browser still refuses the
// worker, layout/routeService.ts routes on the page instead.

/** Move every script and stylesheet the page links into the page, and drop the files. */
function inlineAll(): Plugin {
  return {
    name: "codeatlas:inline-all",
    enforce: "post",
    generateBundle(_options, bundle) {
      const html = Object.values(bundle).find((f) => f.type === "asset" && f.fileName.endsWith(".html"));
      if (!html || html.type !== "asset") return;
      let page = String(html.source);
      const take = (name: string): string => {
        const file = bundle[name];
        delete bundle[name];
        if (!file) throw new Error(`one-file build: ${name} is not in the bundle`);
        return file.type === "chunk" ? file.code : String(file.source);
      };
      // Workers first: each becomes a blob URL made from its own code.
      for (const name of Object.keys(bundle).filter((n) => /Worker-[^/]+\.js$/.test(n))) {
        const code = take(name);
        const file = name.split("/").pop()!;
        const blob = `URL.createObjectURL(new Blob([${JSON.stringify(code)}],{type:"text/javascript"}))`;
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== "chunk") continue;
          const before = chunk.code;
          // The worker is built as one self-contained script, so it runs as a classic worker:
          // a page opened from disk has no origin, and browsers refuse module workers there.
          chunk.code = before
            .split(`new URL(\`${file}\`,import.meta.url).href,\`\`+import.meta.url),{type:\`module\`}`)
            .join(`${blob},\`\`+import.meta.url)`)
            .split(`new URL(\`${file}\`,import.meta.url).href`)
            .join(blob);
          if (chunk.code === before && before.includes(file)) throw new Error(`one-file build: cannot inline ${file}`);
        }
      }
      // `</script` inside a script would end it early; `<\/script` means the same to JavaScript.
      const safe = (code: string) => code.replace(/<\/(script)/gi, "<\\/$1");
      page = page.replace(/<script type="module" crossorigin src="\.\/([^"]+)"><\/script>/g, (_m, name: string) => `<script type="module">${safe(take(name))}</script>`);
      page = page.replace(/<link rel="stylesheet" crossorigin href="\.\/([^"]+)">/g, (_m, name: string) => `<style>${take(name).replace(/<\/(style)/gi, "<\\/$1")}</style>`);
      const left = Object.keys(bundle).filter((n) => n !== html.fileName);
      if (/<(script|link)[^>]+(src|href)="\.\//.test(page) || left.length) {
        throw new Error(`one-file build: files left outside the page: ${left.join(", ")}`);
      }
      html.source = page;
    },
  };
}

export default defineConfig({
  base: "./",
  publicDir: false,
  plugins: [notices({ inline: true }), inlineAll()],
  build: {
    target: "es2022",
    outDir: "dist/one",
    emptyOutDir: true,
    chunkSizeWarningLimit: 4000,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: {
      input: { index: resolve(import.meta.dirname, "index.html") },
      output: { codeSplitting: false },
    },
  },
});
