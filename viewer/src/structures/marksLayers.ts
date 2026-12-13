// Two always-on layers that put behaviour onto the stations themselves:
//
//   lamp    one lifecycle state: a segment of a halo floating over the roof
//           of the entity that owns the lifecycle. The lit lamp is the state the open flow has
//           left it in, or the state it starts in when no flow is open.
//   switch  a decision: a step after which another flow takes a different
//           turn. A points lever on the station where the paths part, one
//           notch per way on, leaning toward the way the playing flow took.
import type { EntityNode, FlowNode, World } from "../atlas/world";
import { mixHex } from "../style/themes";
import { layers, type FrameExtra, type LayerContext } from "../view/layers";
import type { DataRef } from "../scene/dataref";
import type { FrameMark } from "../view/marks";
import { nearestVisible } from "../view/visible";
import { branchesOf } from "./rise";

export interface State {
  id: string;
  name: string;
  summary?: string | null;
  initial?: boolean;
  final?: boolean;
}

export interface Transition {
  from: string;
  to: string;
  trigger: string;
  guard?: string | null;
}

export interface Lifecycle {
  of: string;
  states: State[];
  transitions?: Transition[];
}

export const lifecycleOf = (entity: EntityNode | undefined): Lifecycle | null =>
  (entity?.raw as { lifecycle?: Lifecycle | null } | undefined)?.lifecycle ?? null;

interface StepState {
  of?: string | null;
  to: string;
}

/** The entity a step's state change is about, in the world's namespace. */
export function stateTarget(world: World, flow: FlowNode, index: number): { entity: string; state: string } | null {
  const step = flow.steps[index];
  const change = (step?.raw as { state?: StepState | null } | undefined)?.state;
  if (!step || !change) return null;
  const prefix = world.docs[flow.doc]?.prefix ?? "";
  return { entity: change.of ? prefix + change.of : step.at, state: change.to };
}

/** The state an entity is in after `step` steps of a flow, or null if the flow has not touched it yet. */
export function stateAfter(world: World, flow: FlowNode, step: number, entity: string): string | null {
  let state: string | null = null;
  for (let i = 0; i < Math.min(step, flow.steps.length); i++) {
    const change = stateTarget(world, flow, i);
    if (change?.entity === entity) state = change.state;
  }
  return state;
}

export const LAMP = 0.15;

/** How a lamp looks for a state: which is lit, and how tall it stands. */
function lampLook(s: State, now: string | null, tokens: Record<string, string>): { color: string; tall: number } {
  const on = now ? s.id === now : Boolean(s.initial);
  const color = on
    ? now
      ? (tokens.warn ?? "#ffc857")
      : (tokens.good ?? "#5ad19a")
    : s.final
      ? mixHex(tokens.muted ?? "#888888", tokens.ink ?? "#ffffff", 0.35)
      : mixHex(tokens.muted ?? "#888888", tokens.surface ?? "#222222", 0.3);
  return { color, tall: on ? 0.2 : 0.07 };
}

function lamps(ctx: LayerContext): { marks: FrameMark[]; extras: FrameExtra[] } {
  const { world, state, boxes, tokens } = ctx;
  const flow = state.flow ? world.flows.find((f) => f.id === state.flow!.id) : undefined;
  const marks: FrameMark[] = [];
  const extras: FrameExtra[] = [];
  for (const [id, box] of boxes) {
    const cycle = lifecycleOf(world.entities.get(id));
    if (!cycle) continue;
    const now = flow ? stateAfter(world, flow, state.flow!.step, id) : null;
    const [w, h, d] = box.size;
    if (!box.station) {
      // The keeper is open, so there is no roof: the lamps stand in a row along the front of its floor.
      const pitch = LAMP * 1.8;
      const floor = box.center[1] - h / 2;
      cycle.states.forEach((s, index) => {
        const { color, tall } = lampLook(s, now, tokens);
        extras.push({
          kind: "box",
          key: `lamp:${id}:${index}`,
          ref: { type: "entity", id, part: "lamp", index },
          center: [box.center[0] - w / 2 + LAMP * 2 + index * pitch, floor + tall / 2 + 0.08, box.center[2] + d / 2 - LAMP * 1.5],
          size: [LAMP, tall, LAMP],
          color,
          opacity: box.glass ? 0.25 : 1,
        });
      });
      continue;
    }
    // A halo floating over the roof, cut into one segment per state. It starts
    // at the front and runs clockwise seen from above, in the order the states
    // are written; the current state's segment is lit and thicker.
    const n = cycle.states.length;
    const radius = Math.max(LAMP * 1.5, Math.min(w, d) * 0.5);
    const step = (Math.PI * 2) / n;
    const chord = Math.max(0.04, 2 * radius * Math.sin(step / 2) - (n > 1 ? 0.07 : 0));
    cycle.states.forEach((s, index) => {
      const angle = (index + 0.5) * step;
      const { color, tall } = lampLook(s, now, tokens);
      const thick = tall > 0.1 ? 0.07 : 0.04;
      marks.push({
        ref: { type: "entity", id, part: "lamp", index },
        kind: "lamp",
        color,
        size: [n > 1 ? chord : radius * 2, thick, thick],
        // Turned so the segment lies along the ring at its angle.
        turn: [0, angle, 0],
        on: { node: id, offset: [Math.sin(angle) * radius * Math.cos(step / 2), h / 2 + 0.32, Math.cos(angle) * radius * Math.cos(step / 2)] },
        reach: 70,
        glass: box.glass,
      });
    });
  }
  return { marks, extras };
}

