// The rule: everything drawn is data. A mesh may be in the scene only if it
// can name the thing in the atlas it stands for. That name is a DataRef. The
// scene picks by it, the hover card describes it, and a click acts on it.
//
// A ref is set on the root of whatever stands for one thing, and every mesh
// under that root answers for it. A part of a shape that stands for something
// narrower (a crate for one flow, a pip for one note) carries its own ref.
//
// The few things that show view state, not data, are exempt and say why.
// `audit` finds anything that is neither, and the tests fail on it.
import type * as THREE from "three";

/** The kinds of thing the core draws. A plugin names its own, prefixed with its pack: `neon:beam`. */
export type CoreRefType = "entity" | "edge" | "group" | "start" | "step" | "coupling" | "story" | "live" | "file" | "symbol" | "home" | "decision";
export type CoreRefPart = "body" | "badge" | "pip" | "port" | "crate" | "gate" | "floor" | "marker" | "lamp" | "switch" | "rung" | "pillar" | "fork" | "arc" | "figure" | "trunk" | "load" | "spark"
  // Live data (see live/): an error ring, an issue, a tank's level, a traffic meter, a request in flight, a link the map lacks. A log line is a "spark" too.
  | "ring" | "issue" | "tank" | "meter" | "bead" | "drift" | "work"
  // Team knowledge (see team/): a home's slot, a decision's flag, an asset set's unused count.
  | "slot" | "flag" | "unused";

export interface DataRef {
  /**
   * What kind of atlas thing this is. A describer is looked up by `type.part`,
   * then by `type` (ui/describe.ts), so a new type needs one registered.
   */
  type: CoreRefType | (string & {});
  /** Entity id, bundle key or group id. For a step, the flow id. For a coupling or a live link the map lacks, `a|b`. For a story, a home or a decision, its id. */
  id: string;
  /** Which piece of the drawing, when one thing is drawn in pieces. */
  part?: CoreRefPart | (string & {});
  /** A note's index for a pip, a step's index (from 1) for a crate, a gate or the marker, an issue's index. */
  index?: number;
  /** The flow a crate or a gate belongs to. */
  flow?: string;
  /** Which end of a link a port is on. */
  end?: "a" | "b";
  /** For a symbol: its place in its file's list. `index` is then the file's place in the entity's files. */
  sub?: number;
}

/** Why something drawn may have no data behind it. This list is the whole exemption. */
export const EXEMPT = {
  selection: "The box around what is selected.",
  hover: "The box around what the pointer is over, or the light along the link it is over.",
  related: "The boxes around what the selection uses and what uses it.",
  "flow-highlight": "The pulsing box around the current step.",
  backdrop: "Far points that give a floating scene depth, or the bench the map stands on.",
  shadow: "The soft shadow under a part, from the light. The part above it answers for it.",
} as const;

export type ExemptReason = keyof typeof EXEMPT;

export function tag<T extends THREE.Object3D>(object: T, ref: DataRef): T {
  object.userData.ref = ref;
  return object;
}

export function exempt<T extends THREE.Object3D>(object: T, reason: ExemptReason): T {
  object.userData.exempt = reason;
  return object;
}

/** The ref an object answers for: its own, or the nearest one above it. */
export function refOf(object: THREE.Object3D | null): DataRef | null {
  for (let at = object; at; at = at.parent) {
    if (at.userData.ref) return at.userData.ref as DataRef;
    if (at.userData.exempt) return null;
  }
  return null;
}

function isExempt(object: THREE.Object3D | null): boolean {
  for (let at = object; at; at = at.parent) {
    if (at.userData.exempt) return true;
    if (at.userData.ref) return false;
  }
  return false;
}

const drawable = (o: THREE.Object3D) =>
  Boolean((o as THREE.Mesh).isMesh || (o as THREE.Line).isLine || (o as THREE.Points).isPoints);

/**
 * Everything under `root` that is drawn but stands for nothing. An instanced
 * mesh answers per copy through `userData.refs`, so it needs no ref of its own.
 */
export function audit(root: THREE.Object3D): THREE.Object3D[] {
  const inert: THREE.Object3D[] = [];
  const visit = (object: THREE.Object3D): void => {
    if (!object.visible) return; // What is not drawn needs no meaning.
    if (drawable(object) && !Array.isArray(object.userData.refs) && !refOf(object) && !isExempt(object)) inert.push(object);
    for (const child of object.children) visit(child);
  };
  visit(root);
  return inert;
}

export const refKey = (ref: DataRef | null): string | null =>
  ref ? [ref.type, ref.id, ref.part ?? "", ref.index ?? "", ref.flow ?? "", ref.end ?? "", ref.sub ?? ""].join("|") : null;
