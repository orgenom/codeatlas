// Surfaces: the materials a shape is made of. This is the only place materials
// are created, so a different renderer or a new material is a change in one file.
import * as THREE from "three";
import { Registry } from "../registry";
import { mixHex, type Theme } from "../style/themes";
import { LOOK } from "../scene/look";

export interface Finish {
  /** Material for the shape's faces. */
  fill: THREE.Material;
  /** Material for its outline, or null for none. */
  edge: THREE.LineBasicMaterial | null;
}

export interface SurfaceSpec {
  color: string;
  opacity: number;
  /** 0 to 1, a glow for the few things a reader must not miss. */
  emphasis: number;
  theme: Theme;
}

export type Surface = (spec: SurfaceSpec) => Finish;

export const surfaces = new Registry<Surface>("surface");

/**
 * The room metal parts mirror (scene/finishing.ts sets it before anything is built). Null: metal has nothing
 * to mirror and is drawn as a plain finish instead, which would read black.
 */
export const room: { map: THREE.Texture | null } = { map: null };

/** Copper's colour (circuit/kit.ts COPPER), kept here so surfaces need not import a layout. */
const COPPER_HEX = "#c87533";

function edge(color: string, opacity: number): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity });
}

/** A box's edge lines as the look asks: today's light line, a dark ink line, or none (a shape outline or nothing). */
function outline(spec: SurfaceSpec): THREE.LineBasicMaterial | null {
  if (LOOK.edges === "outline" || LOOK.edges === "none") return null;
  if (LOOK.edges === "ink") return edge(mixHex(spec.color, "#000000", 0.62), 0.8 * spec.opacity);
  return edge(mixHex(spec.color, spec.theme.tokens.ink ?? "#ffffff", 0.45), 0.4 * spec.opacity);
}

/** How much a body glows in its own colour. With `glow: lights`, what is lit to be seen glows past white, so only it blooms. */
function selfGlow(emphasis: number): number {
  // Self-glow lifts every face evenly, so it also fills in shadows: less of it when shadows are on.
  const base = LOOK.finish === "today" && LOOK.shadow === "none" ? 0.08 : 0.03;
  const lit = base + emphasis * 0.75;
  return LOOK.glow === "lights" && emphasis > 0.25 ? lit * (1 + 0.9 * emphasis) : lit;
}

const FINISHES = {
  today: { roughness: 0.58, metalness: 0.08 },
  satin: { roughness: 0.4, metalness: 0.02 },
  matte: { roughness: 0.92, metalness: 0 },
};

function lit(spec: SurfaceSpec, extra: THREE.MeshStandardMaterialParameters = {}): THREE.Material {
  return new THREE.MeshStandardMaterial({
    color: spec.color,
    ...FINISHES[LOOK.finish],
    emissive: spec.color,
    emissiveIntensity: selfGlow(spec.emphasis),
    transparent: spec.opacity < 1,
    opacity: spec.opacity,
    depthWrite: spec.opacity >= 0.6,
    ...extra,
  });
}

let stripes: THREE.Texture | null = null;
function stripeTexture(): THREE.Texture | null {
  if (stripes || typeof document === "undefined") return stripes;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = "#6d6d6d";
  g.lineWidth = 12;
  for (let i = -64; i < 128; i += 32) {
    g.beginPath();
    g.moveTo(i, 64);
    g.lineTo(i + 64, 0);
    g.stroke();
  }
  stripes = new THREE.CanvasTexture(canvas);
  stripes.wrapS = stripes.wrapT = THREE.RepeatWrapping;
  stripes.repeat.set(2, 2);
  stripes.colorSpace = THREE.SRGBColorSpace;
  return stripes;
}

surfaces.register("solid", (spec) => ({
  fill: lit(spec),
  edge: outline(spec),
}));

// Gold, copper and tin: the parts that are the same on every component. With `metal: flat` they are solid.
surfaces.register("metal", (spec) => {
  if (LOOK.metal === "flat" || !room.map) return surfaces.get("solid")!(spec);
  return {
    fill: new THREE.MeshStandardMaterial({
      color: spec.color,
      // Copper is a little duller than gold and tin.
      roughness: spec.color.toLowerCase() === COPPER_HEX ? 0.42 : 0.3,
      metalness: 0.92,
      envMap: room.map,
      envMapIntensity: 1,
      emissive: spec.color,
      emissiveIntensity: Math.max(0.02, selfGlow(spec.emphasis) * 0.25),
      transparent: spec.opacity < 1,
      opacity: spec.opacity,
      depthWrite: spec.opacity >= 0.6,
    }),
    edge: outline(spec),
  };
});

// Reads as supporting material: tooling, CI, scaffolding.
surfaces.register("striped", (spec) => ({
  fill: lit(spec, { map: stripeTexture() }),
  edge: outline(spec),
}));

// Outline only: the thing is there, but it is not the point.
surfaces.register("wireframe", (spec) => ({
  fill: new THREE.MeshBasicMaterial({
    color: spec.color,
    transparent: true,
    opacity: 0.06 * spec.opacity,
    depthWrite: false,
  }),
  edge: edge(spec.color, 0.95 * spec.opacity),
}));

// Reads as not hand-written: generated code.
surfaces.register("hologram", (spec) => ({
  fill: new THREE.MeshBasicMaterial({
    color: spec.color,
    transparent: true,
    opacity: 0.2 * spec.opacity,
    blending: spec.theme.dark ? THREE.AdditiveBlending : THREE.NormalBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  }),
  edge: edge(mixHex(spec.color, "#ffffff", spec.theme.dark ? 0.35 : 0), 0.9 * spec.opacity),
}));

// What everything outside the focus turns into. Not offered to atlases.
surfaces.register("glass", (spec) => ({
  fill: new THREE.MeshBasicMaterial({
    color: spec.theme.glass,
    transparent: true,
    opacity: spec.theme.dark ? 0.07 : 0.08,
    depthWrite: false,
  }),
  edge: edge(spec.theme.glass, spec.theme.dark ? 0.26 : 0.28),
}));
