// A little person for each story, standing where the story begins: just behind
// the "Start" chevrons of the station its first flow starts at, as if about to
// walk in. One figure per story; stories that begin at the same place stand
// side by side. People who are the same actor share a colour.
//
// A figure is data like everything else drawn: its DataRef is the story, so
// hover tells what the story is, a click opens it in the Stories dock, and
// right click lists the story and each flow it plays.
import type { World } from "../atlas/world";
import type { Vec3 } from "../layout/types";
import type { Action, Describer } from "../ui/describe";
import type { Registry } from "../registry";
import { layers, type FrameExtra, type LayerContext } from "../view/layers";
import { nearestVisible } from "../view/visible";
import { storyDock } from "./dock";
import { flowsIn, storiesOf, walk, type Story } from "./model";

/** The shortest a figure stands, in scene units. On a map of tall stations it grows with them. */
export const FIGURE_HEIGHT = 1.5;
/** How tall a figure is next to the typical station on screen. */
const TO_STATION = 0.8;
/** How far behind the station's entry face a figure stands, past the chevrons, in figure heights. */
const BEHIND = 0.95;
/** Figures that share a start queue up away from it, this far apart, in figure heights. */
const SPACING = 0.75;

/** A figure's height for this frame: never smaller than FIGURE_HEIGHT, and in scale with the stations. */
export function figureHeight(ctx: LayerContext): number {
  const heights = [...ctx.boxes.values()].filter((b) => b.station).map((b) => b.size[1]).sort((a, b) => a - b);
  const median = heights[Math.floor(heights.length / 2)] ?? 0;
  return Math.max(FIGURE_HEIGHT, median * TO_STATION);
}

/** Where a story begins: the place of its first flow's first step, or of a moment that names one. */
export function storyStart(story: Story): string | null {
  for (const beat of walk(story.beats)) {
    if (beat.kind === "flow") {
      const at = beat.flow.steps[0]?.at;
      if (at) return at;
    }
    if (beat.kind === "moment" && beat.at) return beat.at;
  }
  return null;
}

const cache = new WeakMap<World, Story[]>();
function stories(world: World): Story[] {
  let out = cache.get(world);
  if (!out) cache.set(world, (out = storiesOf(world)));
  return out;
}

const ACTOR_TOKENS = [
  "accent-4",
  "accent-1",
  "accent-2",
  "accent-3",
  "accent-5",
  "accent-6",
];

/** The figures for a frame. Exported for tests. */
export function composeFigures(
  ctx: LayerContext,
  open: string | null,
): FrameExtra[] {
  const all = stories(ctx.world);
  const actors = [...new Set(all.map((s) => s.actor ?? ""))];
  const byPlace = new Map<string, Story[]>();
  for (const story of all) {
    const start = storyStart(story);
    const place = start ? nearestVisible(ctx.world, ctx.visible, start) : null;
    if (!place || !ctx.boxes.has(place)) continue;
    byPlace.set(place, [...(byPlace.get(place) ?? []), story]);
  }
  const extras: FrameExtra[] = [];
  const height = figureHeight(ctx);
  for (const [place, here] of byPlace) {
    const box = ctx.boxes.get(place)!;
    here.forEach((story, i) => {
      const feet: Vec3 = [
        box.center[0] - box.size[0] / 2 - (BEHIND + i * SPACING) * height,
        box.center[1] - box.size[1] / 2,
        box.center[2] + (i % 2) * 0.3 * height, // a slight zigzag, so a queue does not hide behind its front
      ];
      const token =
        ACTOR_TOKENS[actors.indexOf(story.actor ?? "") % ACTOR_TOKENS.length]!;
      // While a story is open, its figure stays bright and the others step back.
      const quiet = box.glass || (open !== null && open !== story.id);
      extras.push({
        kind: "figure",
        key: `story|${story.id}`,
        ref: { type: "story", id: story.id, part: "figure" },
        feet,
        height,
        color: ctx.tokens[token] ?? "#ffb454",
        opacity: quiet ? 0.25 : 1,
        segments: segmentsOf(story, open === story.id ? (ctx.state.flow?.id ?? null) : null),
      });
    });
  }
  return extras;
}

/**
 * The disc under a story's figure: one segment per flow it plays, in order.
 * While the story is open, the flows already played light up and the one
 * playing now is brightest, so the disc says how far along the story is.
 */
function segmentsOf(story: Story, playing: string | null): { ref: { type: "story"; id: string; part: "figure"; flow: string; index: number }; lit: "done" | "now" | null }[] {
  const flows = flowsIn(story);
  const now = playing ? flows.findIndex((f) => f.id === playing) : -1;
  return flows.map((flow, i) => ({
    ref: { type: "story", id: story.id, part: "figure", flow: flow.id, index: i + 1 },
    lit: i === now ? "now" : now >= 0 && i < now ? "done" : null,
  }));
}

const storyById = (world: World, id: string) =>
  stories(world).find((s) => s.id === id);

// Registered when this file loads, so the very first frame has its figures.
layers.register("+story-figures", {
  label: "Story figures",
  meaning: "A little person where each story begins.",
  available: (world) => stories(world).length > 0,
  compose: (ctx) => {
    const open = storyDock()?.debug().story;
    return { extras: composeFigures(ctx, open && !open.lone ? open.id : null) };
  },
});

/**
 * Register what a figure says and does. ui/describe.ts calls it with its
 * registry, since describe.ts imports the dock, which imports this file: taking
 * the registry as an argument keeps that loop from mattering.
 */
export function registerFigures(describers: Registry<Describer>): void {
  describers.register("story", {
    card(ref, api) {
      const story = storyById(api.world, ref.id);
      if (!story) return null;
      const flows = flowsIn(story);
      // One segment of the disc the figure stands on: one flow of the story.
      const flow = ref.flow ? flows.find((f) => f.id === ref.flow) : undefined;
      if (flow) {
        return {
          title: flow.raw.name,
          kind: "flow in a story",
          text: flow.raw.trigger ?? undefined,
          rows: [
            { label: "Story", value: story.name },
            { label: "Segment · Order in the story", value: `${ref.index ?? 1} of ${flows.length}` },
            { label: "Steps", value: String(flow.steps.length) },
          ],
          hint: "Click to play this flow",
        };
      }
      return {
        title: story.name,
        kind: "story",
        text: story.summary ?? undefined,
        rows: [
          ...(story.actor ? [{ label: "Who", value: story.actor }] : []),
          { label: "Flows it plays", value: String(flows.length) },
        ],
        hint: "Click to walk through this story",
      };
    },
    click(ref, api) {
      if (ref.flow) api.startFlow(ref.flow);
      else storyDock()?.open(ref.id);
    },
    open(ref) {
      storyDock()?.open(ref.id);
    },
    actions(ref, api) {
      const story = storyById(api.world, ref.id);
      if (!story) return [];
      const play: Action = {
        label: `◆ Walk through ${story.name}`,
        hint: story.summary ?? undefined,
        run: () => storyDock()?.open(story.id),
      };
      const flows = flowsIn(story)
        .slice(0, 10)
        .map((flow): Action => ({
          label: `▶ ${flow.raw.name}`,
          hint: flow.raw.trigger,
          run: () => api.startFlow(flow.id),
        }));
      return [play, ...flows];
    },
  });
}
