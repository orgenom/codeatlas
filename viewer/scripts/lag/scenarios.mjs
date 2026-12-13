// Every surface of the viewer, as something a person does to it. Each scenario takes the
// context from ../lag.mjs and calls ctx.measure(surface, action, kind, fn) once per thing done:
//   kind "move"   goes on while the hand moves (a drag, a held key, a playing story)
//   kind "press"  one press, and whatever it sets off, until the page is calm again
// A scenario starts from the same view each time (ctx.reset runs before it). `when` leaves a
// scenario out on a map that has no such surface. `first` runs before the role card is put away.
//
// To cover a new surface, add an entry: { id, run(ctx) }. For a surface that is a box of
// controls, `ctx.sweep(surface, selector, open)` presses every control in it, one at a time.

const HOLD = 1400;

/** A point of the map clear of every bar and panel: where a person would start a drag. */
const free = async (ctx) => {
  const spots = await ctx.spots();
  const all = Object.values(spots).flat();
  if (!all.length) return { x: ctx.size.width * 0.45, y: ctx.size.height * 0.45 };
  const cx = ctx.size.width * 0.45;
  const cy = ctx.size.height * 0.45;
  return all.reduce((best, p) => (Math.hypot(p.x - cx, p.y - cy) < Math.hypot(best.x - cx, best.y - cy) ? p : best));
};

const drag = async (ctx, button, from, to, ms = HOLD, keys = []) => {
  const { page } = ctx;
  for (const k of keys) await page.keyboard.down(k);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button });
  // Out and back, so the view ends near where it began.
  await ctx.glide((k) => (k < 0.5 ? ctx.line(from, to)(k * 2) : ctx.line(to, from)((k - 0.5) * 2)), ms);
  await page.mouse.up({ button });
  for (const k of keys) await page.keyboard.up(k);
};

const holdKey = async (ctx, key, ms = 900) => {
  await ctx.page.keyboard.down(key);
  await ctx.wait(ms);
  await ctx.page.keyboard.up(key);
  await ctx.wait(350); // The glide after letting go is part of the move.
};

const wheel = async (ctx, at, dy, notches = 10, gap = 70) => {
  await ctx.page.mouse.move(at.x, at.y);
  for (let i = 0; i < notches; i++) {
    await ctx.page.mouse.wheel(0, dy);
    await ctx.wait(gap);
  }
  await ctx.wait(300);
};

const barButton = (ctx, text) => ctx.page.locator(".bar button", { hasText: text }).first();
const pressBar = async (ctx, text) => {
  const b = barButton(ctx, text);
  if (!(await b.count())) return false;
  const box = await b.boundingBox();
  if (!box) return false;
  await ctx.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  return true;
};
const openTray = (ctx, kind) => async () => {
  if (await ctx.page.locator(`.tray:not([hidden])[data-kind="${kind}"]`).count()) return;
  const b = ctx.page.locator(`.bar [data-tray="${kind}"]`).first();
  if (!(await b.count())) return;
  await b.click();
  await ctx.wait(120);
};
const hasBar = (text) => async (ctx) => (await barButton(ctx, text).count()) > 0;
const hasTray = (kind) => async (ctx) => (await ctx.page.locator(`.bar [data-tray="${kind}"]`).count()) > 0;
const levelsOf = (ctx) =>
  ctx.d((d) => {
    let depth = 0;
    for (const node of d.world.entities.values()) if (node.children.length) depth = Math.max(depth, d.world.ancestors(node.id).length + 1);
    return depth;
  });
const select = (ctx, id) => ctx.d((d, id) => (d.api.select({ type: "entity", id }), d.store.flush()), id);
/** A drawn part to act on: the one nearest the middle, and one with the most links. */
const parts = async (ctx) => {
  const spots = await ctx.spots();
  const busy = await ctx.d((d) => {
    const n = new Map();
    for (const e of d.frame().edges) for (const id of [e.from, e.to]) n.set(id, (n.get(id) ?? 0) + (e.count ?? 1));
    return [...n].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([id]) => id);
  });
  const drawn = spots.entity ?? [];
  return { spots, near: drawn[0] ?? null, busy: drawn.find((p) => busy.includes(p.id)) ?? drawn[0] ?? null };
};

