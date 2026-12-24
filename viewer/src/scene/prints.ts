// Print: text marked on a surface, the way a chip carries its part number and
// a board its silkscreen.
//
// A name pin (scene/pins.ts) floats in the page and covers what is behind it.
// A print lies on the thing it names, turns with it and is covered by whatever
// stands in front, so a board can carry hundreds of names and still read as a
// board. Prints are plain data (`FrameExtra` of kind `print`, view/layers.ts),
// so any layer can add them.
//
// All prints of a frame are one mesh and one texture: each distinct line of
// text is drawn once into an atlas, and each print is a flat quad that shows
// its piece of it. A thousand names cost one draw. The mesh is rebuilt only
// when the set of prints changes, never per frame. It does not answer to the
// pointer: a click on a name lands on the part under it.
import * as THREE from "three";
import type { FrameExtra } from "../view/layers";

export type Print = Extract<FrameExtra, { kind: "print" }>;

/** Height of one line in the atlas, in pixels, and the font size drawn in it. */
const ROW = 44;
const FONT = 32;
const ATLAS_WIDTH = 2048;
const ATLAS_MAX_HEIGHT = 4096;
/** A line too long for its place is drawn narrower, down to this share of its height's natural width. Past that it is cut. */
const SQUEEZE = 0.62;

const SANS = '"Barlow Semi Condensed", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
const MONO = '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const fontOf = (print: Pick<Print, "mono" | "bold">) => `${print.bold ? 700 : 500} ${FONT}px ${print.mono ? MONO : SANS}`;

interface Slot {
  x: number;
  y: number;
  w: number;
}

/**
 * Fit a line into a width: its natural width when it fits, squeezed when it nearly does, cut with an
 * ellipsis when it does not. `measure` gives a text's natural width in units of line height.
 */
export function fitLine(text: string, width: number, height: number, measure: (text: string) => number): { text: string; width: number } {
  const natural = measure(text) * height;
  if (natural <= width) return { text, width: natural };
  if (natural * SQUEEZE <= width) return { text, width };
  let cut = text;
  while (cut.length > 1 && measure(`${cut}…`) * height * SQUEEZE > width) cut = cut.slice(0, -1);
  if (cut.length <= 1 && measure(`${cut}…`) * height * SQUEEZE > width) return { text: "", width: 0 };
  const shown = `${cut.trimEnd()}…`;
  return { text: shown, width: Math.min(width, measure(shown) * height) };
}

/** The corners of a line of print `width` by `height`. It reads along +x by default, or along -z (bottom to top) when turned. Its top is away from the reader. */
export function printQuad(print: Pick<Print, "at" | "align" | "turned">, width: number, height: number): [number, number, number][] {
  const [ax, ay, az] = print.at;
  const left = print.align === "center" ? -width / 2 : print.align === "right" ? -width : 0;
  const corner = (u: number, v: number): [number, number, number] => {
    const along = left + u * width;
    const across = (v - 0.5) * height;
    return print.turned ? [ax + across, ay, az - along] : [ax + along, ay, az + across];
  };
  return [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)];
}

export class PrintLayer {
  readonly object = new THREE.Group();
  private mesh: THREE.Mesh | null = null;
  private signature = "";
  private readonly canvas = typeof document === "undefined" ? null : document.createElement("canvas");
  /** The 2D pen, or null where there is none to draw text with (a test without a browser): then nothing is printed. */
  private pen(): CanvasRenderingContext2D | null {
    return typeof this.canvas?.getContext === "function" ? this.canvas.getContext("2d") : null;
  }
  private readonly widths = new Map<string, number>();

  /** A text's natural width, in units of its line height. */
  private measure(text: string, print: Pick<Print, "mono" | "bold">): number {
    const key = `${fontOf(print)}|${text}`;
    let width = this.widths.get(key);
    if (width == null) {
      const g = this.pen();
      if (g) {
        g.font = fontOf(print);
        width = (g.measureText(text).width + 4) / ROW;
      } else width = text.length * 0.42;
      this.widths.set(key, width);
    }
    return width;
  }

  /**
   * Whether a print at `height` shows the whole of the name it carries: not cut, or cut only after the
   * name (an area's "VIEWER · 12 PA…" still names it). Squeezed counts as whole.
   */
  namesFully(print: Print, height: number): boolean {
    const fitted = fitLine(print.text, print.width, height, (text) => this.measure(text, print));
    if (!fitted.text) return false;
    if (!fitted.text.endsWith("…") || fitted.text === print.text) return true;
    const name = print.text.split(" · ")[0]!;
    return fitted.text.slice(0, -1).length >= name.length;
  }

