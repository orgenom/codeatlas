// Hands routing to a worker (layout/routeWorker.ts) and gives back a promise.
// Falls back to "cannot" whenever a worker is not available, for example under
// test or when the page is opened in a way that does not allow workers; the
// caller then routes on the page as before.
import { builtinRouters, routers, type RouteRequest, type RouteScene } from "./routing";
import type { FrameTrunk } from "../view/trunks";
import type { Vec3 } from "./types";

/** The routes, and with them the shared stretches when the worker found those too. */
export type Routes = (Map<string, Vec3[]> & { trunks?: FrameTrunk[] }) | null;

export class RouteService {
  private worker: Worker | null = null;
  private next = 1;
  private readonly waiting = new Map<number, { done: (routes: Routes) => void; job: [string, RouteRequest[], RouteScene] }>();

  constructor() {
    if (typeof Worker === "undefined") return;
    try {
      this.worker = new Worker(new URL("./routeWorker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (event: MessageEvent<{ id: number; routes: [string, Vec3[]][] | null; trunks?: FrameTrunk[] | null }>) => {
        const waiting = this.waiting.get(event.data.id);
        this.waiting.delete(event.data.id);
        const routes: Routes = event.data.routes ? new Map(event.data.routes) : null;
        if (routes && event.data.trunks) routes.trunks = event.data.trunks;
        waiting?.done(routes);
      };
      this.worker.onerror = () => this.fail();
    } catch {
      this.worker = null;
    }
  }

  /** Whether this router can run in the worker: a built-in one that no plugin has replaced. */
  can(routing: string): boolean {
    return this.worker !== null && builtinRouters.has(routing) && routers.get(routing) === builtinRouters.get(routing);
  }

  route(routing: string, requests: RouteRequest[], scene: RouteScene): Promise<Routes> {
    const worker = this.worker;
    if (!worker) return Promise.resolve(routers.getOr(routing, "direct")(requests, scene));
    const id = this.next++;
    return new Promise((resolve) => {
      this.waiting.set(id, { done: resolve, job: [routing, requests, scene] });
      worker.postMessage({ id, routing, requests, scene });
    });
  }

  /** The worker broke: route on the page from now on, and answer what was waiting the same way. */
  private fail(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const { done, job } of this.waiting.values()) done(routers.getOr(job[0], "direct")(job[1], job[2]));
    this.waiting.clear();
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.waiting.clear();
  }
}
