// The mini-map: the floor from above, where the camera looks, and what is
// selected. Click or drag on it to move the camera there.
import type { Api } from "../ui/api";
import { h } from "../ui/dom";

const SIZE = 168;
const PAD = 8;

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
  window.addEventListener("keydown", (event) => event.key === "Escape" && fold());
  window.addEventListener("pointerdown", (event) => !el.contains(event.target as Node) && fold(), true);

  let signature = "";
  let raf = 0;
  function draw(): void {
    raf = requestAnimationFrame(draw);
    const frame = api.frame();
    const on = api.store.state.show.has("map") && !!frame && frame.nodes.length > 1 && !!ctx;
    if (el.hidden === on) el.hidden = !on;
    if (!on || !frame || !ctx) return;
    const camera = api.camera();
    const css = getComputedStyle(root);
    const next = `${frame.nodes.length}|${frame.nodes.map((n) => `${Math.round(n.center[0] * 4)},${Math.round(n.center[2] * 4)},${n.glass ? 0 : 1}${n.selected ? "s" : ""}${n.lit ? "l" : ""}`).join(";")}|${camera ? camera.position.concat(camera.target).map((v) => v.toFixed(1)).join() : ""}|${css.getPropertyValue("--ink")}`;
    if (next === signature) return;
    signature = next;

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const n of [...frame.nodes, ...frame.enclosures]) {
      minX = Math.min(minX, n.center[0] - n.size[0] / 2);
      maxX = Math.max(maxX, n.center[0] + n.size[0] / 2);
      minZ = Math.min(minZ, n.center[2] - n.size[2] / 2);
      maxZ = Math.max(maxZ, n.center[2] + n.size[2] / 2);
    }
    const k = (SIZE - PAD * 2) / Math.max(maxX - minX, maxZ - minZ, 1);
    fit = { minX, minZ, k, offX: (SIZE - (maxX - minX) * k) / 2, offZ: (SIZE - (maxZ - minZ) * k) / 2 };
    const x = (v: number) => (v - minX) * k + fit.offX;
    const z = (v: number) => (v - minZ) * k + fit.offZ;
    const color = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.lineWidth = 1;
    ctx.strokeStyle = color("--panel-border", "#567");
    for (const e of frame.enclosures) ctx.strokeRect(x(e.center[0] - e.size[0] / 2), z(e.center[2] - e.size[2] / 2), e.size[0] * k, e.size[2] * k);
    for (const n of frame.nodes) {
      ctx.globalAlpha = n.glass ? 0.25 : 0.9;
      ctx.fillStyle = n.lit ? color("--warn", "#fb3") : n.selected ? color("--accent-1", "#6cf") : color("--ink", "#dde");
      ctx.fillRect(x(n.center[0] - n.size[0] / 2), z(n.center[2] - n.size[2] / 2), Math.max(2, n.size[0] * k), Math.max(2, n.size[2] * k));
    }
    ctx.globalAlpha = 1;
    if (camera) {
      // Where the camera looks (ring) and where it stands (line back toward it).
      const tx = x(camera.target[0]);
      const tz = z(camera.target[2]);
      const dx = camera.position[0] - camera.target[0];
      const dz = camera.position[2] - camera.target[2];
      const reach = Math.hypot(dx, dz) || 1;
      const height = Math.hypot(reach, camera.position[1] - camera.target[1]);
      ctx.strokeStyle = color("--accent-1", "#6cf");
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(tx, tz, Math.max(4, Math.min(SIZE / 3, height * k * 0.18)), 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(tx, tz);
      ctx.lineTo(tx + (dx / reach) * 12, tz + (dz / reach) * 12);
      ctx.stroke();
    }
  }
  raf = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(raf);
    el.remove();
  };
}