/** Moving the map and pointing at it: what the hand does most. Run again at other depths and with panels open. */
async function moving(ctx, surface = "Map") {
  const { page } = ctx;
  const mid = await free(ctx);
  const w = ctx.size.width;
  const hgt = ctx.size.height;
  await ctx.measure(surface, "nothing touched, 3 s", "move", () => ctx.wait(3000));
  await ctx.measure(surface, "pointer sweeps over the map", "move", () =>
    ctx.glide((k) => ({ x: w * (0.15 + 0.6 * (k * 3 - Math.floor(k * 3))), y: hgt * (0.25 + 0.45 * k) }), 2400),
  );
  await ctx.measure(surface, "drag the board (left button)", "move", () => drag(ctx, "left", mid, { x: mid.x + 260, y: mid.y + 120 }));
  await ctx.measure(surface, "turn (right button)", "move", () => drag(ctx, "right", mid, { x: mid.x + 320, y: mid.y + 40 }));
  await ctx.measure(surface, "tilt (right button, up and down)", "move", () => drag(ctx, "right", mid, { x: mid.x + 10, y: mid.y - 160 }));
  await ctx.measure(surface, "wheel in", "move", () => wheel(ctx, mid, -100));
  await ctx.measure(surface, "pointer sweeps while zoomed in", "move", () => ctx.glide((k) => ({ x: w * (0.2 + 0.5 * k), y: hgt * (0.3 + 0.3 * Math.abs(Math.sin(k * 9))) }), 1800));
  await ctx.measure(surface, "drag the board while zoomed in", "move", () => drag(ctx, "left", mid, { x: mid.x - 300, y: mid.y - 90 }));
  await ctx.measure(surface, "turn while zoomed in", "move", () => drag(ctx, "right", mid, { x: mid.x - 300, y: mid.y + 30 }));
  await ctx.measure(surface, "wheel out", "move", () => wheel(ctx, mid, 100, 14));
  await ctx.measure(surface, "wheel far out", "move", () => wheel(ctx, mid, 100, 14));
  await ctx.reset();
  for (const key of ["w", "a", "s", "d", "q", "e"]) await ctx.measure(surface, `hold ${key.toUpperCase()}`, "move", () => holdKey(ctx, key));
  await ctx.measure(surface, "slide with Space held and the wheel", "move", async () => {
    await page.keyboard.down("Space");
    await wheel(ctx, mid, 100, 8);
    await page.keyboard.up("Space");
  });
  await ctx.reset();
}

/** One press on each kind of thing drawn, with each button. */
async function pressing(ctx, surface = "Map") {
  const { page } = ctx;
  const spots = await ctx.spots();
  for (const [type, list] of Object.entries(spots)) {
    const p = list[0];
    const what = type === "empty" ? "empty floor" : `on a ${type.replace("entity:", "part's ").replace("entity", "part").replace("edge", "link")}`;
    await ctx.measure(surface, `click ${what}`, "press", () => page.mouse.click(p.x, p.y));
    await ctx.measure(surface, `Esc after clicking ${what}`, "press", () => page.keyboard.press("Escape"));
    await ctx.reset();
    await ctx.measure(surface, `right click ${what}`, "press", () => page.mouse.click(p.x, p.y, { button: "right" }));
    await ctx.reset();
    if (type !== "empty") {
      await ctx.measure(surface, `double click ${what}`, "press", () => page.mouse.dblclick(p.x, p.y), { settle: 500 });
      await ctx.reset();
    }
  }
}

