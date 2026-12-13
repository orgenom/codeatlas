// The live data the page holds, and where it comes from: the server's stream
// (`codeatlas view --live`) or a snapshot file beside the atlas
// (`codeatlas live snapshot`). One store per page. Everything that draws live
// data reads from here and subscribes to hear when it changes.
//
// Pausing keeps the map as it is while data keeps arriving underneath. Scrubbing
// shows an earlier state: the page keeps the last 15 minutes of full states
// itself, and asks the server for anything older (which reads the past again
// from sources that can, such as Tempo, Loki or Prometheus).
import type { LiveEndpoints } from "../host";
import type { Delta, FlowTraces, LiveState, LogLine, SimInfo, SourceStatus } from "./model";

export type LiveStatus = "off" | "connecting" | "live" | "lost" | "snapshot";
export type LiveEvent = "state" | "tick" | "status" | "flow" | "view";
type Listener = (event: LiveEvent, delta?: Delta) => void;

/** Full states kept for scrubbing back: one every 2 s for 15 minutes. */
const KEEP = 450;
/** Log lines kept for the panel. */
const LOGS = 600;

export interface TraceDetail {
  id: string;
  start: number;
  duration_ms: number;
  error: boolean;
  spans: { id: string; parent: string | null; entity: string | null; name: string; offset_ms: number; duration_ms: number; error: boolean; service: string | null }[];
}

export class LiveStore {
  status: LiveStatus = "off";
  /** The newest state received. */
  latest: LiveState | null = null;
  /** The state shown: the newest, or an older one while scrubbing. */
  shown: LiveState | null = null;
  /** Which window the numbers are over: an index into `windows` (1, 5 or 15 minutes). */
  window = 0;
  paused = false;
  /** The time being shown while scrubbing back, or null for now. */
  at: number | null = null;
  sources: SourceStatus[] = [];
  readonly kept: LiveState[] = [];
  readonly flows = new Map<string, FlowTraces>();
  /** The newest log lines, oldest first. */
  logs: LogLine[] = [];
  /** Snapshot files carry a window instead of a stream. */
  snapshotWindow: { start: number; end: number } | null = null;
  private endpoints: LiveEndpoints | null = null;
  private source: EventSource | null = null;
  private readonly listeners = new Set<Listener>();
  private flowTimer = 0;

  /** One request in this many is drawn as comets, when the source had to thin them. */
  perDot = 1;

  setPerDot(perDot: number): void {
    if (perDot === this.perDot) return;
    this.perDot = perDot;
    this.emit("view");
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: LiveEvent, delta?: Delta): void {
    for (const listener of [...this.listeners]) listener(event, delta);
  }

  get on(): boolean {
    return this.status !== "off";
  }

  // -- connecting ------------------------------------------------------------------------

  connect(endpoints: LiveEndpoints): void {
    this.close();
    this.endpoints = endpoints;
    this.status = "connecting";
    this.emit("status");
    const source = (this.source = new EventSource(endpoints.stream));
    source.addEventListener("state", (event) => this.receiveState(JSON.parse((event as MessageEvent).data) as LiveState));
    source.onmessage = (event) => {
      const message = JSON.parse(event.data as string) as { type: string; delta?: Delta; sources?: SourceStatus[]; state?: LiveState };
      if (message.type === "mode" && message.state) {
        // Real and simulated data never mix: what was kept from the other mode goes.
        this.kept.length = 0;
        this.logs = [];
        this.flows.clear();
        this.at = null;
        this.paused = false;
        this.receiveState(message.state);
        this.emit("status");
        return;
      }
      if (message.type !== "tick") return;
      if (message.sources) this.sources = message.sources;
      if (message.state) this.receiveState(message.state);
      if (message.delta?.logs.length) {
        this.logs.push(...message.delta.logs);
        if (this.logs.length > LOGS) this.logs.splice(0, this.logs.length - LOGS);
      }
      if (this.status !== "live") {
        this.status = "live";
        this.emit("status");
      }
      if (message.delta && !this.paused && this.at == null) this.emit("tick", message.delta);
    };
    source.onerror = () => {
      // EventSource reconnects by itself; say so until it does.
      if (this.status !== "lost") {
        this.status = "lost";
        this.emit("status");
      }
    };
  }

  /** Show a snapshot file: a frozen window, no server. */
  loadSnapshot(file: { live?: LiveState; window?: { start: number; end: number }; sources?: SourceStatus[] }): boolean {
    if (!file.live || typeof file.live !== "object" || !file.live.entities) return false;
    this.close();
    this.status = "snapshot";
    this.snapshotWindow = file.window ?? null;
    this.sources = file.sources ?? [];
    const span = file.window ? file.window.end - file.window.start : 60;
    this.window = span > 300 ? 2 : span > 60 ? 1 : 0;
    this.latest = this.shown = file.live;
    this.emit("status");
    this.emit("state");
    return true;
  }

