// Writes docs/viewer-reference.md from the viewer's live registries, as
// `codeatlas docs vocabulary` does for the vocabulary, so the reference cannot
// drift.  `--check` fails if the committed file is stale.
//
// scripts/reference.ts is loaded through Vite's module runner, the same
// transform the app is built with. Style sheets are stubbed, since only the
// registrations matter here.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const viewer = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = resolve(viewer, "../docs/viewer-reference.md");
const check = process.argv.includes("--check");

const STUB = "\0codeatlas-stub-css";
const stubCss = {
  name: "codeatlas-stub-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? STUB : null),
  load: (id) => (id === STUB ? "export default '';" : null),
};

const { module } = await runnerImport(resolve(viewer, "scripts/reference.ts"), {
  root: viewer,
  configFile: false,
  logLevel: "error",
  plugins: [stubCss],
});
const text = module.renderReference();
const current = existsSync(target) ? readFileSync(target, "utf8").replace(/\r\n/g, "\n") : null;
const name = relative(resolve(viewer, ".."), target).replace(/\\/g, "/");

if (current === text) {
  console.log(`${name} is up to date.`);
} else if (check) {
  console.error(`${name} is stale. Run: npm run docs`);
  process.exit(1);
} else {
  writeFileSync(target, text);
  console.log(`wrote ${name}`);
}
