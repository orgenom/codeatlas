// Live data on the map. See docs/live.md for the whole picture.
//
// The server (`codeatlas view --live`) places traces, logs, errors and metrics
// on atlas entities and streams rolling sums to the page. This module turns
// them into a layer (layer.ts), moving beads and sparks (beads.ts), a panel
// section and hover cards (describe.ts), and the Live bar (control.ts). With no
// server, a `<name>.runtime.json` snapshot beside the atlas is drawn instead.
//
// The core knows one thing about it: app.ts calls `mountLive` once the scene
// is up. Everything else goes through the registries.
import { showByDefault } from "../view/state";
import { loadOverlay } from "../atlas/overlay";
import { siblingName, type AtlasFile } from "../host";
import type { SceneOverlay } from "../scene/SceneView";
import { mixHex } from "../style/themes";
import type { Api } from "../ui/api";
import { Beads, type BeadColors } from "./beads";
import { mountControl } from "./control";
import { setReplay } from "./describe";
import { installRealtime } from "./layer";
import type { FlowTrace } from "./model";
import { live } from "./store";
import "./live.css";

export interface Stage {
  addOverlay(overlay: SceneOverlay): () => void;
  invalidate(): void;
  /** The flow step being shown and how far its marker has come, or null when no flow is read. */
  stepTravel?(): { edge: string | null; reversed: boolean; at: string; u: number } | null;
}

/** Recompose at most this often for live numbers, however fast they arrive. */
const REDRAW_MS = 1800;

let unmount: (() => void) | null = null;
let dropStory: (() => void) | null = null;

export async function mountLive(root: HTMLElement, api: Api, stage: Stage, file: AtlasFile, redraw: () => void): Promise<void> {
  unmount?.();
  unmount = null;
  live.close();
  const colors = (): BeadColors => {
    const t = api.world.theme.tokens;
    return {
      bead: t["accent-1"] ?? "#6ea8fe",
      failed: t.bad ?? "#ff5c5c",
      info: t.muted ?? "#9aa4b2",
      warn: t.warn ?? "#ffc857",
      error: t.bad ?? "#ff5c5c",
      work: mixHex(t.warn ?? "#ffc857", "#ffffff", 0.6),
    };
  };
  // A story's step is drawn the way a live call is, whether or not anything live is connected.
  dropStory?.();
  const story = new Beads(colors());
  story.setStory(() => {
    if (!api.store.state.motion) return null;
    story.setFrame(api.frame());
    return stage.stepTravel?.() ?? null;
  });
  const removeStory = stage.addOverlay(story);
  const stopTheme = api.store.subscribe((_, changed) => {
    if (changed.has("theme")) story.setColors(colors());
  });
  dropStory = () => {
    stopTheme();
    removeStory();
  };
  const endpoints = api.host.live ?? null;
  if (endpoints) {
    live.connect(endpoints);
  } else {
    const snapshot = await api.host.runtime?.(file).catch(() => null);
    if (snapshot == null) return;
    // A snapshot is an overlay of kind "runtime": checked against the overlay schema, its ids against the atlas.
    const checked = loadOverlay(snapshot, siblingName(file.name, "runtime"), (id) => api.world.entities.has(id));
    api.problems.push(...checked.problems);
    if (!checked.overlay || !live.loadSnapshot(checked.overlay as Parameters<typeof live.loadSnapshot>[0])) return;
  }

  const beads = new Beads(colors());
  const removeBeads = stage.addOverlay(beads);
  installRealtime(() => api.store.state.show);

  // A connected source, or the simulator, switches Live on by itself: it joins what a fresh view shows, so a
  // role pick or a reset keeps it, and it is switched on once when the stream opens. After that it is the
  // reader's switch: off in the Show tray stays off, and a link that names its layers is left as it is.
  // A snapshot file stays off until asked for.
  let opened = false;
  const open = () => {
    if (opened) return;
    opened = true;
    showByDefault("live", true);
    if (new URLSearchParams(location.hash.replace(/^#/, "")).has("show")) return;
    const show = withLive(api.store.state.show, live.status);
    if (show) api.store.set({ show });
  };

  let last = 0;
  let pending = 0;
  const schedule = () => {
    if (pending) return;
    const wait = Math.max(0, REDRAW_MS - (performance.now() - last));
    pending = window.setTimeout(() => {
      pending = 0;
      last = performance.now();
      if (api.store.state.show.has("live") || api.store.state.show.has("realtime")) redraw();
    }, wait);
  };

  let following: string | null = null;
  const followFlow = () => {
    const id = api.store.state.flow?.id ?? null;
    if (id === following) return;
    following = id;
    void live.followFlow(live.status === "snapshot" ? null : id);
  };

  const stopLive = live.subscribe((event, delta) => {
    if (event === "state" || event === "flow") schedule();
    if (event === "status" && live.status === "live") {
      open();
      schedule();
    }
    if (event === "tick" && delta && api.store.state.show.has("live") && api.store.state.motion && !api.store.state.flow) {
      beads.setFrame(api.frame());
      beads.add(api.world, delta);
      live.setPerDot(beads.perDot);
      if (beads.active) stage.invalidate();
    }
  });
  if (live.status === "live") open();
  const stopStore = api.store.subscribe((_, changed) => {
    if (changed.has("flow")) {
      followFlow();
      beads.setFrame(api.frame());
      if (api.store.state.flow) beads.clear();
    }
    if (changed.has("theme")) beads.setColors(colors());
    if (changed.has("show") && !api.store.state.show.has("live")) beads.clear();
  });
  followFlow();

  setReplay((trace: FlowTrace, flow: string) => replay(api, beads, stage, trace, flow));
  const stopControl = mountControl(root, api);

  unmount = () => {
    stopLive();
    showByDefault("live", false);
    stopStore();
    stopControl();
    removeBeads();
    setReplay(null);
    window.clearTimeout(pending);
    live.close();
  };
}

/** The layers with Live added, when a stream is open and it is not on yet; null when there is nothing to change. */
export function withLive(show: ReadonlySet<string>, status: string): Set<string> | null {
  return status === "live" && !show.has("live") ? new Set([...show, "live"]) : null;
}

/**
 * Play one real request along the map with its own timing, slowed so the
 * eye can follow: the whole trace takes at least four seconds.
 */
function replay(api: Api, beads: Beads, stage: Stage, trace: FlowTrace, flowId: string): void {
  const steps = trace.steps.map((s, i) => (s ? { ...s, index: i } : null)).filter((s): s is NonNullable<typeof s> => s != null);
  if (steps.length < 2) {
    api.notify("This trace touched too few of the flow's steps to replay.");
    return;
  }
  const scale = Math.max(1, 4000 / Math.max(1, trace.duration_ms));
  beads.setFrame(api.frame());
  for (let i = 1; i < steps.length; i++) {
    const [from, to] = [steps[i - 1]!, steps[i]!];
    const delay = (from.offset_ms * scale) / 1000;
    window.setTimeout(() => {
      beads.add(api.world, { edges: [[from.entity, to.entity, 1, to.error ? 1 : 0]], entities: {}, logs: [] });
      stage.invalidate();
    }, delay * 1000);
  }
  const speed = scale > 1.5 ? `, slowed ${Math.round(scale)} times` : "";
  api.notify(`Replaying a ${Math.round(trace.duration_ms)} ms request through ${api.world.flows.find((f) => f.id === flowId)?.raw.name ?? flowId}${speed}.`);
}
