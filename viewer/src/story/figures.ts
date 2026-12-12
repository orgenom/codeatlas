// A little person at every place reading starts. Where the scene used to put
// a "Start" marker, a walker stands instead: the user who sets things off
// there. It stands on a disc with one segment per flow that begins there, so
// the disc says how many ways in there are and lights the one playing.
//
// That is for an atlas that draws no people. One that does (entities of kind
// `actor`, see people.ts) starts from them: compose leaves no start to stand at,
// and each person answers for their stories and the flows they set off.
//
// It is data like everything else drawn. The walker's DataRef is the start, so
// hover tells which stories and flows begin there and a click offers them (the
// same as the old marker did). A disc segment's DataRef names its flow: hover
// tells the flow, a click plays it.
import type { World } from "../atlas/world";
import type { Action, Describer } from "../ui/describe";
import type { Registry } from "../registry";
import { layers, type FrameExtra, type LayerContext } from "../view/layers";
import { storyDock } from "./dock";
import { flowsIn, storiesOf, walk, type Story } from "./model";
import { isActor, peopleOf, unclaimedStories } from "./people";

/** The shortest a figure stands, in scene units. On a map of tall stations it grows with them. */
export const FIGURE_HEIGHT = 1.5;
/** How tall a figure is next to the typical station on screen. */
const TO_STATION = 0.8;
/** A start that is not one of the busiest few stands this much smaller, as its marker did. */
const QUIET_SCALE = 0.65;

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

/** The ids of the flows that begin at a start, which may stand for starts inside a closed container. */
function flowsAt(world: World, id: string): string[] {
  return world.flows.filter((f) => f.steps[0] && (f.steps[0].at === id || world.isAncestor(id, f.steps[0].at))).map((f) => f.id);
}

/** The walkers for a frame: one at every start the scene would mark. Exported for tests. */
export function composeFigures(ctx: LayerContext, open: Story | null): FrameExtra[] {
  const all = stories(ctx.world);
  const actors = [...new Set(all.map((s) => s.actor ?? ""))];
  const height = figureHeight(ctx);
  const playing = ctx.state.flow?.id ?? null;
  const inOpen = open ? new Set(flowsIn(open).map((f) => f.id)) : null;
  const extras: FrameExtra[] = [];
  for (const start of ctx.starts ?? []) {
    const box = ctx.boxes.get(start.id);
    if (!box) continue;
    const ids = flowsAt(ctx.world, start.id);
    const begins = new Set(ids);
    // The person takes the colour of the first story that begins here; a start no story uses is the start green.
    const story = all.find((s) => flowsIn(s).some((f) => begins.has(f.id)));
    const token = story ? ACTOR_TOKENS[actors.indexOf(story.actor ?? "") % ACTOR_TOKENS.length]! : "good";
    const tall = height * (start.primary ? 1 : QUIET_SCALE);
    const radius = tall * 0.26;
    // While a story is open, only the starts it uses stay bright.
    const quiet = start.glass || (inOpen !== null && !ids.some((f) => inOpen.has(f)));
    extras.push({
      kind: "figure",
      key: `start|${start.id}`,
      ref: { type: "start", id: start.id, part: "figure" },
      // Where the marker stood: on the floor at the face work enters by.
      feet: [box.center[0] - box.size[0] / 2 - radius - 0.1, box.center[1] - box.size[1] / 2, box.center[2]],
      height: tall,
      color: ctx.tokens[token] ?? "#4fd18b",
      opacity: quiet ? 0.25 : 1,
      segments: ids.map((flow, i) => ({
        ref: { type: "start", id: start.id, part: "figure", flow, index: i + 1 },
        lit: flow === playing ? "now" : null,
      })),
    });
  }
  return extras;
}

const storyById = (world: World, id: string) =>
  stories(world).find((s) => s.id === id);

// Registered when this file loads, so the very first frame has its figures.
layers.register("+story-figures", {
  label: "Walkers",
  meaning: "A little person wherever reading starts, standing on the flows that begin there.",
  available: (world) => world.flows.length > 0,
  compose: (ctx) => {
    const open = storyDock()?.debug().story;
    return { extras: composeFigures(ctx, open && !open.lone ? open : null) };
  },
});

/**
 * Register what a figure says and does. ui/describe.ts calls it with its
 * registry, since describe.ts imports the dock, which imports this file: taking
 * the registry as an argument keeps that loop from mattering.
 */
