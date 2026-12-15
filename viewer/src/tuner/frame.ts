// The map the tuner drives: the viewer's own index.html in an embedded frame, reached through
// `codeatlas.debug()` (app.ts). This file is the part of that API the page uses, typed loosely (the frame is
// another window, so its objects are not this page's classes), and the wait for the frame to open with the
// plain reasons it may not.
import type { SignatureParts } from "../view/signature";

export interface KnobObject {
  [field: string]: unknown;
}

export interface Pose {
  position: [number, number, number];
  target: [number, number, number];
}

export interface Matrix {
  elements: ArrayLike<number>;
}

export interface FrameCamera {
  fov: number;
  projectionMatrix: Matrix;
  matrixWorldInverse: Matrix;
  updateMatrixWorld(): void;
}

export interface FrameScene {
  camera: FrameCamera;
  renderer: { domElement: HTMLCanvasElement };
  pose(): Pose;
  setPose(pose: Pose): void;
  fit(animate?: boolean, onlyIfSpills?: boolean): void;
  restyle(): void;
  setMotion(on: boolean): void;
  snapshot(): string;
  graphics(): { software: boolean };
}

export interface FrameNodeLike {
  id: string;
  name: string;
  look: { shape: string; params: Record<string, unknown> };
  center: [number, number, number];
  size: [number, number, number];
  glass: boolean;
}

export interface FrameLike {
  nodes: FrameNodeLike[];
  enclosures: (FrameNodeLike & { key: string; type: string; depth?: number })[];
  edges: { key: string; a: string; b: string; path: [number, number, number][] | null }[];
  extras: { kind: string; key: string; [k: string]: unknown }[];
}

export interface WorldLike {
  entities: Map<string, { raw: { kind: string; name: string; tags?: string[]; origin?: string }; children: string[]; parent?: string | null }>;
  roots: string[];
}

export interface StateLike {
  strategy: string;
  theme: string;
  motion: boolean;
  role: string | null;
  open: Set<string>;
}

export interface FrameDebug {
  world: WorldLike | null;
  store: { state: StateLike; set(patch: Partial<StateLike> & Record<string, unknown>): void; flush(): void } | null;
  scene: FrameScene | null;
  frame(): FrameLike | null;
  api: { fit(): void } | null;
  layouts(): { name: string; label: string }[];
  knobs(name: string): KnobObject | undefined;
  retune(light?: boolean): void;
  restyle(): void;
  signature(): SignatureParts | null;
  probe(set: () => void, reset: () => void): SignatureParts | null;
  settled(): boolean;
  depth(): { levels: number; at: number; exact: boolean } | null;
  openTo(level: number): void;
  lenses(): { id: string; name: string }[];
  lens(id: string | null): void;
  holdSaves(): void;
}

interface FrameApp {
  debug(): FrameDebug;
}

export function appOf(frame: HTMLIFrameElement | null): FrameApp | null {
  try {
    return ((frame?.contentWindow as unknown as { codeatlas?: FrameApp } | null)?.codeatlas ?? null) as FrameApp | null;
  } catch {
    return null;
  }
}

/** Whether this browser can draw 3D at all. The frame's own canvas would fail the same way, so ask first. */
export function webglAvailable(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as WebGLRenderingContext | null;
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}

export type Opened = { ok: true; app: FrameApp } | { ok: false; reason: "webgl" | "no-atlas" | "failed" | "timeout"; detail: string };

/**
 * Wait for the frame's map. It is ready when the app has a world and a scene. The frame's welcome screen means
 * it has no atlas (or could not read it); its text is passed on so the page can say why.
 */
export async function whenOpen(frame: HTMLIFrameElement, seconds = 120): Promise<Opened> {
  const until = performance.now() + seconds * 1000;
  while (performance.now() < until) {
    const app = appOf(frame);
    try {
      const debug = app?.debug();
      if (app && debug?.world && debug.scene && debug.frame()) return { ok: true, app };
      const doc = frame.contentDocument;
      const welcome = doc?.querySelector<HTMLElement>(".welcome:not([hidden])");
      if (welcome && welcome.innerText.trim()) {
        const text = welcome.innerText.replace(/\s+/g, " ").trim();
        if (/webgl/i.test(text)) return { ok: false, reason: "webgl", detail: text };
        return { ok: false, reason: /could not be shown/i.test(text) ? "failed" : "no-atlas", detail: text };
      }
    } catch {
      // The frame is between pages; ask again.
    }
    await new Promise((done) => window.setTimeout(done, 150));
  }
  return { ok: false, reason: "timeout", detail: "The map did not open within two minutes." };
}

/** Wait until the frame has drawn what it was last given, or a few seconds have gone by. */
export async function settle(debug: FrameDebug, most = 8000): Promise<boolean> {
  const start = performance.now();
  // Two frames first: a change made just now has not reached the scene's queue yet.
  await frames(2);
  while (performance.now() - start < most) {
    if (debug.settled()) {
      await frames(1);
      return true;
    }
    await frames(1);
  }
  return false;
}

export function frames(n: number): Promise<void> {
  return new Promise((done) => {
    let left = n;
    const step = () => (--left <= 0 ? done() : window.requestAnimationFrame(step));
    window.requestAnimationFrame(step);
  });
}
