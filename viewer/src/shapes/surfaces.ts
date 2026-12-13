// Surfaces: the materials a shape is made of. This is the only place materials
// are created, so a different renderer or a new material is a change in one file.
import * as THREE from "three";
import { Registry } from "../registry";
import { mixHex, type Theme } from "../style/themes";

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

function edge(color: string, opacity: number): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity });
}

function lit(spec: SurfaceSpec, extra: THREE.MeshStandardMaterialParameters = {}): THREE.Material {
  return new THREE.MeshStandardMaterial({
    color: spec.color,
    roughness: 0.58,
    metalness: 0.08,
    emissive: spec.color,
    emissiveIntensity: 0.08 + spec.emphasis * 0.75,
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
  edge: edge(mixHex(spec.color, spec.theme.tokens.ink ?? "#ffffff", 0.45), 0.4 * spec.opacity),
}));

// Reads as supporting material: tooling, CI, scaffolding.
surfaces.register("striped", (spec) => ({
  fill: lit(spec, { map: stripeTexture() }),
  edge: edge(mixHex(spec.color, spec.theme.tokens.ink ?? "#ffffff", 0.45), 0.4 * spec.opacity),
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