export function registerFigures(describers: Registry<Describer>): void {
  // The walker at a start answers as the start does (which stories and flows begin here; click to choose).
  // A segment of its disc answers for one flow.
  describers.register("start.figure", {
    card(ref, api) {
      const flow = ref.flow ? api.world.flows.find((f) => f.id === ref.flow) : undefined;
      if (!flow) return describers.get("start")?.card(ref, api) ?? null;
      const here = stories(api.world).filter((s) => flowsIn(s).some((f) => f.id === flow.id));
      return {
        title: flow.raw.name,
        kind: "flow that starts here",
        text: flow.raw.trigger ?? undefined,
        rows: [
          { label: "Steps", value: String(flow.steps.length) },
          ...(here.length ? [{ label: "In stories", value: here.map((s) => s.name).join(" · ") }] : []),
        ],
        hint: "Click to play this flow",
      };
    },
    click(ref, api) {
      if (ref.flow) api.startFlow(ref.flow);
      else describers.get("start")?.click(ref, api);
    },
    open(ref, api) {
      if (ref.flow) api.startFlow(ref.flow);
      else describers.get("start")?.open?.(ref, api);
    },
    actions: (ref, api) => describers.get("start")?.actions?.(ref, api) ?? [],
  });
  // A person drawn on the map (an entity of kind `actor`) is where their user stories are reached from:
  // hover says what they start, a click offers their stories and then the flows they set off.
  const entity = describers.get("entity");
  if (entity) {
    const offers = (id: string, api: Parameters<Describer["click"]>[1]): Action[] => {
      const person = peopleOf(api.world).get(id);
      if (!person) return [];
      const flows = person.flows.map((flow) => api.world.flows.find((f) => f.id === flow)!).filter(Boolean);
      return [
        ...person.stories.map((story): Action => ({ label: `◆ ${story.name}`, hint: story.summary ?? undefined, run: () => storyDock()?.open(story.id) })),
        ...flows.map((flow): Action => ({ label: `▶ ${flow.raw.name}`, hint: flow.raw.trigger ?? undefined, run: () => api.startFlow(flow.id) })),
      ];
    };
    /** The group that holds only people: it offers every story, also the ones matched to no single person. */
    const board = (id: string, api: Parameters<Describer["click"]>[1]): Action[] => {
      const node = api.world.entities.get(id);
      if (!node || !node.children.length || !node.children.every((c) => isActor(api.world.entities.get(c)))) return [];
      const seen = new Set<string>();
      const all = [...node.children.flatMap((c) => peopleOf(api.world).get(c)?.stories ?? []), ...unclaimedStories(api.world)].filter((s) => !seen.has(s.id) && seen.add(s.id));
      return all.map((story): Action => ({ label: `◆ ${story.name}`, hint: story.actor ?? story.summary ?? undefined, run: () => storyDock()?.open(story.id) }));
    };
    describers.register("entity", {
      ...entity,
      card(ref, api) {
        const card = entity.card(ref, api);
        if (!card) return card;
        const person = peopleOf(api.world).get(ref.id);
        if (person) {
          const rows = [
            ...(person.stories.length ? [{ label: "User stories", value: person.stories.map((s) => s.name).join(" · ") }] : []),
            ...(person.flows.length ? [{ label: "Flows they start", value: String(person.flows.length) }] : []),
          ];
          const n = person.stories.length + person.flows.length;
          return { ...card, kind: "person", rows: [...rows, ...(card.rows ?? [])], hint: n === 1 && person.stories.length ? "Click to walk through their story" : n ? "Click to choose a story or a flow" : card.hint };
        }
        const stories = board(ref.id, api);
        return stories.length ? { ...card, rows: [{ label: "User stories", value: String(stories.length) }, ...(card.rows ?? [])], hint: "Right-click for the stories, or click a person" } : card;
      },
      click(ref, api) {
        const actions = offers(ref.id, api);
        if (!actions.length) return entity.click(ref, api);
        const person = peopleOf(api.world).get(ref.id)!;
        if (actions.length === 1 && person.stories.length) return actions[0]!.run();
        api.menu([...actions, { label: `About ${person.name}`, hint: "Who they are and what they touch", run: () => api.select({ type: "entity", id: ref.id }) }]);
      },
      actions: (ref, api) => [...offers(ref.id, api), ...board(ref.id, api), ...(entity.actions?.(ref, api) ?? [])],
    });
  }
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
