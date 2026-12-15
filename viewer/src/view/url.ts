// The address bar holds the view, so any view can be shared as a link.
import { DEFAULT_SHOW, type Selection, type ViewState } from "./state";

// Ids never contain commas, and URLSearchParams does the escaping.
const list = (set: ReadonlySet<string>) => [...set].join(",");
const unlist = (text: string | null) => (text ? text.split(",") : []);

export function encodeView(state: ViewState, defaults: { open: ReadonlySet<string> }): string {
  const params = new URLSearchParams();
  const sameOpen = state.open.size === defaults.open.size && [...state.open].every((id) => defaults.open.has(id));
  if (!sameOpen) params.set("open", list(state.open));
  if (state.selection) {
    const s = state.selection;
    params.set("sel", `${s.type}:${s.type === "edge" ? s.key : s.id}`);
  }
  if (state.lenses.size) params.set("lens", list(state.lenses));
  if (state.flow) params.set("flow", `${state.flow.id}@${state.flow.step}`);
  if (state.tierCap != null) params.set("tier", String(state.tierCap));
  if (state.colorBy !== "atlas") params.set("color", state.colorBy);
  if (state.sizeBy !== "atlas") params.set("size", state.sizeBy);
  if (state.baseBy !== "atlas") params.set("base", state.baseBy);
  if (state.filter) params.set("q", state.filter);
  const show = [...state.show].sort().join(",");
  if (show !== [...DEFAULT_SHOW].sort().join(",")) params.set("show", show || "none");
  if (state.trace) params.set("trace", `${state.trace.dir}:${state.trace.hops}:${state.trace.id}`);
  if (state.xray) params.set("xray", state.xray);
  if (state.time != null) params.set("at", new Date(state.time * 1000).toISOString().slice(0, 10));
  if (state.role) params.set("role", state.role);
  if (state.hide.size) params.set("hide", list(state.hide));
  if (state.isolate) params.set("iso", state.isolate);
  return params.toString();
}

export function decodeView(hash: string): Partial<ViewState> {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const out: Partial<ViewState> = {};
  if (params.has("open")) out.open = new Set(unlist(params.get("open")));
  const sel = params.get("sel");
  if (sel) {
    const at = sel.indexOf(":");
    const [type, id] = [sel.slice(0, at), sel.slice(at + 1)];
    const selection: Selection =
      type === "entity" ? { type, id } : type === "group" ? { type, id } : type === "edge" ? { type, key: id } : null;
    if (selection) out.selection = selection;
  }
  if (params.has("bounds") || params.has("lens")) out.lenses = new Set(unlist(params.get("bounds") ?? params.get("lens")));
  const flow = params.get("flow");
  if (flow) {
    const at = flow.lastIndexOf("@");
    out.flow = { id: flow.slice(0, at), step: Math.max(0, Number(flow.slice(at + 1)) || 0) };
  }
  const tier = Number(params.get("tier"));
  if (params.has("tier") && Number.isFinite(tier)) out.tierCap = tier;
  if (params.get("color")) out.colorBy = params.get("color")!;
  if (params.get("size")) out.sizeBy = params.get("size")!;
  if (params.get("base")) out.baseBy = params.get("base")!;
  if (params.get("q")) out.filter = params.get("q")!;
  if (params.has("show")) out.show = new Set(unlist(params.get("show")).filter((s) => s !== "none"));
  const trace = /^(up|down):(\d+):(.+)$/.exec(params.get("trace") ?? "");
  if (trace) out.trace = { dir: trace[1] as "up" | "down", hops: Number(trace[2]), id: trace[3]! };
  if (params.get("xray")) out.xray = params.get("xray")!;
  const at = Date.parse(params.get("at") ?? "");
  // A date picks the last step of the timeline at or before it, so the end of that day counts.
  if (Number.isFinite(at)) out.time = at / 1000 + 86399;
  const role = params.get("viewpoint") ?? params.get("role");
  if (role) out.role = role;
  if (params.has("hide")) out.hide = new Set(unlist(params.get("hide")));
  if (params.get("iso")) out.isolate = params.get("iso")!;
  // `play=1` starts the named flow playing. Only links write it; the app never does.
  if (out.flow && params.get("play") === "1") out.playing = true;
  return out;
}