export const scenarios = [
  {
    id: "welcome",
    first: true,
    async run(ctx) {
      if (!(await ctx.page.locator(".tray .role-short").count())) return;
      ctx.base = await ctx.page.evaluate(() => window.__lag.calibrate());
      await ctx.measure("Role card", "map behind the card, 2 s", "move", () => ctx.wait(2000));
      await ctx.measure("Role card", 'press "Just show me the map"', "press", () => ctx.page.getByText("Just show me the map").click({ timeout: 1500 }));
    },
  },
  { id: "map-move", run: (ctx) => moving(ctx) },
  { id: "map-press", run: (ctx) => pressing(ctx) },
  {
    id: "map-shift-drag",
    async run(ctx) {
      const { near } = await parts(ctx);
      if (!near) return;
      await ctx.measure("Map", "Shift-drag a part to move it", "move", () => drag(ctx, "left", near, { x: near.x + 140, y: near.y + 60 }, 1200, ["Shift"]));
    },
  },
  {
    id: "map-keys",
    async run(ctx) {
      const { page } = ctx;
      const { near } = await parts(ctx);
      await ctx.measure("Keys", "F (fit)", "press", () => page.keyboard.press("f"), { settle: 500 });
      const mid = await free(ctx);
      await drag(ctx, "right", mid, { x: mid.x + 200, y: mid.y }, 300);
      await ctx.measure("Keys", "Home (straight on)", "press", () => page.keyboard.press("Home"), { settle: 500 });
      await ctx.measure("Keys", "hold I (every name and value)", "move", () => holdKey(ctx, "i", 1200));
      await ctx.measure("Keys", "? (controls)", "press", () => page.keyboard.press("?"));
      await ctx.reset();
      for (const key of ["o", "m", "n"]) {
        await ctx.measure("Keys", `${key.toUpperCase()} on`, "press", () => page.keyboard.press(key));
        await ctx.measure("Keys", `${key.toUpperCase()} off`, "press", () => page.keyboard.press(key));
      }
      if (near) {
        await page.mouse.click(near.x, near.y);
        await ctx.calm();
        await ctx.measure("Keys", "D (details shut)", "press", () => page.keyboard.press("d"));
        await ctx.measure("Keys", "D (details open)", "press", () => page.keyboard.press("d"));
        await ctx.measure("Keys", "X (x-ray the pick)", "press", () => page.keyboard.press("x"), { settle: 500 });
        await ctx.measure("Keys", "X (put it back)", "press", () => page.keyboard.press("x"), { settle: 500 });
        for (let i = 0; i < 3; i++) await ctx.measure("Keys", `Esc #${i + 1}`, "press", () => page.keyboard.press("Escape"));
      }
      await ctx.measure("Keys", "Alt+Left (back)", "press", () => page.keyboard.press("Alt+ArrowLeft"), { settle: 500 });
      await ctx.measure("Keys", "Alt+Right (forward)", "press", () => page.keyboard.press("Alt+ArrowRight"), { settle: 500 });
    },
  },
  {
    id: "depth",
    async run(ctx) {
      const { page } = ctx;
      const depth = await levelsOf(ctx);
      const start = await ctx.d((d) => d.store.state.open.size);
      await ctx.d((d) => (d.api.explodeTo(0), d.store.flush()));
      await ctx.calm(400, 60000);
      for (let level = 1; level <= depth; level++) await ctx.measure("Depth", `] to level ${level}, first visit`, "press", () => page.keyboard.press("]"), { settle: 500, cap: 120000 });
      for (let level = depth - 1; level >= 0; level--) await ctx.measure("Depth", `[ back to level ${level}`, "press", () => page.keyboard.press("["), { settle: 500, cap: 60000 });
      for (let level = 1; level <= depth; level++) await ctx.measure("Depth", `] to level ${level}, seen before`, "press", () => page.keyboard.press("]"), { settle: 500, cap: 60000 });
      // The bar's own depth control, pressed with the pointer.
      await ctx.reset();
      await ctx.sweep("Depth control in the bar", ".bar .depth, .bar .stepper", async () => {});
      void start;
    },
  },
  {
    id: "open-part",
    async run(ctx) {
      const { page } = ctx;
      const { near, spots } = await parts(ctx);
      if (!near) return;
      await page.mouse.dblclick(near.x, near.y);
      await ctx.calm(500);
      await ctx.wait(1200);
      // Inside an opened part every pad, plate and note answers: point at each kind and press it.
      const inside = await ctx.spots();
      await ctx.measure("Opened part", "pointer sweeps over it", "move", () => ctx.glide(ctx.line({ x: ctx.size.width * 0.25, y: ctx.size.height * 0.3 }, { x: ctx.size.width * 0.65, y: ctx.size.height * 0.65 }), 1800));
      for (const [type, list] of Object.entries(inside)) {
        if (type === "empty" || (spots[type] && !type.startsWith("entity:"))) continue;
        await ctx.measure("Opened part", `click a ${type}`, "press", () => page.mouse.click(list[0].x, list[0].y));
      }
      const mid = await free(ctx);
      await ctx.measure("Opened part", "turn with it open", "move", () => drag(ctx, "right", mid, { x: mid.x + 300, y: mid.y + 30 }));
      await ctx.measure("Opened part", "wheel in and out with it open", "move", async () => {
        await wheel(ctx, mid, -100, 6);
        await wheel(ctx, mid, 100, 6);
      });
      await ctx.measure("Opened part", "Esc (close it)", "press", () => page.keyboard.press("Escape"));
    },
  },
  {
    id: "xray",
    async run(ctx) {
      const { page } = ctx;
      const id = await ctx.d((d) => d.frame().nodes.find((n) => !d.world.entities.get(n.id)?.children.length)?.id ?? null);
      if (!id) return;
      await select(ctx, id);
      await ctx.calm();
      await ctx.measure("X-ray", "open (X)", "press", () => page.keyboard.press("x"), { settle: 600 });
      await ctx.wait(800);
      const mid = await free(ctx);
      await ctx.measure("X-ray", "nothing touched, 2 s", "move", () => ctx.wait(2000));
      await ctx.measure("X-ray", "pointer sweeps over it", "move", () => ctx.glide(ctx.line({ x: mid.x - 250, y: mid.y - 120 }, { x: mid.x + 250, y: mid.y + 120 }), 1800));
      await ctx.measure("X-ray", "turn", "move", () => drag(ctx, "right", mid, { x: mid.x + 300, y: mid.y + 30 }));
      const inside = await ctx.spots();
      for (const [type, list] of Object.entries(inside)) if (type !== "empty") await ctx.measure("X-ray", `click a ${type}`, "press", () => page.mouse.click(list[0].x, list[0].y));
      await ctx.measure("X-ray", "close (X)", "press", () => page.keyboard.press("x"), { settle: 600 });
    },
  },
  {
    id: "panel",
    async run(ctx) {
      const { page } = ctx;
      const { busy } = await parts(ctx);
      if (!busy) return;
      await ctx.measure("Details panel", "click the busiest part (card, panel opens)", "press", () => page.mouse.click(busy.x, busy.y));
      const details = page.locator(".card .card-details");
      if (await details.count()) await ctx.measure("Details panel", 'press "Details" on the card', "press", () => details.click());
      await ctx.d((d) => (d.store.set({ panel: true }), d.store.flush()));
      await ctx.calm();
      const id = busy.id;
      const again = async () => {
        if (await page.locator(".panel:not([hidden])").count()) return;
        await select(ctx, id);
        await ctx.d((d) => (d.store.set({ panel: true }), d.store.flush()));
        await ctx.wait(150);
      };
      await ctx.measure("Details panel", "open, nothing touched, 4 s (live numbers tick)", "move", () => ctx.wait(4000));
      await ctx.measure("Details panel", "scroll it", "move", async () => {
        const box = await page.locator(".panel").boundingBox();
        await wheel(ctx, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, 120, 10, 60);
        await wheel(ctx, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, -120, 10, 60);
      });
      const mid = await free(ctx);
      await ctx.measure("Details panel", "turn the map with it open", "move", () => drag(ctx, "right", mid, { x: mid.x + 300, y: mid.y + 30 }));
      await ctx.measure("Details panel", "drag the board with it open", "move", () => drag(ctx, "left", mid, { x: mid.x + 200, y: mid.y + 90 }));
      await ctx.measure("Details panel", "pointer sweeps over the map with it open", "move", () => ctx.glide(ctx.line({ x: ctx.size.width * 0.15, y: ctx.size.height * 0.3 }, { x: ctx.size.width * 0.6, y: ctx.size.height * 0.6 }), 1800));
      await ctx.sweep("Details panel", ".panel", again);
      // Picking one thing after another, the way a person reads a map.
      const ids = await ctx.d((d) => d.frame().nodes.slice(0, 8).map((n) => n.id));
      for (const [i, other] of ids.entries()) await ctx.measure("Details panel", `pick another part #${i + 1} with it open`, "press", () => select(ctx, other));
      const edge = await ctx.d((d) => d.frame().edges[0]?.key ?? null);
      if (edge) await ctx.measure("Details panel", "pick a link with it open", "press", () => ctx.d((d, key) => (d.api.select({ type: "edge", key }), d.store.flush()), edge));
    },
  },
  {
    id: "menu",
    async run(ctx) {
      const { page } = ctx;
      const spots = await ctx.spots();
      for (const type of ["entity", "edge", "empty"]) {
        const p = spots[type]?.[0];
        if (!p) continue;
        const open = async () => {
          if (await page.locator(".menu:not([hidden])").count()) return;
          await page.mouse.click(p.x, p.y, { button: "right" });
          await ctx.wait(150);
        };
        await ctx.sweep(`Right-click menu on ${type === "empty" ? "the floor" : type === "entity" ? "a part" : "a link"}`, ".menu", open, { limit: 30 });
      }
    },
  },
  {
    id: "find",
    async run(ctx) {
      const { page } = ctx;
      const word = await ctx.d((d) => d.frame().nodes.map((n) => d.world.entities.get(n.id)?.raw.name ?? "").find((n) => /^[a-z]{4,}/i.test(n))?.slice(0, 5) ?? "serv");
      await ctx.measure("Find", "/ (open)", "press", () => page.keyboard.press("/"));
      for (const ch of word) await ctx.measure("Find", `type "${ch}"`, "press", () => page.keyboard.type(ch));
      await ctx.measure("Find", "Down arrow", "press", () => page.keyboard.press("ArrowDown"));
      await ctx.measure("Find", "Enter (fly to it)", "press", () => page.keyboard.press("Enter"), { settle: 500 });
      await ctx.reset();
      await page.keyboard.press("/");
      for (const [i, ch] of [..."kind:service "].entries()) await ctx.measure("Find", `filter "kind:service", key ${i + 1}`, "press", () => page.keyboard.type(ch));
      await ctx.measure("Find", "Esc", "press", () => page.keyboard.press("Escape"));
      await ctx.reset();
      await ctx.sweep("Find list", ".tray", async () => {
        if (await page.locator(".tray:not([hidden])").count()) return;
        await page.keyboard.press("/");
        await page.keyboard.type("a");
        await ctx.wait(150);
      }, { limit: 12 });
      await ctx.measure("Find", "Ctrl+K", "press", () => page.keyboard.press("Control+k"));
    },
  },
  { id: "bar", run: (ctx) => ctx.sweep("Bar", ".bar", async () => {}) },
  { id: "crumb", run: (ctx) => ctx.sweep("Crumb (top left)", ".crumb, .in-force", async () => {}) },
  { id: "tray-colour", when: hasTray("look"), run: (ctx) => ctx.sweep("Colour tray", ".tray", openTray(ctx, "look")) },
  { id: "tray-show", when: hasTray("show"), run: (ctx) => ctx.sweep("Show tray", ".tray", openTray(ctx, "show"), { limit: 120 }) },
  { id: "tray-role", when: hasTray("role"), run: (ctx) => ctx.sweep("Role tray", ".tray", openTray(ctx, "role")) },
  { id: "tray-settings", when: hasTray("settings"), run: (ctx) => ctx.sweep("Settings", ".tray", openTray(ctx, "settings")) },
  { id: "tray-help", when: hasTray("help"), run: (ctx) => ctx.sweep("Controls list", ".tray", openTray(ctx, "help")) },
  { id: "tray-problems", when: hasTray("problems"), run: (ctx) => ctx.sweep("Problems", ".tray", openTray(ctx, "problems"), { limit: 12 }) },
  {
    id: "legend",
    async run(ctx) {
      // Each lens recolours the whole map; the docked legend then filters by its entries.
      await ctx.sweep("Legend dock", ".legend-dock", async () => {
        if (await ctx.page.locator(".legend-dock:not([hidden])").count()) return;
        await ctx.d((d) => {
          const facet = [...document.querySelectorAll(".tray .lens")].length;
          void facet;
          d.store.set({ colorBy: "kind" });
          d.store.flush();
        });
        await ctx.wait(200);
      }, { limit: 16 });
    },
  },
  {
    id: "outline",
    async run(ctx) {
      const { page } = ctx;
      await ctx.measure("Outline", "open", "press", () => pressBar(ctx, "Outline"));
      const box = await page.locator(".outline").boundingBox();
      if (box) {
        await ctx.measure("Outline", "scroll it", "move", async () => {
          await wheel(ctx, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, 200, 12, 50);
          await wheel(ctx, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, -200, 12, 50);
        });
        await ctx.measure("Outline", "pointer runs down the names", "move", () => ctx.glide(ctx.line({ x: box.x + 60, y: box.y + 20 }, { x: box.x + 60, y: box.y + box.height - 20 }), 1500));
      }
      await ctx.sweep("Outline", ".outline", async () => {
        if (!(await page.locator(".outline:not([hidden])").count())) await ctx.d((d) => (d.store.set({ outline: true }), d.store.flush()));
      }, { limit: 14 });
    },
  },
  {
    id: "matrix",
    when: hasBar("Matrix"),
    async run(ctx) {
      const { page } = ctx;
      await ctx.measure("Matrix", "open", "press", () => pressBar(ctx, "Matrix"), { settle: 500 });
      const box = await page.locator(".matrix").boundingBox();
      if (box) await ctx.measure("Matrix", "pointer sweeps over the grid", "move", () => ctx.glide(ctx.line({ x: box.x + 30, y: box.y + 60 }, { x: box.x + box.width - 30, y: box.y + box.height - 30 }), 2000));
      const mid = await free(ctx);
      await ctx.measure("Matrix", "turn the map with it open", "move", () => drag(ctx, "right", mid, { x: mid.x + 250, y: mid.y + 30 }));
      await ctx.sweep("Matrix", ".matrix", async () => {
        if (!(await page.locator(".matrix:not([hidden])").count())) await ctx.d((d) => (d.store.set({ show: new Set([...d.store.state.show, "matrix"]) }), d.store.flush()));
        await ctx.wait(150);
      }, { limit: 24 });
    },
  },
  {
    id: "minimap",
    when: hasBar("Map"),
    async run(ctx) {
      const { page } = ctx;
      await ctx.d((d) => (d.store.set({ show: new Set([...d.store.state.show].filter((x) => x !== "map")) }), d.store.flush()));
      await ctx.calm();
      const mid = await free(ctx);
      await ctx.measure("Mini-map", "turn with it off", "move", () => drag(ctx, "right", mid, { x: mid.x + 300, y: mid.y + 30 }));
      await ctx.measure("Mini-map", "on", "press", () => pressBar(ctx, "Map"));
      await ctx.measure("Mini-map", "turn with it on", "move", () => drag(ctx, "right", mid, { x: mid.x + 300, y: mid.y + 30 }));
      await ctx.measure("Mini-map", "drag the board with it on", "move", () => drag(ctx, "left", mid, { x: mid.x + 240, y: mid.y + 100 }));
      const box = await page.locator(".minimap, .mini-map, [aria-label*='verview']").first().boundingBox().catch(() => null);
      if (box) {
        await ctx.measure("Mini-map", "drag inside it", "move", () => drag(ctx, "left", { x: box.x + box.width * 0.3, y: box.y + box.height * 0.4 }, { x: box.x + box.width * 0.7, y: box.y + box.height * 0.6 }, 1200));
        await ctx.measure("Mini-map", "click it (opens large)", "press", () => page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5), { settle: 500 });
        await ctx.measure("Mini-map", "turn with it large", "move", () => drag(ctx, "right", mid, { x: mid.x + 300, y: mid.y + 30 }));
      } else ctx.skipped.push("Mini-map: its box was not found on the page");
    },
  },
  {
    id: "timeline",
    when: hasBar("Timeline"),
    async run(ctx) {
      const { page } = ctx;
      await ctx.measure("Timeline", "open", "press", () => pressBar(ctx, "Timeline"), { settle: 500 });
      const track = await page.locator(".time-track").boundingBox();
      if (track) {
        const y = track.y + track.height / 2;
        await ctx.measure("Timeline", "pointer over the track", "move", () => ctx.glide(ctx.line({ x: track.x + 10, y }, { x: track.x + track.width - 10, y }), 1500));
        await ctx.measure("Timeline", "drag back through time and forward", "move", () => drag(ctx, "left", { x: track.x + track.width - 12, y }, { x: track.x + 12, y }, 3000));
        await page.mouse.click(track.x + track.width * 0.5, y);
        await ctx.calm();
        for (const key of [",", ",", ".", "End"]) await ctx.measure("Timeline", `key ${key}`, "press", () => page.keyboard.press(key));
      }
      await ctx.sweep("Timeline", ".time-strip", async () => {
        if (!(await page.locator(".time-strip:not([hidden])").count())) await ctx.d((d) => (d.store.set({ show: new Set([...d.store.state.show, "timeline"]) }), d.store.flush()));
        await ctx.wait(150);
      });
      const play = page.locator(".time-strip .time-play");
      if (await play.count()) {
        await ctx.d((d) => (d.store.set({ show: new Set([...d.store.state.show, "timeline"]) }), d.store.flush()));
        await ctx.wait(200);
        await play.click().catch(() => {});
        await ctx.measure("Timeline", "playing, 4 s", "move", () => ctx.wait(4000));
      }
    },
  },
  {
    id: "stories",
    when: hasBar("Stories"),
    async run(ctx) {
      const { page } = ctx;
      const open = async () => {
        if (await page.locator(".stories:not([hidden])").count()) return;
        await pressBar(ctx, "Stories");
        await ctx.wait(250);
      };
      await ctx.measure("Stories", "open the dock", "press", () => pressBar(ctx, "Stories"), { settle: 500 });
      await ctx.sweep("Stories list", ".stories", open, { limit: 30 });
      await open();
      const card = page.locator(".stories .story-cards button, .stories .story-card").first();
      if (!(await card.count())) return;
      await ctx.measure("Stories", "pick the first story", "press", () => card.click(), { settle: 600 });
      await ctx.measure("Stories", "story open, nothing touched, 2 s", "move", () => ctx.wait(2000));
      await ctx.measure("Stories", "Space (play)", "press", () => page.keyboard.press("Space"), { settle: 300, cap: 2500 });
      await ctx.measure("Stories", "playing, 8 s", "move", () => ctx.wait(8000));
      const mid = await free(ctx);
      await ctx.measure("Stories", "turn the map while it plays", "move", () => drag(ctx, "right", mid, { x: mid.x + 250, y: mid.y + 30 }));
      await ctx.measure("Stories", "Space (pause)", "press", () => page.keyboard.press("Space"));
      for (let i = 0; i < 4; i++) await ctx.measure("Stories", `Right arrow #${i + 1}`, "press", () => page.keyboard.press("ArrowRight"), { settle: 500 });
      await ctx.measure("Stories", "Down arrow (open the chapter)", "press", () => page.keyboard.press("ArrowDown"), { settle: 500 });
      for (let i = 0; i < 3; i++) await ctx.measure("Stories", `Right arrow inside the chapter #${i + 1}`, "press", () => page.keyboard.press("ArrowRight"), { settle: 500 });
      await ctx.measure("Stories", "Left arrow", "press", () => page.keyboard.press("ArrowLeft"), { settle: 500 });
      await ctx.measure("Stories", "Up arrow (close the chapter)", "press", () => page.keyboard.press("ArrowUp"), { settle: 500 });
      const board = await page.locator(".stories .story-scroll").boundingBox().catch(() => null);
      if (board) {
        await ctx.measure("Stories", "pointer sweeps over the storyboard", "move", () => ctx.glide(ctx.line({ x: board.x + 20, y: board.y + board.height / 2 }, { x: board.x + board.width - 20, y: board.y + board.height / 2 }), 1800));
        await ctx.measure("Stories", "scroll the storyboard", "move", () => wheel(ctx, { x: board.x + board.width / 2, y: board.y + board.height / 2 }, 200, 10, 60));
      }
      // The story's own controls (speed, detail, fold, steps), pressed one at a time with the story open.
      await ctx.sweep("Story controls", ".stories .stories-head, .stories .stories-foot", async () => {
        await open();
        if (!(await page.locator(".stories .stories-progress").count())) {
          await page.locator(".stories .story-cards button, .stories .story-card").first().click().catch(() => {});
          await ctx.wait(400);
        }
      }, { limit: 24 });
      await ctx.reset();
      // A single flow, started from the map's own state (the strip above the bar).
      const flow = await ctx.d((d) => d.world.flows[0]?.id ?? null);
      if (flow) {
        await ctx.measure("Flow", "start a flow", "press", () => ctx.d((d, id) => d.api.startFlow(id), flow), { settle: 600 });
        for (let i = 0; i < 4; i++) await ctx.measure("Flow", `Right arrow #${i + 1}`, "press", () => page.keyboard.press("ArrowRight"), { settle: 500 });
        await ctx.measure("Flow", "Space (play)", "press", () => page.keyboard.press("Space"), { settle: 300, cap: 2500 });
        await ctx.measure("Flow", "playing, 5 s", "move", () => ctx.wait(5000));
        await ctx.sweep("Flow strip", ".strip", async () => {
          if (!(await page.locator(".strip:not([hidden])").count())) await ctx.d((d, id) => d.api.startFlow(id), flow);
          await ctx.wait(200);
        }, { limit: 16 });
      }
    },
  },
  {
    id: "live",
    when: async (ctx) => (await ctx.page.locator(".live-bar").count()) > 0,
    async run(ctx) {
      const { page } = ctx;
      const on = async (yes) => ctx.d((d, yes) => (d.store.set({ show: new Set([...[...d.store.state.show].filter((x) => x !== "live"), ...(yes ? ["live"] : [])]) }), d.store.flush()), yes);
      const mid = await free(ctx);
      await on(false);
      await ctx.calm();
      await ctx.measure("Live", "Live off: nothing touched, 4 s", "move", () => ctx.wait(4000));
      await ctx.measure("Live", "Live off: turn", "move", () => drag(ctx, "right", mid, { x: mid.x + 300, y: mid.y + 30 }));
      await ctx.measure("Live", "switch Live on", "press", () => on(true), { settle: 500 });
      await ctx.wait(2500);
      await ctx.measure("Live", "Live on: nothing touched, 8 s", "move", () => ctx.wait(8000));
      await ctx.measure("Live", "Live on: turn", "move", () => drag(ctx, "right", mid, { x: mid.x + 300, y: mid.y + 30 }, 2400));
      await ctx.measure("Live", "Live on: drag the board", "move", () => drag(ctx, "left", mid, { x: mid.x + 240, y: mid.y + 100 }, 2400));
      await ctx.measure("Live", "Live on: wheel in and out", "move", async () => {
        await wheel(ctx, mid, -100, 8);
        await wheel(ctx, mid, 100, 8);
      });
      await ctx.measure("Live", "Live on: pointer sweeps over the map", "move", () => ctx.glide(ctx.line({ x: ctx.size.width * 0.15, y: ctx.size.height * 0.3 }, { x: ctx.size.width * 0.7, y: ctx.size.height * 0.6 }), 2400));
      const { busy } = await parts(ctx);
      if (busy) {
        await ctx.measure("Live", "Live on: click the busiest part", "press", () => page.mouse.click(busy.x, busy.y));
        await ctx.d((d) => (d.store.set({ panel: true }), d.store.flush()));
        await ctx.measure("Live", "Live on: its details open, nothing touched, 8 s", "move", () => ctx.wait(8000));
        await ctx.measure("Live", "Live on: its details open, turn", "move", () => drag(ctx, "right", mid, { x: mid.x + 300, y: mid.y + 30 }, 2400));
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
      }
      const open = async () => {
        const pill = page.locator(".live-bar button[aria-expanded='false'], .live-bar .live-pill").first();
        if ((await pill.count()) && !(await page.locator(".live-bar .live-fold").count())) await pill.click().catch(() => {});
        await ctx.wait(150);
      };
      await ctx.sweep("Live bar", ".live-bar", open, { limit: 24 });
      await ctx.sweep("Live tray (traffic, sources)", ".live-tray", async () => {
        if (await page.locator(".live-tray:not([hidden])").count()) return;
        await open();
        const b = page.locator(".live-bar .live-traffic").first();
        if (await b.count()) await b.click().catch(() => {});
        await ctx.wait(200);
      }, { limit: 24 });
    },
  },
  {
    id: "looks",
    async run(ctx) {
      // What the view can be set to, each with the map turning under it: a look that costs frames shows here.
      const mid = await free(ctx);
      const turning = (what) => ctx.measure("Looks", `turn with ${what}`, "move", () => drag(ctx, "right", mid, { x: mid.x + 300, y: mid.y + 30 }));
      const set = (patch) => ctx.d((d, patch) => (d.store.set(patch), d.store.flush()), patch);
      for (const strategy of await ctx.d(() => [...document.querySelectorAll("select option")].map((o) => o.value).filter((v) => ["factory", "circuit", "city", "layers", "constellation", "floor"].includes(v)))) {
        await ctx.measure("Looks", `layout: ${strategy}`, "press", () => set({ strategy }), { settle: 600, cap: 60000 });
        await turning(`layout ${strategy}`);
      }
      await ctx.reset();
      for (const strategy of ["factory", "circuit"]) {
        await ctx.measure("Looks", `layout: ${strategy}`, "press", () => set({ strategy }), { settle: 600, cap: 60000 });
        await turning(`layout ${strategy}`);
      }
      for (const theme of ["light", "dark"]) await ctx.measure("Looks", `theme: ${theme}`, "press", () => set({ theme }), { settle: 500 });
      for (const labels of ["more", "off", "few"]) {
        await ctx.measure("Looks", `names: ${labels}`, "press", () => set({ labels }), { settle: 400 });
        await turning(`names ${labels}`);
      }
      for (const quality of ["sharp", "fast", "auto"]) {
        await ctx.measure("Looks", `quality: ${quality}`, "press", () => set({ quality }));
        await turning(`quality ${quality}`);
      }
      await ctx.measure("Looks", "motion off", "press", () => set({ motion: false }));
      await turning("motion off");
      await set({ motion: true });
      await ctx.measure("Looks", "frame counter on", "press", () => set({ stats: true }));
      await turning("the frame counter on");
      await set({ stats: false });
      for (const edges of ["focus", "all"]) await ctx.measure("Looks", `links: ${edges}`, "press", () => set({ edges }), { settle: 400 });
    },
  },
  {
    id: "layers",
    async run(ctx) {
      // Every layer the Show tray can add, one at a time, with the map turning under it.
      const names = await ctx.d((d) => [...new Set([...document.querySelectorAll("[data-layer]")].map((e) => e.dataset.layer))]);
      const known = ["health", "history", "history:all", "rise", "decisions", "homes", "realtime", "live"];
      const mid = await free(ctx);
      for (const name of [...new Set([...names, ...known])]) {
        const took = await ctx.measure("Layers", `${name} on`, "press", () => ctx.d((d, name) => (d.store.set({ show: new Set([...d.store.state.show, name]) }), d.store.flush()), name), { settle: 500, cap: 30000 });
        void took;
        await ctx.measure("Layers", `turn with ${name}`, "move", () => drag(ctx, "right", mid, { x: mid.x + 300, y: mid.y + 30 }));
        await ctx.measure("Layers", `pointer sweeps with ${name}`, "move", () => ctx.glide(ctx.line({ x: ctx.size.width * 0.15, y: ctx.size.height * 0.3 }, { x: ctx.size.width * 0.7, y: ctx.size.height * 0.6 }), 1500));
        await ctx.reset();
      }
    },
  },
  {
    id: "trace-filter",
    async run(ctx) {
      const { busy } = await parts(ctx);
      if (!busy) return;
      for (const dir of ["down", "up"]) {
        await ctx.measure("Trace", `follow links ${dir} from the busiest part`, "press", () => ctx.d((d, [id, dir]) => (d.store.set({ trace: { from: id, dir, hops: 2 } }), d.store.flush()), [busy.id, dir]), { settle: 500 });
        await ctx.sweep("Trace chip", ".in-force", async () => {}, { limit: 6 });
      }
      for (const filter of ["kind:service", "risks>0", "a"]) await ctx.measure("Filter", `filter "${filter}"`, "press", () => ctx.d((d, filter) => (d.store.set({ filter }), d.store.flush()), filter), { settle: 400 });
      const top = await ctx.d((d) => d.world.roots?.[0] ?? null);
      if (top) await ctx.measure("Filter", "show only one top part", "press", () => ctx.d((d, id) => (d.store.set({ isolate: id }), d.store.flush()), top), { settle: 500 });
    },
  },
  {
    id: "window",
    async run(ctx) {
      if (ctx.real) return void ctx.skipped.push("Window: resizing is only driven headless (the real window is left as it is)");
      const { width, height } = ctx.size;
      await ctx.measure("Window", "resize smaller in steps", "move", async () => {
        for (let i = 1; i <= 12; i++) {
          await ctx.page.setViewportSize({ width: width - i * 30, height: height - i * 15 });
          await ctx.wait(60);
        }
      });
      await ctx.page.setViewportSize({ width, height });
    },
  },
  {
    id: "deep",
    async run(ctx) {
      // The same moves and presses with everything opened: the most the map ever draws.
      const depth = await levelsOf(ctx);
      await ctx.d((d, depth) => (d.api.explodeTo(depth), d.store.flush()), depth);
      await ctx.calm(600, 180000);
      await ctx.wait(1500);
      await ctx.calm(600, 60000);
      await ctx.rebase("fully open");
      await moving(ctx);
      await pressing(ctx);
      const { busy } = await parts(ctx);
      if (busy) {
        await ctx.measure("Details panel", "click the busiest part", "press", () => ctx.page.mouse.click(busy.x, busy.y));
        await ctx.d((d) => (d.store.set({ panel: true }), d.store.flush()));
        await ctx.measure("Details panel", "open, nothing touched, 4 s", "move", () => ctx.wait(4000));
        const mid = await free(ctx);
        await ctx.measure("Details panel", "turn the map with it open", "move", () => drag(ctx, "right", mid, { x: mid.x + 300, y: mid.y + 30 }));
      }
      await ctx.reset();
    },
  },
];
