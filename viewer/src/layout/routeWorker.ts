// Routing off the main thread. The built-in grid routers are pure functions of
// plain data, so a worker can run them while the page keeps drawing: an explode
// step shows its new layout at once and the belts arrive a moment later,
// instead of the whole page stopping until every belt is found.
//
// Only built-in routers run here. A plugin's router was registered on the page
// and cannot be sent to a worker, so it keeps running on the page.
import "../circuit/router";
import { findTrunks } from "../view/trunks";
import { builtinRouters, type RouteRequest, type RouteScene } from "./routing";

interface Job {
  id: number;
  routing: string;
  requests: RouteRequest[];
  scene: RouteScene;
}

self.onmessage = (event: MessageEvent<Job>) => {
  const { id, routing, requests, scene } = event.data;
  const router = builtinRouters.get(routing);
  const routes = router ? router(requests, scene) : null;
  // The stretches belts share are found here too: on a big map that takes a second, which the page would stand still for.
  const trunks = routes && requests.every((r) => typeof r.group === "string") ? findTrunks(requests.map((r) => ({ key: r.key, group: r.group!, path: routes.get(r.key) ?? null }))) : null;
  (self as unknown as Worker).postMessage({ id, routes: routes ? [...routes] : null, trunks });
};
