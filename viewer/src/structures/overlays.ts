// Two switchable layers that show judgement and history on top of structure:
//
//   health   belts that are part of a dependency loop, run against the grain
//            of the layers, or break a written constraint, in the colours of
//            the theme's `bad` and `warn` tokens
//   history  arcs overhead between things that keep changing in the same
//            commits. Solid when the code also links them, dashed when it
//            does not: a dependency that exists only in people's habits
import type { World } from "../atlas/world";
import type { Vec3 } from "../layout/types";
import { facets } from "../view/facets";
import { beltFindings, health } from "../view/health";
import { layers, type FrameExtra, type LayerContext } from "../view/layers";
import { nearestVisible } from "../view/visible";
import { HISTORY_ALL } from "../view/state";
import { lifecycleOf } from "./marksLayers";

layers.register("health", {
  label: "Health",
  meaning: "Colour the links that form a dependency loop, run the wrong way between layers, or break a written rule.",
  available: (world) => world.relationships.length > 0,
  compose({ world, bundles, tokens }) {
    const edges = new Map<string, string>();
    for (const bundle of bundles) {
      const worst = beltFindings(world, bundle)[0];
      if (worst) edges.set(bundle.key, (worst.kind === "against_grain" ? tokens.warn : tokens.bad) ?? "#ff5d5d");
    }
    return { edges };
  },
});

/** Couplings as drawn: lifted to what is visible, strongest kept when two land on the same pair. */
export function visibleCouplings(ctx: Pick<LayerContext, "world" | "visible">) {
  const best = new Map<
    string,
    { a: string; b: string; shared: number; degree: number; linked: boolean; expected: string | null; count: number }
  >();
  for (const c of ctx.world.couplingsNow()) {
    const a = nearestVisible(ctx.world, ctx.visible, c.a);
    const b = nearestVisible(ctx.world, ctx.visible, c.b);
    if (!a || !b || a === b || ctx.world.isAncestor(a, b) || ctx.world.isAncestor(b, a)) continue;
    const key = [a, b].sort().join("|");
    const have = best.get(key);
    const expected = c.linked ? null : (c.expected ?? null);
    if (!have) best.set(key, { a, b, shared: c.shared, degree: c.degree, linked: c.linked, expected, count: 1 });
    else {
      have.count++;
      have.shared += c.shared;
      have.degree = Math.max(have.degree, c.degree);
      // A lifted pair is explained only when every pair inside it is.
      if (!have.linked && have.expected !== expected) have.expected = null;
      if (have.linked && !c.linked) have.expected = expected;
      have.linked &&= c.linked;
    }
  }
  return best;
}

layers.register("history", {
  label: "History",
  meaning:
    "Arcs between things that keep changing in the same commits, for what is selected (or for everything, from the Show tray). Dashed means nothing in the code links them; faint dashes are tests, tooling or generated files, which are expected to.",
  available: (world) => world.couplings.length > 0,
  compose(ctx) {
    const { boxes, tokens, solid } = ctx;
    const extras: FrameExtra[] = [];
    // Quiet by default: arcs only for what is in focus, unless the reader asks for all of them.
    if (!solid && !ctx.state.show.has(HISTORY_ALL)) return { extras };
    for (const [key, c] of visibleCouplings(ctx)) {
      const [a, b] = [boxes.get(c.a), boxes.get(c.b)];
      if (!a || !b) continue;
      // With something in focus, only its own couplings are drawn.
      if (solid && !solid.has(c.a) && !solid.has(c.b)) continue;
      const top = (box: typeof a): Vec3 => [box.center[0], box.center[1] + box.size[1] / 2, box.center[2]];
      const [p, q] = [top(a), top(b)];
      const span = Math.hypot(p[0] - q[0], p[2] - q[2]);
      const mid: Vec3 = [(p[0] + q[0]) / 2, Math.max(p[1], q[1]) + 1 + span * 0.45, (p[2] + q[2]) / 2];
      extras.push({
        kind: "tube",
        key: `coupling:${key}`,
        ref: { type: "coupling", id: key, part: "arc" },
        points: [p, mid, q],
        // Thickness is how often they change together, from a third of the time to always.
        radius: 0.02 + 0.05 * Math.min(1, Math.max(0, (c.degree - 0.3) / 0.7)),
        color: (c.linked || c.expected ? tokens["accent-5"] : tokens.bad) ?? "#ff5d5d",
        opacity: c.linked ? 0.55 : c.expected ? 0.35 : 0.9,
        dash: !c.linked,
      });
    }
    return { extras };
  },
});

// -- facets: the same facts as numbers, for Colour, Height, Base and the filter bar ----

facets.register("cycle", {
  label: "Dependency loop",
  kind: "number",
  unit: "things",
  meaning: "How many things are in a dependency loop with this one. 0 means none.",
  better: "low",
  value: (e, world) => health(world).cycleSize.get(e.id) ?? 0,
});

/** How many findings touch each thing or anything inside it, counted once per reading of the map's health. */
const counted = new WeakMap<object, Map<string, number>>();
function findingsAt(world: World): Map<string, number> {
  const now = health(world);
  let at = counted.get(now);
  if (!at) {
    counted.set(now, (at = new Map()));
    for (const f of now.findings) {
      // A finding on two parts of one container counts once for the container.
      for (const id of new Set(f.entities.flatMap((e) => [e, ...world.ancestors(e)]))) at.set(id, (at.get(id) ?? 0) + 1);
    }
  }
  return at;
}

facets.register("findings", {
  label: "Health findings",
  kind: "number",
  meaning: "Loops, wrong-way links and broken rules that touch this or anything inside it.",
  better: "low",
  empty: "Nothing is wrong here: no dependency loops, wrong-way links or broken rules.",
  value: (e, world) => findingsAt(world).get(e.id) ?? 0,
});

facets.register("tests", {
  label: "Tests",
  kind: "number",
  meaning: "How many `verifies` links point at this or anything inside it. 0 means nothing recorded checks it.",
  better: "high",
  empty: "No tests in this map.",
  value(e, world) {
    const inside = new Set([e.id, ...world.descendants(e.id)]);
    return world.relationships.filter((r) => r.raw.kind === "verifies" && inside.has(r.to)).length;
  },
});

facets.register("states", {
  label: "Lifecycle states",
  kind: "number",
  meaning: "How many states the thing this looks after can be in.",
  value: (e) => lifecycleOf(e)?.states.length ?? 0,
});

facets.register("inheritance", {
  label: "Inheritance depth",
  kind: "number",
  unit: "levels",
  meaning: "How many `extends` links lie between this and the top of its hierarchy.",
  better: "low",
  value(e, world) {
    let depth = 0;
    const seen = new Set([e.id]);
    for (let at = e.id; ; depth++) {
      const up = world.relationshipsOf(at).find((r) => r.raw.kind === "extends" && r.from === at && !seen.has(r.to));
      if (!up) return depth;
      seen.add(up.to);
      at = up.to;
    }
  },
});

facets.register("coupled", {
  label: "Change coupling",
  kind: "number",
  meaning: "How many other things this keeps changing together with. Needs a history overlay.",
  better: "low",
  value(e, world) {
    if (!world.couplings.length) return null;
    const inside = new Set([e.id, ...world.descendants(e.id)]);
    return world.couplingsNow().filter((c) => inside.has(c.a) !== inside.has(c.b)).length;
  },
});
