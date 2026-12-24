// The card over the map where the story asks: the ways out of a decision, or a step that does not always happen. What it
// looks like is story/fork.ts.
import { h } from "../../ui/dom";
import { conditionOf } from "../branches";
import { drawAsk, drawFork } from "../fork";
import { branchOf } from "../model";
import { PACE, pace } from "../pace";
import { reasonOf } from "../reason";
import type { Desk } from "./desk";
import { chapterColour } from "./svg";

export class ForkCard {
  readonly el = h("div", { class: "story-fork surface" });
  /** At a decision, the way out the reader is looking at. */
  preview: number | null = null;
  /** The hop Go there leads to is lit, while the reader hovers it. */
  askLit = false;

  constructor(private readonly desk: Desk) {
    this.el.hidden = true;
  }

  /** The card over the map: the ways out of a decision, or a step that does not always happen. */
  render(): void {
    const { desk } = this;
    const { reader, ride, map, world } = desk;
    const at = reader.stop();
    if (reader.story && !desk.panel.hidden && ride.asking) {
      const target = reader.stops[ride.asking.at];
      const reasonThere = target ? reasonOf(world, target) : null;
      this.el.hidden = false;
      drawAsk(
        this.el,
        { to: reasonThere?.to ?? "the next step", why: reasonThere?.written ? reasonThere.text : null, when: conditionOf(target) ?? "", seconds: ride.asking.until == null ? null : Math.max(0, (ride.asking.until - performance.now()) / 1000), share: ride.asking.until == null ? 0 : Math.min(1, Math.max(0, (ride.asking.until - performance.now()) / 1000 / (PACE.ask / pace.speed))), colour: chapterColour(reader.chapterIndex()) },
        {
          go: () => ride.goThere(),
          skip: () => ride.skip(),
          hold: () => ride.hold(),
          preview: (on) => {
            this.askLit = on;
            map.paintRoutes();
          },
        },
      );
      return;
    }
    if (!reader.story || desk.panel.hidden || reader.overview() || at?.beat.kind !== "choice") {
      this.el.hidden = true;
      return;
    }
    const beat = at.beat;
    this.el.hidden = false;
    drawFork(this.el, { ways: reader.waysHere(), taken: branchOf(beat, reader.route), preview: this.preview, waiting: ride.waiting, colour: (i) => this.wayColour(i) }, { preview: (i) => this.setPreview(i), take: (i) => ride.choose(beat, i) });
  }

  setPreview(index: number | null): void {
    const { map } = this.desk;
    if (this.preview === index) return;
    this.preview = index;
    map.paintRoutes();
    this.render();
  }

  /** Each way out has a colour of its own, after the chapter's. */
  private wayColour(i: number): string {
    return chapterColour(this.desk.reader.chapterIndex() + 1 + i);
  }

  wayHex(i: number): string {
    const { reader, map } = this.desk;
    return map.hex(reader.chapterIndex() + 1 + i);
  }
}
