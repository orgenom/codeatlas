// The mini-map: the floor from above, where the camera looks, and what is
// selected. Click or drag on it to move the camera there.
import type { Api } from "../ui/api";
import { h } from "../ui/dom";
import { onEscape } from "../ui/escape";
import type { Frame } from "../view/compose";
import { FIRST } from "../view/firstView";
import { FIT } from "../scene/framing";
import { setCover } from "../ui/covers";

/** Below this window width (CSS pixels) a phone has no room for the mini-map beside the map (FIRST.phone). */
export const MINIMAP_FROM = 600;

const SIZE = 168;
const PAD = 8;

/**
 * One number for everything the floor layer shows: where each part and zone is, how big, and whether it
 * is faded, picked or lit. Two frames with the same number draw the same floor. Plain arithmetic, so a
 * map of tens of thousands of parts is checked in well under a millisecond.
 */
export function floorKey(frame: Pick<Frame, "nodes" | "enclosures">): number {
  let key = frame.nodes.length * 31 + frame.enclosures.length;
  const mix = (v: number): void => {
    key = (Math.imul(key, 16777619) ^ Math.round(v * 4)) >>> 0;
  };
  for (const n of frame.nodes) {
    mix(n.center[0]);
    mix(n.center[2]);
    mix(n.size[0]);
    mix(n.size[2]);
    mix((n.glass ? 1 : 0) + (n.selected ? 2 : 0) + (n.lit ? 4 : 0));
  }
  for (const e of frame.enclosures) {
    mix(e.center[0]);
    mix(e.center[2]);
    mix(e.size[0]);
    mix(e.size[2]);
  }
  return key;
}

