// The small lift a part gives when it is hovered or picked, and the wave through the first parts when an opening reveal lands (view/cues.ts).
import type { Stage } from "./stage";
import { CueTracker } from "../view/cues";

export class Nudges {
  readonly cues = new CueTracker();
  /** Parts drawn a little above where they stand. */
  lifted = new Set<string>();
  private waveForReveal = -1;

  constructor(private readonly stage: Stage) {}

  /** The first parts lift one after another once a story's routes have drawn themselves in. */
  wave(t: number): void {
    const { revealUntil } = this.stage.routes;
    if (revealUntil <= 0 || t < revealUntil || this.waveForReveal === revealUntil) return;
    this.waveForReveal = revealUntil;
    if (!this.stage.motion) return;
    const { starts } = this.stage.starts;
    const first = starts.size
      ? [...starts.keys()]
      : [...this.stage.parts.nodes.entries()].sort((a, b) => a[1].position.x - b[1].position.x).slice(0, 8).map(([id]) => id);
    this.cues.triggerWave(first, t, 0.045, 0.28);
  }

  /** Lift the parts with a cue running, and put down the ones whose cue has ended. */
  lift(t: number, active: boolean): void {
    if (!active && !this.lifted.size) return;
    this.cues.prune(t);
    const next = new Set<string>();
    if (active) {
      for (const id of this.stage.parts.nodes.keys()) {
        const phase = this.cues.phase(id, t);
        if (!phase) continue;
        const part = this.stage.parts.nodes.get(id);
        if (!part || part.glass) continue;
        const amp = phase.kind === "hover" ? 0.08 : 0.14;
        this.stage.parts.placeNode(part, Math.sin(phase.t * Math.PI) * amp);
        next.add(id);
      }
    }
    for (const id of this.lifted) {
      if (next.has(id)) continue;
      const part = this.stage.parts.nodes.get(id);
      if (part) this.stage.parts.placeNode(part, 0);
    }
    this.lifted = next;
  }
}
