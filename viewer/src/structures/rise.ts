// Time rising above the map: a flow drawn as a sequence diagram that stands on
// the stations it passes through.
//
// Each station the flow touches grows a pillar. Each step is a rung one level
// higher than the last, from the station the work left to the station it
// reached. Seen from the front it reads as a sequence diagram. Seen from above
// it is still the map. Height carries one meaning only: order.
//
//   pillar   one participant
//   rung     one step. Lit up to the current step, quiet after it
//   knot     a step that stays inside one station
//   stub     another flow that leaves this one here, on a condition
//
// A flow that forks from another shows the steps they share first, drawn
// quieter, so the reader sees it is the same journey up to one decision.
import type { FlowNode, World } from "../atlas/world";
import type { Vec3 } from "../layout/types";
import { mixHex } from "../style/themes";
import { layers, type FrameExtra, type LayerContext } from "../view/layers";
import { nearestVisible } from "../view/visible";

export interface RiseStep {
  /** The flow this step belongs to. For shared steps, the flow forked from. */
  flow: string;
  /** Step number in that flow, from 1. */
  index: number;
  at: string;
  /** Part of the parent's journey, shown before the fork. */
  shared: boolean;
}

interface ForkInfo {
  flow?: string;
  after?: number;
  when?: string;
}

export const forkOf = (flow: FlowNode): ForkInfo | null => (flow.raw as { forks?: ForkInfo | null }).forks ?? null;

/** The id a fork names, in the world's namespace: a child document's ids carry its prefix. */
function resolve(world: World, flow: FlowNode, id: string | undefined): FlowNode | undefined {
  const prefix = world.docs[flow.doc]?.prefix ?? "";
  return world.flows.find((f) => f.id === prefix + id);
}

export function parentOf(world: World, flow: FlowNode): { flow: FlowNode; after: number; when: string } | null {
  const fork = forkOf(flow);
  const parent = fork ? resolve(world, flow, fork.flow) : undefined;
  return parent && fork ? { flow: parent, after: Math.min(fork.after ?? 1, parent.steps.length), when: fork.when ?? "" } : null;
}

/** Flows that leave this one, by the step (from 1) they leave after. */
export function branchesOf(world: World, flow: FlowNode): { flow: FlowNode; after: number; when: string }[] {
  return world.flows
    .map((f) => ({ flow: f, parent: parentOf(world, f) }))
    .filter((x) => x.parent?.flow.id === flow.id)
    .map((x) => ({ flow: x.flow, after: x.parent!.after, when: x.parent!.when }));
}

/** The steps a flow shares with the flows it forked from, oldest first. */
function lineage(world: World, flow: FlowNode, seen: Set<string>): RiseStep[] {
  const parent = parentOf(world, flow);
  if (!parent || seen.has(parent.flow.id)) return [];
  seen.add(parent.flow.id);
  const shared = parent.flow.steps.slice(0, parent.after).map((s, i) => ({ flow: parent.flow.id, index: i + 1, at: s.at, shared: true }));
  return [...lineage(world, parent.flow, seen), ...shared];
}

/** Every step of the journey in order: what it shares with the flows it forked from, then its own. */
export function riseSequence(world: World, flowId: string): RiseStep[] {
  const flow = world.flows.find((f) => f.id === flowId);
  if (!flow) return [];
  const own = flow.steps.map((s, i) => ({ flow: flow.id, index: i + 1, at: s.at, shared: false }));
  return [...lineage(world, flow, new Set([flow.id])), ...own];
}

export const RISE = { gap: 0.8, level: 0.6, rung: 0.08, pillar: 0.035 };

/**
 * Where each rung stands, when something knows better than order. Live data
 * sets `levels` so the Time view can rise by real time: it returns one height
 * above the base per step of the sequence, or null to keep order heights.
 */
export const riseTiming: { levels: ((world: World, flowId: string, sequence: RiseStep[]) => number[] | null) | null } = { levels: null };

