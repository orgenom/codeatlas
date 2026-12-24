// The app chrome's stylesheet after the build's CSS minifier (Vite 8 uses lightningcss).
// With literal values, lightningcss folds `-webkit-backdrop-filter` and `backdrop-filter` into the prefixed
// one when the targets include Safari, and Chrome ignores the prefixed one, so 0.4.0 shipped trays with no
// blur at all. ui/style/surfaces.css routes the value through a variable to keep both; this keeps it that way.
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { sheet } from "./sheet";

const require = createRequire(import.meta.url);
const { transform } = require("lightningcss") as typeof import("lightningcss");

// Vite's default build target ("baseline-widely-available"): Chrome 111, Safari 16.4, Firefox 114, Edge 111.
const v = (major: number, minor = 0) => (major << 16) | (minor << 8);
const targets = { chrome: v(111), edge: v(111), firefox: v(114), safari: v(16, 4), ios_saf: v(16, 4) };

function minified(file: string): string {
  return transform({ filename: file, code: Buffer.from(sheet(file)), minify: true, targets }).code.toString();
}

describe("app chrome CSS after minifying", () => {
  const css = minified("ui/style.css");

  it("keeps the unprefixed backdrop-filter that Chrome reads", () => {
    expect(css).toMatch(/[;{]backdrop-filter:/);
    expect(css).toMatch(/-webkit-backdrop-filter:/);
  });

  it("drops the see-through and the blur for readers who ask for less transparency or more contrast", () => {
    expect(css).toMatch(/prefers-reduced-transparency:\s*reduce/);
    expect(css).toMatch(/prefers-contrast:\s*more/);
  });

  it("sets no font size under the 12 px floor outside the compact type scale", () => {
    const sizes = [...css.matchAll(/--ui-text-[a-z0-9]+:(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(0);
    const raw = [...sheet("ui/style.css").matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
    expect(raw.filter((n) => n < 12)).toEqual([]);
  });
});

describe("app chrome CSS as written", () => {
  it("dresses every text box, so none shows the browser's own", () => {
    expect(sheet("ui/style.css")).toMatch(/:where\([^{]*input[^{]*\)\s*\{[^}]*border:[^}]*\}/);
  });

  it("puts the viewpoint hint away while a tray, a panel or a strip is open", () => {
    const rule = /([^{}]*)\{\s*display:\s*none;?\s*\}/g;
    const hides = [...sheet("team/team.css").matchAll(rule)].map((m) => m[1]!).find((s) => s.includes(".role-offer") && s.includes(":has("));
    for (const over of [".tray", ".panel", ".time-strip", ".stories"]) expect(hides).toContain(over);
  });

  it("keeps a matrix name on one line", () => {
    const css = sheet("structures/structures.css");
    for (const name of ["matrix-row", "matrix-col"]) expect(css).toMatch(new RegExp(`\\.${name}[^{}]*\\{[^}]*white-space:\\s*nowrap`));
  });
});
