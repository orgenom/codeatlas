// Short text printed flat on a part (a version, a date code): a canvas texture on a thin plane,
// one texture per distinct text. Names are printed by circuit/marking.ts, not here. With no
// document (tests in node) it prints nothing.
import * as THREE from "three";

const cache = new Map<string, THREE.Texture>();

export function printed(text: string, w: number, d: number, color = "#d9dee8", opts: { bold?: boolean; align?: "left" | "center"; mono?: boolean } = {}): THREE.Mesh {
  if (typeof document === "undefined") return new THREE.Mesh();
  const key = `${text}|${w.toFixed(2)}|${d.toFixed(2)}|${color}|${opts.bold}|${opts.align}|${opts.mono}`;
  let tex = cache.get(key);
  if (!tex) {
    const px = 256;
    const cw = Math.max(16, Math.round(px * (w / Math.max(w, d))));
    const ch = Math.max(16, Math.round(px * (d / Math.max(w, d))));
    const canvas = document.createElement("canvas");
    canvas.width = cw * 2;
    canvas.height = ch * 2;
    const g = canvas.getContext("2d")!;
    const lines = text.split("\n");
    let size = (canvas.height / lines.length) * 0.72;
    const family = opts.mono ? "IBM Plex Mono, ui-monospace, monospace" : "IBM Plex Sans, system-ui, sans-serif";
    g.font = `${opts.bold ? 600 : 500} ${size}px ${family}`;
    const widest = Math.max(...lines.map((l) => g.measureText(l).width));
    if (widest > canvas.width * 0.94) size *= (canvas.width * 0.94) / widest;
    g.font = `${opts.bold ? 600 : 500} ${size}px ${family}`;
    g.fillStyle = color;
    g.textBaseline = "middle";
    g.textAlign = opts.align === "left" ? "left" : "center";
    const x = opts.align === "left" ? canvas.width * 0.03 : canvas.width / 2;
    lines.forEach((l, i) => g.fillText(l, x, (canvas.height / lines.length) * (i + 0.5)));
    tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    cache.set(key, tex);
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  m.userData.decoration = true;
  m.renderOrder = 2;
  return m;
}