function switches(ctx: LayerContext): FrameMark[] {
  const { world, boxes, tokens, state } = ctx;
  const marks: FrameMark[] = [];
  const perSeat = new Map<string, number>();
  for (const flow of world.flows) {
    const branches = branchesOf(world, flow);
    const afters = new Set(branches.map((b) => b.after));
    for (const after of afters) {
      const step = flow.steps[after - 1];
      const seat = step && nearestVisible(world, ctx.visible, step.at);
      const box = seat ? boxes.get(seat) : undefined;
      if (!seat || !box?.station) continue;
      const slot = perSeat.get(seat) ?? 0;
      perSeat.set(seat, slot + 1);
      const [w, h, d] = box.size;
      // A railway points lever at the back corner: a base with one notch per way
      // on, and a lever leaning toward the way the playing flow took. With no
      // flow playing (or one that does not pass here) it stands upright.
      const ways = [flow.id, ...branches.filter((b) => b.after === after).map((b) => b.flow.id)];
      const taken = state.flow ? ways.indexOf(state.flow.id) : -1;
      const lean = (i: number) => (ways.length > 1 ? (i / (ways.length - 1) - 0.5) * 1.0 : 0);
      const ref: DataRef = { type: "step", id: flow.id, part: "switch", index: after, flow: flow.id };
      const warn = tokens.warn ?? "#ffc857";
      const [x, y, z] = [w / 2 - 0.2 - slot * 0.34, h / 2, -d / 2 + 0.14];
      const common = { ref, kind: "switch" as const, reach: 110, glass: box.glass };
      marks.push({ ...common, color: mixHex(tokens.surface ?? "#222222", tokens.ink ?? "#ffffff", 0.25), size: [0.3, 0.05, 0.14], on: { node: seat, offset: [x, y + 0.025, z] } });
      ways.forEach((_, i) => {
        const nx = x - Math.sin(lean(i)) * 0.3;
        marks.push({ ...common, color: i === taken ? warn : (tokens.ink ?? "#ffffff"), size: [0.03, 0.025, 0.1], on: { node: seat, offset: [nx, y + 0.06, z] } });
      });
      const angle = taken >= 0 ? lean(taken) : 0;
      marks.push({ ...common, color: warn, size: [0.035, 0.36, 0.035], form: "post", turn: [0, 0, angle], on: { node: seat, offset: [x, y + 0.05, z] } });
      marks.push({ ...common, color: mixHex(warn, "#ffffff", 0.3), size: [0.08, 0.08, 0.08], on: { node: seat, offset: [x - Math.sin(angle) * 0.36, y + 0.05 + Math.cos(angle) * 0.36, z] } });
    }
  }
  return marks;
}

layers.register("+lifecycle", {
  label: "Lifecycles",
  meaning: "A ring of lamps on anything that has states.",
  available: (world) => world.keep("lifecycles", () => [...world.entities.values()].some((e) => lifecycleOf(e))),
  compose: lamps,
});

layers.register("+switches", {
  label: "Forks",
  meaning: "A post where one flow parts from another.",
  available: (world) => world.flows.some((f) => (f.raw as { forks?: unknown }).forks),
  compose: (ctx) => ({ marks: switches(ctx) }),
});
