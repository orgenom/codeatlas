// Counts frames and what they cost, for the performance panel and the lag checks.

export class FrameStats {
  counts = { renders: 0, window: 0, windowMs: 0, drawMs: 0, since: 0, fps: 0, frameMs: 0, scriptMs: 0 };

  roll(now: number, ms: number, drew: boolean): void {
    const c = this.counts;
    if (drew) {
      c.renders++;
      c.window++;
      c.windowMs += ms;
    }
    if (now - c.since < 1000) return;
    c.fps = Math.round((c.window * 1000) / (now - c.since));
    c.frameMs = c.window ? Math.round((c.windowMs / c.window) * 10) / 10 : 0;
    c.scriptMs = c.window ? Math.round(((c.windowMs - c.drawMs) / c.window) * 10) / 10 : 0;
    c.window = 0;
    c.windowMs = 0;
    c.drawMs = 0;
    c.since = now;
  }
}