  close(): void {
    this.source?.close();
    this.source = null;
    clearInterval(this.flowTimer);
    this.status = "off";
  }

  private receiveState(state: LiveState): void {
    if (state.sources) this.sources = state.sources;
    if (state.recent_logs) this.logs = state.recent_logs.slice(-LOGS);
    this.latest = state;
    this.kept.push(state);
    if (this.kept.length > KEEP) this.kept.shift();
    if (this.paused || this.at != null) {
      this.emit("view"); // The scrub bar grows; the map stays.
      return;
    }
    this.shown = state;
    this.emit("state");
  }

  // -- what the reader controls -----------------------------------------------------------

  setWindow(window: number): void {
    this.window = window;
    this.emit("state");
  }

  pause(on: boolean): void {
    this.paused = on;
    if (!on) {
      this.at = null;
      this.shown = this.latest;
      this.emit("state");
    }
    this.emit("view");
  }

  /** Show the map as it was at `t` (unix seconds). Null returns to now. */
  async scrub(t: number | null): Promise<void> {
    if (t == null) {
      this.pause(false);
      return;
    }
    this.paused = true;
    this.at = t;
    const near = this.kept.reduce<LiveState | null>((best, s) => (!best || Math.abs(s.t - t) < Math.abs(best.t - t) ? s : best), null);
    if (near && Math.abs(near.t - t) <= 3) {
      this.shown = near;
    } else if (this.endpoints) {
      const past = await this.get<LiveState & { error?: string }>(this.endpoints.past, { at: String(t), window: String([60, 300, 900][this.window]) });
      if (past && !past.error) this.shown = past;
      else this.shown = near;
    }
    this.emit("state");
    this.emit("view");
  }

  // -- simulated traffic ------------------------------------------------------------------

  /** Whether the map shows simulated traffic. */
  get simulated(): boolean {
    return this.latest?.mode === "sim";
  }

  get sim(): SimInfo | null {
    return this.latest?.sim ?? null;
  }

  /** Switch between real and simulated data. The server starts the map afresh. */
  setMode(mode: "live" | "sim"): Promise<boolean> {
    return this.post(this.endpoints?.mode, { mode }).then((answer) => answer != null);
  }

  /** Change the simulation while it runs: load, errors, latency, spikes, flow shares. */
  async tune(changes: Record<string, unknown>): Promise<SimInfo | null> {
    const answer = await this.post<SimInfo>(this.endpoints?.tune, changes);
    if (answer && this.latest) {
      this.latest = { ...this.latest, sim: answer };
      this.emit("view");
    }
    return answer;
  }

  /** Keep the tuning in `<name>.sim.json`, so the next run starts from it. */
  saveSim(): Promise<{ saved: string } | null> {
    return this.post(this.endpoints?.save, {});
  }

  private async post<T>(url: string | undefined, body: unknown): Promise<T | null> {
    if (!url || !this.endpoints) return null;
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-CodeAtlas-Token": this.endpoints.token }, body: JSON.stringify(body) });
      return response.ok ? ((await response.json()) as T) : null;
    } catch {
      return null;
    }
  }

  // -- asking the server ------------------------------------------------------------------

  private async get<T>(url: string, params: Record<string, string> = {}): Promise<T | null> {
    if (!this.endpoints) return null;
    const query = new URLSearchParams({ ...params, token: this.endpoints.token });
    try {
      const response = await fetch(`${url}?${query}`);
      return response.ok ? ((await response.json()) as T) : null;
    } catch {
      return null;
    }
  }

  /** Recent traces that walk a flow, and how many keep to it. Kept fresh while the flow is open. */
  async followFlow(id: string | null): Promise<void> {
    clearInterval(this.flowTimer);
    if (!id || !this.endpoints) return;
    const fetchIt = async () => {
      const data = await this.get<FlowTraces & { error?: string }>(this.endpoints!.flow, { id });
      if (data && !data.error) {
        this.flows.set(id, data);
        this.emit("flow");
      }
    };
    await fetchIt();
    this.flowTimer = window.setInterval(() => void fetchIt(), 5000);
  }

  trace(id: string): Promise<TraceDetail | null> {
    return this.endpoints ? this.get<TraceDetail>(this.endpoints.trace, { id }) : Promise.resolve(null);
  }

  unplaced(): Promise<{ unplaced: { kind: string; name: string; count: number }[]; placed: Record<string, number> } | null> {
    return this.endpoints ? this.get(this.endpoints.unplaced) : Promise.resolve(null);
  }
}

export const live = new LiveStore();