export function mountMinimap(root: HTMLElement, api: Api): () => void {
  const canvas = h("canvas", { class: "minimap-canvas" });
  const scale = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = SIZE * scale;
  canvas.height = SIZE * scale;
  const el = h("div", { class: "minimap surface", title: "The whole floor from above. Click to open it large."}, canvas);
  el.hidden = true;
  root.append(el);
  const ctx = canvas.getContext("2d");

  /** World x,z to canvas pixels, and back. Recomputed each draw. */
  let fit = { minX: 0, minZ: 0, k: 1, offX: 0, offZ: 0 };

  function goTo(event: PointerEvent): void {
    const box = canvas.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * SIZE;
    const pz = ((event.clientY - box.top) / box.height) * SIZE;
    api.lookAt((px - fit.offX) / fit.k + fit.minX, (pz - fit.offZ) / fit.k + fit.minZ);
    el.dataset.jumped = "1";
  }
  // Small, it is an overview: a click opens it large. Large, a click or a drag moves the camera there,
  // and letting go folds it back (UI study round 13, pick 16B).
  canvas.addEventListener("pointerdown", (event) => {
    if (!el.classList.contains("is-big")) {
      el.classList.add("is-big");
      el.title = "Click or drag to look there";
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    goTo(event);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.buttons & 1 && el.classList.contains("is-big")) goTo(event);
  });
  canvas.addEventListener("pointerup", () => {
    if (el.dataset.jumped) fold();
  });
  const fold = () => {
    el.classList.remove("is-big");
    el.title = "The whole floor from above. Click to open it large.";
    delete el.dataset.jumped;
  };
  // Opened large by a click, so the next Esc folds it (escape.ts).
  const dropEscape = onEscape({ name: "mini-map", layer: "popup", el, isOpen: () => !el.hidden && el.classList.contains("is-big"), close: fold });
  window.addEventListener("pointerdown", (event) => !el.contains(event.target as Node) && fold(), true);

  // Two layers, because they change at different times: the floor (every part, tens of thousands on a
  // huge map) only when the map itself changes, the camera mark on every frame the camera moves.
  const floor = document.createElement("canvas");
  floor.width = canvas.width;
  floor.height = canvas.height;
  const floorCtx = floor.getContext("2d");
  let drawnFrame: Frame | null = null;
  let drawnKey = NaN;
  let drawnTheme = "";
  let drawnCamera: number[] = [];
  let marker = "#6cf";
  let inks: { theme: string; ink: string; warn: string; marker: string; border: string } | null = null;
  let raf = 0;

  function drawFloor(frame: Frame): void {
    if (!floorCtx) return;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const list of [frame.nodes, frame.enclosures]) {
      for (const n of list) {
        minX = Math.min(minX, n.center[0] - n.size[0] / 2);
        maxX = Math.max(maxX, n.center[0] + n.size[0] / 2);
        minZ = Math.min(minZ, n.center[2] - n.size[2] / 2);
        maxZ = Math.max(maxZ, n.center[2] + n.size[2] / 2);
      }
    }
    const k = (SIZE - PAD * 2) / Math.max(maxX - minX, maxZ - minZ, 1);
    fit = { minX, minZ, k, offX: (SIZE - (maxX - minX) * k) / 2, offZ: (SIZE - (maxZ - minZ) * k) / 2 };
    const x = (v: number) => (v - minX) * k + fit.offX;
    const z = (v: number) => (v - minZ) * k + fit.offZ;
    // The theme's colours are read once a theme, not once a draw: asking the page for them in the
    // middle of a change makes it work out every style there and then (38 ms on a press on a huge map).
    const theme = api.store.state.theme;
    if (inks?.theme !== theme) {
      const css = getComputedStyle(root);
      const color = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
      inks = { theme, ink: color("--ink", "#dde"), warn: color("--warn", "#fb3"), marker: color("--accent-1", "#6cf"), border: color("--panel-border", "#567") };
    }
    const { ink, warn } = inks;
    marker = inks.marker;

    const c = floorCtx;
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.clearRect(0, 0, SIZE, SIZE);
    c.lineWidth = 1;
    c.strokeStyle = inks.border;
    for (const e of frame.enclosures) c.strokeRect(x(e.center[0] - e.size[0] / 2), z(e.center[2] - e.size[2] / 2), e.size[0] * k, e.size[2] * k);
    let fill = "";
    let alpha = -1;
    for (const n of frame.nodes) {
      const nextAlpha = n.glass ? 0.25 : 0.9;
      const nextFill = n.lit ? warn : n.selected ? marker : ink;
      if (nextAlpha !== alpha) c.globalAlpha = alpha = nextAlpha;
      if (nextFill !== fill) c.fillStyle = fill = nextFill;
      c.fillRect(x(n.center[0] - n.size[0] / 2), z(n.center[2] - n.size[2] / 2), Math.max(2, n.size[0] * k), Math.max(2, n.size[2] * k));
    }
    c.globalAlpha = 1;
  }

  /** Whether it shows now, and the edge it covers for Fit (FIT.covers "all": the corner it stands in). */
  function wanted(frame: Frame | null): boolean {
    const on = api.store.state.show.has("map") && !!frame && frame.nodes.length > 1 && !!ctx && !(FIRST.phone && innerWidth < MINIMAP_FROM);
    if (el.hidden === on) el.hidden = !on;
    setCover(el, FIT.covers === "all" ? "corner" : null);
    return on;
  }

  function draw(): void {
    raf = requestAnimationFrame(draw);
    const frame = api.frame();
    const on = wanted(frame);
    if (!on || !frame || !ctx) return;

    // The floor: looked at only when the app hands over another frame, and redrawn only if what it shows differs.
    const theme = api.store.state.theme;
    let redraw = false;
    if (frame !== drawnFrame || theme !== drawnTheme) {
      const key = floorKey(frame);
      if (key !== drawnKey || theme !== drawnTheme) {
        drawFloor(frame);
        redraw = true;
      }
      drawnFrame = frame;
      drawnKey = key;
      drawnTheme = theme;
    }
    const camera = api.camera();
    const pose = camera ? [...camera.position, ...camera.target].map((v) => Math.round(v * 10)) : [];
    if (!redraw && pose.length === drawnCamera.length && pose.every((v, i) => v === drawnCamera[i])) return;
    drawnCamera = pose;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(floor, 0, 0);
    if (camera) {
      // Where the camera looks (ring) and where it stands (line back toward it).
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      const tx = (camera.target[0] - fit.minX) * fit.k + fit.offX;
      const tz = (camera.target[2] - fit.minZ) * fit.k + fit.offZ;
      const dx = camera.position[0] - camera.target[0];
      const dz = camera.position[2] - camera.target[2];
      const reach = Math.hypot(dx, dz) || 1;
      const height = Math.hypot(reach, camera.position[1] - camera.target[1]);
      ctx.strokeStyle = marker;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(tx, tz, Math.max(4, Math.min(SIZE / 3, height * fit.k * 0.18)), 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(tx, tz);
      ctx.lineTo(tx + (dx / reach) * 12, tz + (dz / reach) * 12);
      ctx.stroke();
    }
  }
  // Shown (or not) at once, so the Fit that follows the first frame already keeps clear of it.
  wanted(api.frame());
  raf = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(raf);
    dropEscape();
    el.remove();
  };
}
