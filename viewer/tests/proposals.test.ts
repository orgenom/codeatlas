// Shape proposals: every candidate keeps the rules a core shape keeps, at its
// defaults and at the ends of every param, and none of them leaks into the runtime.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { inspect } from "../src/proposals/checks";
import { proposals, staged } from "../src/proposals";
import { buildContext, shapes, type NodeShape, type Params } from "../src/shapes";
import { resolveColor, themes } from "../src/style/themes";
import type { ParamDef } from "../src/vocab/vocab";

/** Proposals must not cost much more than a busy core shape: hundreds share the screen. */
const TRIANGLE_BUDGET = { defaults: 2500, extremes: 6000 };

function defaults(defs: Record<string, ParamDef>, theme = themes.getOr("dark", "dark")): Params {
  return Object.fromEntries(
    Object.entries(defs).map(([k, d]) => [k, d.type === "color" ? resolveColor(d.default ?? "accent-1", theme) : (d.default as Params[string])]),
  );
}

/** The defaults, then each numeric param at its min and its max, then each flag flipped. */
function variations(defs: Record<string, ParamDef>): [string, Params][] {
  const base = defaults(defs);
  const out: [string, Params][] = [["defaults", base]];
  for (const [name, d] of Object.entries(defs)) {
    if ((d.type === "number" || d.type === "integer") && d.min != null && d.max != null) {
      out.push([`${name}=min`, { ...base, [name]: d.min }], [`${name}=max`, { ...base, [name]: d.max }]);
    } else if (d.type === "boolean") {
      out.push([`${name}=${!d.default}`, { ...base, [name]: !d.default }]);
    } else if (d.type === "enum" && name === "surface") {
      for (const v of d.values ?? []) out.push([`surface=${v}`, { ...base, surface: v }]);
    }
  }
  out.push(["emphasis=1", { ...base, emphasis: 1 }]);
  return out;
}

describe("shape proposals", () => {
  it("has a builder for every staged proposal, and a staged proposal for every builder", () => {
    expect(proposals.names().sort()).toEqual(staged.proposals.map((p) => p.id).sort());
    for (const p of staged.proposals) {
      expect(shapes.has(p.replaces), p.id).toBe(true);
      expect(p.id.startsWith(`${p.replaces}--`), p.id).toBe(true);
    }
  });

  it("keeps every param of the shape it would replace", () => {
    for (const p of staged.proposals) {
      for (const [name, def] of Object.entries(staged.targets[p.replaces]!.params)) {
        expect(p.params[name]?.type, `${p.id}.${name}`).toBe(def.type);
      }
    }
  });

  for (const theme of ["dark", "light"]) {
    describe(`in the ${theme} theme`, () => {
      const ctx = buildContext(themes.getOr(theme, "dark"), "ground");
      for (const p of staged.proposals) {
        it(`${p.id}: DataRef rule, bounds, theme finish and triangle budget hold everywhere`, () => {
          const builder = proposals.get(p.id)!;
          for (const [label, params] of variations(p.params)) {
            const { report } = inspect(builder, params, ctx);
            const where = `${p.id} ${label}`;
            expect(report.dataRef.pass, `${where}: ${report.dataRef.detail}`).toBe(true);
            expect(report.bounds.pass, `${where}: ${report.bounds.detail}`).toBe(true);
            expect(report.themable.pass, `${where}: ${report.themable.detail}`).toBe(true);
            const budget = label === "defaults" ? TRIANGLE_BUDGET.defaults : TRIANGLE_BUDGET.extremes;
            expect(report.triangles, `${where}: triangles`).toBeLessThanOrEqual(budget);
            expect(report.triangles, `${where}: draws nothing`).toBeGreaterThan(0);
          }
        });
      }
    });
  }

  it("measures the core shapes the same way, so cards compare like with like", () => {
    const ctx = buildContext(themes.getOr("dark", "dark"), "ground");
    for (const target of Object.keys(staged.targets)) {
      const { report } = inspect(shapes.get(target) as NodeShape, defaults(staged.targets[target]!.params), ctx);
      expect(report.dataRef.pass, target).toBe(true);
      expect(report.triangles, target).toBeGreaterThan(0);
    }
  });

  it("stays out of the runtime: the viewer never imports proposals and no proposal is a shape", () => {
    for (const name of shapes.names()) expect(name).not.toContain("--");
    const src = resolve(import.meta.dirname, "../src");
    for (const file of ["main.ts", "app.ts", "shapes/index.ts", "shapes/core/index.ts", "plugin.ts"]) {
      expect(readFileSync(resolve(src, file), "utf8"), file).not.toMatch(/proposals/);
    }
  });
});
