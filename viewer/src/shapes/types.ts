// The shape contract. A builder never reads the atlas. It gets plain param
// values and a small context, and returns three.js objects. That is why a
// shape can be developed and looked at on its own in the gallery.
import type * as THREE from "three";
import type { Scalar } from "../atlas/types";
import type { Vec3 } from "../layout/types";
import { Registry } from "../registry";
import type { Theme } from "../style/themes";
import type { Finish } from "./surfaces";

export type Params = Record<string, Scalar>;

export interface BuildContext {
  theme: Theme;
  /** `space` floats freely, `ground` stands on plates. Enclosures draw differently in each. */
  mode: "space" | "ground";
  /** Make the materials for a surface name. Builders never create materials themselves. */
  finish(surface: string, color: string, opacity: number, emphasis?: number): Finish;
}

export interface NodeShape {
  category: "node";
  /** Size of the box the shape fits in. Layout uses this, so it must match what `build` draws. */
  bounds(params: Params): Vec3;
  /** Build the shape centred on the origin. */
  build(params: Params, ctx: BuildContext): THREE.Object3D;
}

export interface Connector {
  object: THREE.Object3D;
  /** Move the connector. Called every frame while its ends are moving. */
  setEnds(from: THREE.Vector3, to: THREE.Vector3): void;
  /**
   * Follow a routed path of straight runs, when the layout routes links itself
   * (belts on a factory floor). Optional: without it the scene calls `setEnds`
   * with the path's first and last point.
   */
  setPath?(points: THREE.Vector3[]): void;
  /** Advance any motion. `t` is seconds. */
  tick?(t: number): void;
  /**
   * Where the link passes through the wall of something, for connectors that
   * mark the crossing (an arc's portal). Called after `setPath`.
   */
  setCrossings?(crossings: { at: THREE.Vector3; color: string }[]): void;
  /** Where a travelling marker sits, from 0 at `from` to 1 at `to`. */
  pointAt(t: number, target: THREE.Vector3): THREE.Vector3;
}

export interface ConnectorContext extends BuildContext {
  directed: boolean;
  /** Thickness multiplier for a bundle of several relationships. */
  bundle: number;
  /** The router in use, so a connector can draw to suit it. `conveyor` means belts. */
  routing?: string;
  /**
   * Set when this is not one link but the trunk: the stretch this many links of
   * one look share (view/trunks.ts). Drawn wider, and over the riders' own belts.
   */
  trunk?: number;
  /** The link has no cited source: a guess. Only passed to shapes with `drawsInferred`. */
  inferred?: boolean;
}

export interface ConnectorShape {
  category: "connector";
  /**
   * The shape draws an inferred link its own way (from `ctx.inferred`), so the
   * scene does not ghost it to see-through as it does every other connector.
   */
  drawsInferred?: boolean;
  build(params: Params, ctx: ConnectorContext): Connector;
}

export interface EnclosureContext extends BuildContext {
  /** Full extent of the box the enclosure wraps. */
  size: Vec3;
  /** How deep the owner is nested, 1 at the top, when it is an open container. */
  depth?: number;
  /** For a layer drawn as a terrace: how high its raised floor stands (the members stand on it). */
  terrace?: number;
}

export interface EnclosureShape {
  category: "enclosure";
  /** Build the enclosure centred on the origin, sized to `ctx.size`. */
  build(params: Params, ctx: EnclosureContext): THREE.Object3D;
  /** True when the shape has no geometry and recolours its members instead. */
  tints?: boolean;
}

export type Shape = NodeShape | ConnectorShape | EnclosureShape;

export const shapes = new Registry<Shape>("shape");

export const num = (params: Params, name: string, fallback: number): number => {
  const value = params[name];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
};
export const str = (params: Params, name: string, fallback: string): string => {
  const value = params[name];
  return typeof value === "string" ? value : fallback;
};
export const flag = (params: Params, name: string): boolean => params[name] === true;
