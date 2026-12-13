// The grid of folders a big map gets in place of a grid of parts.
import { describe, expect, it } from "vitest";
import { synthAtlas } from "../bench/synth";
import { World } from "../src/atlas/world";
import { folderMatrix, MATRIX_MAX, short, topScope } from "../src/structures/matrix";
import { DEPENDENCY_KINDS } from "../src/view/health";
import { RAIL_MIN, railsOf } from "../src/view/rails";
import { ctx } from "./helpers";

function world(parts: number, hub = 0): World {
  const atlas = synthAtlas(parts);
  if (hub) {
    const leaves = atlas.entities.filter((e) => !atlas.entities.some((o) => o.parent === e.id));
    const target = leaves[0]!.id;
    // Users spread over the whole map, so they sit in other folders than the hub.
    const step = Math.max(1, Math.floor((leaves.length - 1) / hub));
    const links = (atlas.relationships ??= []);
    for (let i = 0; i < hub; i++) links.push({ from: leaves[1 + i * step]!.id, to: target, kind: "depends_on" } as (typeof links)[number]);
  }
  const w = new World(ctx);
  w.addDoc(atlas);
  return w;
}

describe("the grid of folders", () => {
  it("counts every dependency between the children of a container, once, in the right direction", () => {
    const w = world(3000);
    const scope = topScope(w);
    const m = folderMatrix(w, scope);
    expect(m.ids.length).toBeGreaterThan(1);
    expect(m.ids.length).toBeLessThanOrEqual(MATRIX_MAX);
    const kids = scope == null ? w.roots : w.entities.get(scope)!.children;
    for (const id of m.ids) expect(kids).toContain(id);
    const under = (id: string) => m.ids.findIndex((row) => row === id || w.isAncestor(row, id));
    const [a, b] = [0, 1];
    let want = 0;
    for (const rel of w.relationships) if (DEPENDENCY_KINDS.has(rel.raw.kind) && under(rel.from) === a && under(rel.to) === b) want += 1;
    expect(m.counts[a]![b]).toBe(want);
    m.counts.forEach((row, i) => expect(row[i]).toBe(0));
    // Busiest first.
    const load = (i: number) => m.counts[i]!.reduce((s, n) => s + n, 0) + m.counts.reduce((s, row) => s + row[i]!, 0);
    for (let i = 1; i < m.ids.length; i++) expect(load(i - 1)).toBeGreaterThanOrEqual(load(i));
  });

  it("leaves links to rails out until they are asked for", () => {
    const w = world(3000, RAIL_MIN + 50);
    expect(railsOf(w).size).toBe(1);
    const scope = topScope(w);
    const without = folderMatrix(w, scope);
    const withRails = folderMatrix(w, scope, true);
    const sum = (m: typeof without) => m.counts.flat().reduce((s, n) => s + n, 0);
    expect(without.taps).toBeGreaterThan(0);
    expect(sum(withRails) - sum(without)).toBe(without.taps);
  });

  it("goes down a level when given a container inside", () => {
    const w = world(3000);
    const top = folderMatrix(w, topScope(w));
    const inner = top.ids.find((id) => w.entities.get(id)!.children.some((c) => w.entities.get(c)!.children.length));
    if (!inner) return;
    const m = folderMatrix(w, inner);
    for (const id of m.ids) expect(w.entities.get(id)!.parent).toBe(inner);
  });

  it("writes counts short", () => {
    expect([7, 999, 1234, 14770, 273000, 1500000].map(short)).toEqual(["7", "999", "1.2k", "15k", "273k", "1.5M"]);
  });
});
