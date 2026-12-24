// Regenerates everything the viewer takes from the Python package, so the two
// cannot drift: atlas and overlay types, their schema copies, the core
// vocabulary, the questions Find answers, the example atlases and the fixtures.  `--check`
// fails if anything is stale.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "json-schema-to-typescript";

const viewer = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(viewer, "..");
const check = process.argv.includes("--check");
const stale = [];

function codeatlas(...args) {
  return execFileSync("uv", ["run", "--quiet", "codeatlas", ...args], {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

function python(script) {
  return execFileSync("uv", ["run", "--quiet", "python", script], { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function emit(relative, text) {
  const target = resolve(viewer, relative);
  const normalised = text.replace(/\r\n/g, "\n");
  const current = existsSync(target) ? readFileSync(target, "utf8").replace(/\r\n/g, "\n") : null;
  if (current === normalised) return;
  if (check) {
    stale.push(relative);
    return;
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, normalised);
  console.log(`wrote ${relative}`);
}

// The newest version's schema of a document (atlas, overlay). Older folders stay for files that still point at them.
const minor = (name) => name.slice(1).split(".").map(Number);
function newestSchema(document) {
  const newest = readdirSync(resolve(repo, "schema", document))
    .filter((name) => /^v\d+\.\d+$/.test(name))
    .sort((a, b) => minor(a)[0] - minor(b)[0] || minor(a)[1] - minor(b)[1])
    .pop();
  return `schema/${document}/${newest}/${document}.schema.json`;
}
const schemaPath = newestSchema("atlas");
const schemaText = readFileSync(resolve(repo, schemaPath), "utf8");
emit("src/atlas/atlas.schema.json", schemaText);
emit(
  "src/atlas/types.gen.ts",
  await compile(JSON.parse(schemaText), "Atlas", {
    bannerComment: `/* Generated from ${schemaPath} by \`npm run gen\`. Do not edit. */`,
    additionalProperties: false,
    style: { printWidth: 100 },
  }),
);

// The overlay beside an atlas (`codeatlas history`) has a schema of its own.
// Its version is its own, so its folders count apart from the atlas's.
const overlayPath = newestSchema("overlay");
const overlayText = readFileSync(resolve(repo, overlayPath), "utf8");
emit("src/atlas/overlay.schema.json", overlayText);
emit(
  "src/atlas/overlay.gen.ts",
  await compile(JSON.parse(overlayText), "Overlay", {
    bannerComment: `/* Generated from ${overlayPath} by \`npm run gen\`. Do not edit. */`,
    additionalProperties: false,
    style: { printWidth: 100 },
  }),
);

emit("src/vocab/core.vocab.json", codeatlas("vocab", "export"));

// The questions `codeatlas ask` answers, and what it answers on two examples: tests/ask-parity.test.ts holds
// the Find box to the same answers.
emit("src/team/questions.json", readFileSync(resolve(repo, "src/codeatlas/team/questions.json"), "utf8"));
emit("tests/fixtures/ask.json", python("scripts/ask_fixture.py"));
// What `codeatlas changes` says of a made-up change, for the tests of changes on the map.
emit("tests/fixtures/changes.json", python("scripts/changes_fixture.py"));

const examples = ["examples/tiny/tiny.atlas.json", "examples/tiny/mailer.atlas.json"];
// The tiny example's overlays (made-up history, measured files) ride along, so the static page shows them too.
for (const example of [...examples, "examples/tiny/tiny.overlay.json", "examples/tiny/tiny.metrics.overlay.json"]) {
  emit(`public/examples/${example.split("/").pop()}`, readFileSync(resolve(repo, example), "utf8"));
}
for (const file of [...examples, "examples/invalid/valid-base.atlas.json"]) {
  const name = file.split("/").pop().replace(".atlas.json", "");
  emit(`tests/fixtures/${name}.resolved.json`, codeatlas("resolve", file));
}

if (stale.length) {
  console.error(`Stale generated files: ${stale.join(", ")}\nRun: npm run gen`);
  process.exit(1);
}
if (check) console.log("Generated files are up to date.");
