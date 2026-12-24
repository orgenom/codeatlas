// Runs in the page (injected by ../lag.mjs before the viewer loads). It watches what a person
// would feel: the gap between one frame and the next, tasks that hold the page, and how long
// a press or a key takes to show on screen. Nothing here touches the viewer.
(() => {
  const s = { on: false, frames: [], longs: [], loafs: [], events: [], last: 0, bad: 0, base: 16.7, renders: 0 };
  const tick = (t) => {
    if (s.on) {
      s.frames.push(t);
      if (t - s.last > s.base * 1.6) s.bad = t;
    }
    s.last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  const watch = (type, into, pick, more = {}) => {
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (!s.on) continue;
          into.push(pick(e));
          if (type !== "event") s.bad = Math.max(s.bad, e.startTime + e.duration);
        }
      }).observe({ type, ...more });
    } catch {
      /* An older browser: that column stays empty. */
    }
  };
  watch("longtask", s.longs, (e) => ({ at: e.startTime, ms: e.duration }));
  watch("long-animation-frame", s.loafs, (e) => ({
    at: e.startTime,
    ms: e.duration,
    layout: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0,
    scripts: e.scripts.map((x) => ({ fn: x.sourceFunctionName || x.invoker, how: x.invokerType, ms: x.duration, forced: x.forcedStyleAndLayoutDuration })),
  }));
  watch("event", s.events, (e) => ({ name: e.name, at: e.startTime, ms: e.duration, wait: e.processingStart - e.startTime, handler: e.processingEnd - e.processingStart }), { durationThreshold: 16 });
  const scene = () => window.codeatlas?.debug().scene;
  const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0);
  window.__lag = {
    /** The screen's own frame time, from a quiet stretch. */
    async calibrate() {
      const ts = [];
      await new Promise((done) => {
        const f = (t) => (ts.push(t), ts.length < 90 ? requestAnimationFrame(f) : done());
        requestAnimationFrame(f);
      });
      const gaps = ts.slice(1).map((t, i) => t - ts[i]).sort((a, b) => a - b);
      // The quickest frames are the screen's own pace (a busy map only ever makes them longer),
      // snapped to a rate screens really have.
      const quick = gaps[Math.floor(gaps.length / 10)];
      const rates = [240, 165, 144, 120, 100, 90, 75, 60, 50, 30];
      s.base = 1000 / rates.reduce((best, r) => (Math.abs(1000 / r - quick) < Math.abs(1000 / best - quick) ? r : best));
      return s.base;
    },
    /**
     * A few milliseconds of work under a name a CPU profile can find. The profile's clock is not the
     * page's, so the runner calls this right before `start` and reads where it ended in the profile.
     */
    lagMarker() {
      // Made afresh each time, so the engine never folds it into its caller and the name stays in the profile.
      new Function("t", "return function lagMarker() { while (performance.now() - t < 4); }")(performance.now())();
    },
    start() {
      s.t0 = performance.now();
      // What held the page before this began is not part of it.
      s.last = Math.max(s.last, s.t0 - s.base);
      s.frames = [s.last];
      // Emptied in place: the watchers above hold on to these lists.
      s.longs.length = s.loafs.length = s.events.length = 0;
      s.bad = s.t0;
      s.renders = scene()?.stats().renders ?? 0;
      s.on = true;
    },
    /** Milliseconds since anything last went wrong, and whether the viewer still has work queued. */
    busy() {
      const d = window.codeatlas?.debug();
      return { calm: performance.now() - s.bad, pending: Boolean(d?.frame()?.routesPending) || Boolean(d?.scene.trips.cameraMove) || Boolean(d?.scene.compilingLooks) };
    },
    stop() {
      s.on = false;
      const end = performance.now();
      const gaps = s.frames.slice(1).map((t, i) => t - s.frames[i]);
      // The last frame may still be owed: a freeze that has not ended counts up to now.
      if (end - s.last > s.base * 1.6) gaps.push(end - s.last);
      const sorted = [...gaps].sort((a, b) => a - b);
      // The longest waits, with when each began (ms after the start), for finding what filled them.
      const waits = gaps
        .map((g, i) => ({ after: Math.round(s.frames[Math.min(i, s.frames.length - 1)] - s.t0), ms: Math.round(g) }))
        .filter((g) => g.ms > s.base * 1.6)
        .sort((a, b) => b.ms - a.ms)
        .slice(0, 3);
      const ms = end - s.t0;
      const dropped = gaps.reduce((n, g) => n + Math.max(0, Math.round(g / s.base) - 1), 0);
      const by = new Map();
      let layout = 0;
      for (const l of s.loafs) {
        layout += l.layout;
        for (const x of l.scripts) {
          const k = `${x.fn || "?"} (${x.how})`;
          const row = by.get(k) ?? { ms: 0, forced: 0, n: 0 };
          row.ms += x.ms;
          row.forced += x.forced;
          row.n++;
          by.set(k, row);
        }
      }
      const st = scene()?.stats();
      return {
        ms: Math.round(ms),
        frames: gaps.length,
        fps: Math.round((gaps.length * 1000) / Math.max(1, ms)),
        p50: +pct(sorted, 0.5).toFixed(1),
        p95: +pct(sorted, 0.95).toFixed(1),
        worst: +(sorted[sorted.length - 1] ?? 0).toFixed(1),
        dropped,
        droppedPct: +((dropped * 100) / Math.max(1, dropped + gaps.length)).toFixed(1),
        hitches: gaps.filter((g) => g > s.base * 2.5).length,
        waits,
        longTasks: s.longs.length,
        longMs: Math.round(s.longs.reduce((n, l) => n + l.ms, 0)),
        longest: Math.round(Math.max(0, ...s.longs.map((l) => l.ms))),
        input: Math.round(Math.max(0, ...s.events.map((e) => e.ms))),
        inputBy: s.events.sort((a, b) => b.ms - a.ms || b.handler - a.handler).slice(0, 3).map((e) => `${e.name} ${Math.round(e.ms)} (handler ${Math.round(e.handler)}, wait ${Math.round(e.wait)})`),
        layoutMs: Math.round(layout),
        scripts: [...by].sort((a, b) => b[1].ms - a[1].ms).slice(0, 5).map(([k, v]) => `${k} ${Math.round(v.ms)}ms x${v.n}${v.forced > 1 ? ` layout ${Math.round(v.forced)}` : ""}`),
        renders: (st?.renders ?? 0) - s.renders,
        draws: st?.drawCalls ?? 0,
        triangles: st?.triangles ?? 0,
        pixelRatio: st?.pixelRatio ?? 0,
        heapMB: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6),
      };
    },
  };
})();
