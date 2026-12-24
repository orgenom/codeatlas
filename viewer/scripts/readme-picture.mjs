// Takes the README's picture of the OpenTelemetry Demo again, from the built viewer.
// Usage: node scripts/readme-picture.mjs [out.jpg]
import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");
const repo = resolve(import.meta.dirname, "../..");
const out = resolve(process.argv[2] ?? join(repo, "docs/images/overview.jpg"));
// A copy with nothing beside it: no live sources, no saved layout.
const folder = mkdtempSync(join(tmpdir(), "codeatlas-picture-"));
const atlas = join(folder, "otel-demo.atlas.json");
copyFileSync(join(repo, "examples/otel-demo/otel-demo.atlas.json"), atlas);
const port = 8800 + Math.floor(Math.random() * 90);
const server = spawn("uv", ["run", "--quiet", "codeatlas", "view", atlas, "--no-open", "--port", String(port)], { cwd: repo, stdio: "inherit" });
const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
  const url = `http://127.0.0.1:${port}/?graphics-notice=off&look=full`;
  for (let tries = 0; ; tries++) {
    try {
      await page.goto(url);
      break;
    } catch (error) {
      if (tries > 20) throw error;
      await page.waitForTimeout(500);
    }
  }
  await page.waitForFunction(() => window.codeatlas?.debug().frame(), null, { timeout: 30000 });
  await page.waitForTimeout(2000);
  // The mini-map covers a corner of the board.
  await page.getByRole("button", { name: "Map", exact: true }).click();
  await page.keyboard.press("f");
  await page.mouse.move(640, 60);
  await page.waitForTimeout(4000);
  // The first click brings up an offer to pick a viewpoint.
  await page.locator(".role-offer .icon, .role-offer button:last-child").first().click({ timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(500);
  await page.screenshot({ path: out, type: "jpeg", quality: 82 });
  console.log(`wrote ${out}`);
} finally {
  await browser.close();
  server.kill();
  rmSync(folder, { recursive: true, force: true });
}