  /** Where a print's four corners stand, drawn at `height`: what a name pin keeps clear of. */
  cornersOf(print: Print, height: number): [number, number, number][] {
    return printQuad(print, fitLine(print.text, print.width, height, (text) => this.measure(text, print)).width, height);
  }

  update(prints: Print[]): void {
    const signature = JSON.stringify(prints);
    if (signature === this.signature) return;
    this.signature = signature;
    this.clear();
    if (!prints.length || !this.canvas || !this.pen()) return;

    // Lay every distinct line into the atlas, row by row. Bigger prints first, so if the atlas fills up the small ones go.
    const fitted = prints.map((print) => ({ print, ...fitLine(print.text, print.width, print.height, (text) => this.measure(text, print)) })).filter((f) => f.text);
    fitted.sort((a, b) => b.print.height - a.print.height);
    const slots = new Map<string, Slot>();
    let [x, y] = [0, 0];
    const drawn: { text: string; font: string; slot: Slot }[] = [];
    for (const f of fitted) {
      const key = `${fontOf(f.print)}|${f.text}`;
      if (slots.has(key)) continue;
      const w = Math.min(ATLAS_WIDTH, Math.ceil(this.measure(f.text, f.print) * ROW));
      if (x + w > ATLAS_WIDTH) [x, y] = [0, y + ROW];
      if (y + ROW > ATLAS_MAX_HEIGHT) break;
      const slot = { x, y, w };
      slots.set(key, slot);
      drawn.push({ text: f.text, font: fontOf(f.print), slot });
      x += w + 2;
    }
    let height = 64;
    while (height < y + ROW) height *= 2;
    this.canvas.width = ATLAS_WIDTH;
    this.canvas.height = height;
    const g = this.pen()!;
    g.clearRect(0, 0, ATLAS_WIDTH, height);
    g.fillStyle = "#ffffff";
    g.textBaseline = "middle";
    for (const d of drawn) {
      g.font = d.font;
      g.fillText(d.text, d.slot.x + 2, d.slot.y + ROW / 2 + 1, d.slot.w - 4);
    }

    const count = fitted.filter((f) => slots.has(`${fontOf(f.print)}|${f.text}`)).length;
    const position = new Float32Array(count * 12);
    const uv = new Float32Array(count * 8);
    const color = new Float32Array(count * 16);
    const index = new Uint32Array(count * 6);
    const tint = new THREE.Color();
    let i = 0;
    for (const f of fitted) {
      const slot = slots.get(`${fontOf(f.print)}|${f.text}`);
      if (!slot) continue;
      const { print } = f;
      const corners = printQuad(print, f.width, print.height);
      corners.forEach((c, k) => position.set(c, i * 12 + k * 3));
      const [u0, u1] = [slot.x / ATLAS_WIDTH, (slot.x + slot.w) / ATLAS_WIDTH];
      const [v0, v1] = [1 - slot.y / height, 1 - (slot.y + ROW) / height];
      uv.set([u0, v0, u1, v0, u1, v1, u0, v1], i * 8);
      tint.set(print.color);
      for (let k = 0; k < 4; k++) color.set([tint.r, tint.g, tint.b, print.opacity], i * 16 + k * 4);
      index.set([i * 4, i * 4 + 3, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 1], i * 6);
      i++;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geometry.setAttribute("color", new THREE.BufferAttribute(color, 4));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    const map = new THREE.CanvasTexture(this.canvas);
    map.anisotropy = 8;
    map.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({ map, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.raycast = () => {};
    // Every line of print names a part (its ref), so the one mesh stands for those parts; the picker leaves it out.
    this.mesh.userData.refs = fitted.map((f) => f.print.ref);
    this.object.add(this.mesh);
  }

  private clear(): void {
    if (!this.mesh) return;
    this.object.remove(this.mesh);
    this.mesh.geometry.dispose();
    const material = this.mesh.material as THREE.MeshBasicMaterial;
    material.map?.dispose();
    material.dispose();
    this.mesh = null;
  }

  dispose(): void {
    this.signature = "";
    this.clear();
  }
}
