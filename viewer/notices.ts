import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

// Third-party licence notices for what the build bundles.
//
// The built viewer carries code from npm packages (three, ajv and what ajv
// needs). Their licences (MIT, BSD) ask that the notice travel with every copy,
// and the minified bundle keeps none of it. This plugin reads which packages
// ended up in the bundle and writes their licence texts beside it:
//
// - `notices()` emits THIRD_PARTY_LICENSES.txt next to index.html (dist/, and so
//   the wheel and the Windows zip).
// - `notices({ inline: true })` puts the same text in a comment at the top of the
//   page, for the one-file build, which may not have files beside it.

export const NOTICES_FILE = "THIRD_PARTY_LICENSES.txt";

interface Found {
  name: string;
  version: string;
  license: string;
  text: string;
}

const LICENCE_FILE = /^(licen[cs]e|copying|notice)(\.|$)/i;

/** The package folder a bundled module came from, or null for the viewer's own code. */
export function packageRoot(moduleId: string): string | null {
  // Vite names modules with forward slashes on every system, Windows too, so both separators count;
  // the root comes back with forward slashes, which Node's file calls take everywhere.
  const path = moduleId.replace(/^\0/, "").split("?")[0]!.replace(/\\/g, "/");
  const marker = "/node_modules/";
  const at = path.lastIndexOf(marker);
  if (at < 0) return null;
  const rest = path.slice(at + marker.length).split("/");
  const parts = rest[0]?.startsWith("@") ? rest.slice(0, 2) : rest.slice(0, 1);
  return path.slice(0, at + marker.length) + parts.join("/");
}

function read(root: string): Found {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    name: string;
    version: string;
    license?: string;
  };
  const files = readdirSync(root).filter((f) => LICENCE_FILE.test(f)).sort();
  const text = files.map((f) => readFileSync(join(root, f), "utf8").trim()).join("\n\n");
  if (!text) throw new Error(`notices: ${pkg.name} bundles no licence file; add its text by hand`);
  return { name: pkg.name, version: pkg.version, license: pkg.license ?? "see text", text };
}

/** The notices file for these package folders, sorted by name. */
export function noticesText(roots: Iterable<string>): string {
  const found = [...new Set(roots)].filter((r) => existsSync(join(r, "package.json"))).map(read);
  found.sort((a, b) => a.name.localeCompare(b.name));
  const head =
    "CodeAtlas viewer: third-party software\n\n" +
    "The viewer bundles the packages below. Each is used under its own licence, reproduced here.\n" +
    "CodeAtlas itself is under the MIT licence in its LICENSE file.\n";
  const rule = "\n" + "=".repeat(72) + "\n";
  return head + found.map((f) => `${rule}${f.name} ${f.version} (${f.license})${rule}\n${f.text}\n`).join("");
}

export function notices(options: { inline?: boolean } = {}): Plugin {
  return {
    name: "codeatlas:notices",
    // After Vite has written the page, so the inline form can find it.
    enforce: "post",
    generateBundle(_options, bundle) {
      const roots = new Set<string>();
      for (const file of Object.values(bundle)) {
        if (file.type !== "chunk") continue;
        for (const id of file.moduleIds) {
          const root = packageRoot(id);
          if (root) roots.add(root);
        }
      }
      const text = noticesText(roots);
      if (!options.inline) {
        this.emitFile({ type: "asset", fileName: NOTICES_FILE, source: text });
        return;
      }
      const html = Object.values(bundle).find((f) => f.type === "asset" && f.fileName.endsWith(".html"));
      if (!html || html.type !== "asset") throw new Error("notices: no page to put the notices in");
      const comment = `<!--\n${text.replace(/--/g, "- -")}\n-->\n`;
      const page = String(html.source);
      const after = page.match(/^<!doctype html>\s*/i)?.[0] ?? "";
      html.source = after + comment + page.slice(after.length);
    },
  };
}
