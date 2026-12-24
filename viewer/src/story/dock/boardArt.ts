// The blueprint of the open story, drawn.
import { add, clear, h } from "../../ui/dom";
import type { Desk } from "./desk";
import { chapterColour, svg, tip } from "./svg";

/** A row per lane, a column per chapter, the chapter being read wider. Pixels. */
const LANE = 22;
const HEAD = 12;
const KEY_GAP = 26;
const MIN_COLUMN = 16;

export class BoardArt {
  constructor(private readonly desk: Desk) {}

  /**
   * The blueprint: a lane for the person, one per part of the code the story
   * reaches, one for everything outside; a column per chapter, left to right.
   * The chapter being read is wide and shows its key stops joined by the route
   * between them; the others show which lanes they touch. Everything can be clicked.
   */
  render(): void {
    const { desk } = this;
    const { reader, ride, api, world } = desk;
    const { story, board } = reader;
    if (!story || !board) return;
    clear(desk.body);
    const { lanes, parts } = board;
    const current = reader.overview() ? -1 : reader.chapterIndex();
    const width = Math.max(320, desk.body.clientWidth - 156);
    const now = current >= 0 ? parts[current]! : null;
    const wide = now ? Math.max(64, now.keys.length * KEY_GAP + 18) : 0;
    const rest = parts.length - (now ? 1 : 0);
    const column = Math.max(MIN_COLUMN, Math.min(120, (width - wide - 8) / Math.max(1, rest)));
    const xs: number[] = [];
    let x = 4;
    parts.forEach((_, i) => {
      xs.push(x);
      x += i === current ? wide : column;
    });
    const full = Math.max(width, x + 4);
    const height = HEAD + lanes.length * LANE + 4;
    const y = (lane: number) => HEAD + lane * LANE + LANE / 2;
    const art = svg("svg", { class: "story-board", width: full, height, viewBox: `0 0 ${full} ${height}`, role: "img", "aria-label": story.name });
    lanes.forEach((_, i) => art.append(svg("rect", { class: `lane-row${i % 2 ? " odd" : ""}`, x: 0, y: HEAD + i * LANE, width: full, height: LANE })));

    // Where each chapter's dots sit: key stops spread across the wide column, one dot per lane in a narrow one.
    const dotsOf = (i: number): { x: number; lane: number; key: number }[] => {
      const p = parts[i]!;
      const w = i === current ? wide : column;
      if (i === current) return p.keys.map((key, k) => ({ x: xs[i]! + 9 + (p.keys.length === 1 ? (w - 18) / 2 : (k * (w - 18)) / (p.keys.length - 1)), lane: p.lanes[k]!, key }));
      return [...new Set(p.lanes)].map((lane) => ({ x: xs[i]! + w / 2, lane, key: p.keys[p.lanes.indexOf(lane)]! }));
    };
    const all = parts.map((_, i) => dotsOf(i));

    // The line of the story: through every chapter in turn, solid up to here.
    let d = "";
    all.forEach((dots, i) => {
      const order = i === current ? dots : parts[i]!.lanes.map((lane) => dots.find((dot) => dot.lane === lane)!).filter((dot, k, list) => list.indexOf(dot) === k);
      for (const dot of order) d += `${d ? "L" : "M"} ${dot.x.toFixed(1)} ${y(dot.lane)} `;
    });
    if (d) art.append(svg("path", { class: "story-line", d }));

    parts.forEach((p, i) => {
      const w = i === current ? wide : column;
      const state = i === current ? " is-current" : current >= 0 && i < current ? " is-done" : "";
      const g = svg("g", { class: `chapter${state} is-${p.kind}`, style: `--chapter:${chapterColour(i)}` });
      const pass = p.pass ? `\n${p.pass.label}, pass ${p.pass.pass} of ${p.pass.of}` : "";
      g.append(
        svg("rect", { class: "chapter-hit", x: xs[i], y: 0, width: w, height }, tip(`${i + 1}. ${p.label}${pass}\n${p.keys.length} ${p.keys.length === 1 ? "stop" : "stops"}. Click to ride it.`)),
        svg("rect", { class: "chapter-band", x: xs[i]! + 1.5, y: 2, width: Math.max(2, w - 3), height: 4, rx: 2 }),
      );
      g.addEventListener("click", () => ride.to(i));
      const dots = all[i]!;
      if (i === current) {
        for (let k = 1; k < dots.length; k++) {
          const [a, b] = [dots[k - 1]!, dots[k]!];
          const mid = (a.x + b.x) / 2;
          g.append(svg("path", { class: `rail${b.key > reader.cursor ? " ahead" : ""}`, d: `M ${a.x} ${y(a.lane)} H ${mid} V ${y(b.lane)} H ${b.x}` }));
        }
      } else if (dots.length > 1) {
        const ys = dots.map((dot) => y(dot.lane));
        g.append(svg("line", { class: "rail thin", x1: dots[0]!.x, x2: dots[0]!.x, y1: Math.min(...ys), y2: Math.max(...ys) }));
      }
      for (const dot of dots) {
        const on = i === current && dot.key === reader.cursor;
        const cx = dot.x;
        const cy = y(dot.lane);
        const mark =
          p.kind === "choice"
            ? svg("rect", { class: `dot${on ? " is-on" : ""}`, x: cx - 5, y: cy - 5, width: 10, height: 10, transform: `rotate(45 ${cx} ${cy})` })
            : p.kind === "moment"
              ? svg("rect", { class: `dot${on ? " is-on" : ""}`, x: cx - 4.5, y: cy - 4.5, width: 9, height: 9, rx: 2 })
              : svg("circle", { class: `dot${on ? " is-on" : ""}${p.kind === "again" ? " is-again" : ""}`, cx, cy, r: on ? 6.5 : i === current ? 5 : 4 });
        if (i === current) {
          const at = reader.stops[dot.key]!;
          const step = at.beat.kind === "flow" && at.step ? at.beat.flow.steps[at.step - 1] : undefined;
          const placeName = step ? world.entities.get(step.at)?.raw.name : null;
          mark.append(tip(`${placeName ?? p.label}${step ? `\n${step.raw.caption}` : ""}\nClick to stand here.`));
          mark.addEventListener("click", (event) => {
            event.stopPropagation();
            reader.opened = true;
            ride.go(dot.key);
          });
        }
        g.append(mark);
      }
      if (p.kind === "again") g.append(svg("text", { class: "again-mark", x: xs[i]! + w / 2, y: HEAD - 1.5, "text-anchor": "middle" }, "↻"));
      art.append(g);
    });

    const labels = h(
      "div",
      { class: "story-lanes", style: `padding-top:${HEAD}px` },
      lanes.map((lane) =>
        h(
          "button",
          {
            class: "story-lane",
            style: `height:${LANE}px`,
            title: lane.entity ? `${lane.label}\nShow it in the scene` : lane.key === "actor" ? "What the person does and sees, outside the code" : lane.key === "outside" ? "Services outside these codebases" : "Everything else",
            disabled: !lane.entity,
            onclick: () => lane.entity && api.reveal(lane.entity),
          },
          lane.label,
        ),
      ),
    );
    const scroller = h("div", { class: "story-scroll" });
    scroller.append(art);
    add(desk.body, h("div", { class: "story-stage" }, labels, scroller));
    // Keep the chapter being read in view when there are too many to fit.
    if (current >= 0 && full > width) queueMicrotask(() => (scroller.scrollLeft = Math.max(0, xs[current]! - scroller.clientWidth / 2)));
  }
}
