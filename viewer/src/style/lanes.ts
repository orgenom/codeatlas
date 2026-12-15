// Lanes: the groups of routes a way in serves, one wire on a header (one arch
// on a gate) each. Worked out from the routes the atlas lists for the thing
// (`runtime.routes`), so the atlas needs no names for them:
//
//   GET /api/cart, POST /api/cart/items, GET /api/products/{id}
//     -> two lanes, "cart" and "products"
//
// The part all routes share ("/api") is left out; the next step of the path
// names the lane. A live call is put in its lane by its route the same way.

/** The steps of a route's path, without its method: "GET /api/cart/{id}" gives ["api", "cart", "{id}"]. */
export function routeSteps(route: string): string[] {
  const path = route.trim().split(/\s+/).pop() ?? "";
  return path.split("?")[0]!.split("/").filter(Boolean);
}

/** How many leading steps every route shares. */
function shared(routes: string[][]): number {
  if (!routes.length) return 0;
  let n = 0;
  for (;;) {
    const step = routes[0]![n];
    // A route that ends here keeps its last step as its lane.
    if (step == null || routes.some((r) => r[n] !== step || r.length <= n + 1)) return n;
    n++;
  }
}

/** The lane names of a list of routes, in the order they first appear. */
export function lanesOf(routes: readonly string[]): string[] {
  const steps = routes.map(routeSteps);
  const skip = shared(steps);
  const out: string[] = [];
  for (const s of steps) {
    const lane = s[skip] ?? "/";
    if (!out.includes(lane)) out.push(lane);
  }
  return out;
}

/** Which lane a route falls in, among the lanes of `routes`; null when it is none of them. */
export function laneIndex(route: string, routes: readonly string[], lanes = lanesOf(routes)): number | null {
  const skip = shared(routes.map(routeSteps));
  const steps = routeSteps(route);
  const at = lanes.indexOf(steps[skip] ?? "/");
  return at < 0 ? null : at;
}