function compose(ctx: LayerContext): { extras: FrameExtra[] } {
  const { world, state, boxes, tokens } = ctx;
  const flow = state.flow && world.flows.find((f) => f.id === state.flow!.id);
  if (!flow) return { extras: [] };
  const sequence = riseSequence(world, flow.id)
    .map((step) => ({ ...step, seat: nearestVisible(world, ctx.visible, step.at) }))
    .filter((step): step is typeof step & { seat: string } => step.seat != null && boxes.has(step.seat));
  if (!sequence.length) return { extras: [] };

  const ink = tokens.ink ?? "#ffffff";
  const lit = tokens.warn ?? "#ffc857";
  const done = tokens["accent-1"] ?? "#6ea8fe";
  const quiet = mixHex(tokens.muted ?? "#888888", tokens.surface ?? "#222222", 0.35);
  const sharedCount = sequence.filter((s) => s.shared).length;
  const current = state.flow!.step; // 0 is the trigger: nothing has happened yet.

  const top = (id: string) => boxes.get(id)!.center[1] + boxes.get(id)!.size[1] / 2;
  const base = Math.max(...sequence.map((s) => top(s.seat))) + RISE.gap;
  const xz = (id: string, y: number): Vec3 => [boxes.get(id)!.center[0], y, boxes.get(id)!.center[2]];
  const extras: FrameExtra[] = [];
  const reach = new Map<string, number>();
  const heights = riseTiming.levels?.(world, flow.id, sequence) ?? null;
  const levelOf = (i: number) => (heights && heights.length === sequence.length ? heights[i]! : i * RISE.level);

  sequence.forEach((step, i) => {
    const y = base + levelOf(i);
    const from = i > 0 ? sequence[i - 1]!.seat : step.seat;
    reach.set(step.seat, y);
    reach.set(from, Math.max(reach.get(from) ?? 0, y));
    const own = !step.shared;
    const number = own ? step.index : 0;
    const color = !own ? quiet : number === current ? lit : number < current ? done : mixHex(done, quiet, 0.7);
    const ref = { type: "step" as const, id: step.flow, part: "rung" as const, index: step.index, flow: step.flow };
    const radius = number === current && own ? RISE.rung * 1.6 : RISE.rung;
    if (from !== step.seat) {
      // An arrow from the station the work left to the one it reached, like a sequence diagram's message.
      extras.push({ kind: "tube", key: `rise:${i}`, ref, points: [xz(from, y), xz(step.seat, y)], radius, color, opacity: 1, arrow: true });
    } else {
      // A step that stays inside one station: a bead on its pillar.
      extras.push({ kind: "box", key: `rise:${i}:bead`, ref, center: xz(step.seat, y), size: [0.36, 0.36, 0.36], color, opacity: 1 });
    }
  });

  for (const [seat, y] of reach) {
    const from = top(seat);
    extras.push({
      kind: "tube",
      key: `rise:pillar:${seat}`,
      ref: { type: "entity", id: seat, part: "pillar" },
      points: [xz(seat, from), xz(seat, y + 0.2)],
      radius: RISE.pillar,
      color: mixHex(ink, quiet, 0.55),
      opacity: 1,
    });
  }

  // Stubs: the flows that leave this journey, where they leave it.
  for (const branch of branchesOf(world, flow)) {
    const i = sharedCount + branch.after - 1;
    const step = sequence[i];
    if (!step) continue;
    const y = base + levelOf(i);
    const [x, , z] = xz(step.seat, y);
    extras.push({
      kind: "tube",
      key: `rise:stub:${branch.flow.id}`,
      ref: { type: "step", id: branch.flow.id, part: "fork", index: 1, flow: branch.flow.id },
      points: [[x, y, z], [x + 0.25, y + RISE.level * 0.5, z + 0.5], [x + 0.25, y + RISE.level, z + 0.9]],
      radius: RISE.rung,
      color: lit,
      opacity: 1,
      dash: true,
    });
  }
  return { extras };
}

layers.register("rise", {
  label: "Time",
  meaning: "While a flow is open, draw its steps as rungs rising above the stations, lowest first.",
  available: (world) => world.flows.length > 0,
  compose,
});
