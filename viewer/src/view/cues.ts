// One-shot motion cues for reveal power-up, hover, and selection (Phase G).
// Every cue runs strictly between `start` and `end`, then clears itself so idle maps draw zero frames.
import { knobs } from "../knobs";

export type CueKind = "hover" | "select" | "boot";

export const CUE_SUGGESTED = {
  /** Enable brief one-shot feedback cues on hover, selection, and reveal completion. */
  enabled: true,
  /** Hover nudge length in milliseconds (100 to 250 ms). */
  hoverMs: 180,
  /** Selection pulse length in milliseconds. */
  selectMs: 320,
  /** Play a short left-to-right power-up wave once when the opening reveal ends. */
  bootWave: true,
};
export type CueKnobs = typeof CUE_SUGGESTED;

export const CUE_TODAY: CueKnobs = {
  enabled: false,
  hoverMs: 180,
  selectMs: 320,
  bootWave: false,
};

export const CUE_PICKED: CueKnobs = { ...CUE_SUGGESTED };
export const CUE: CueKnobs = { ...CUE_PICKED };

knobs.register("cues", CUE as unknown as Record<string, unknown>);

interface CueEntry {
  kind: CueKind;
  start: number;
  end: number;
}

export class CueTracker {
  private readonly entries = new Map<string, CueEntry>();

  trigger(id: string, kind: CueKind, now: number, durationSec = 0.25): void {
    const dur = Math.max(0.05, Math.min(1.5, durationSec));
    this.entries.set(id, { kind, start: now, end: now + dur });
  }

  triggerWave(ids: readonly string[], now: number, staggerSec = 0.04, durationSec = 0.35): void {
    const limit = Math.min(24, ids.length);
    for (let i = 0; i < limit; i++) {
      const start = now + i * staggerSec;
      const end = Math.min(now + 1.5, start + durationSec);
      if (end > start) this.entries.set(ids[i]!, { kind: "boot", start, end });
    }
  }

  prune(now: number): void {
    for (const [id, entry] of this.entries) {
      if (now >= entry.end) this.entries.delete(id);
    }
  }

  active(now: number): boolean {
    this.prune(now);
    return this.entries.size > 0;
  }

  phase(id: string, now: number): { kind: CueKind; t: number } | null {
    const entry = this.entries.get(id);
    if (!entry || now < entry.start || now >= entry.end) return null;
    const span = Math.max(1e-6, entry.end - entry.start);
    return { kind: entry.kind, t: Math.min(1, Math.max(0, (now - entry.start) / span)) };
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}
