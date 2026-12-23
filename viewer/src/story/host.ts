// The page around an embedded map draws the story itself: `?embed=1&stories=page`.
//
// A portfolio page can list an atlas's stories in its own style, beside the frame, and
// play one on the map. The map plays it exactly as the full viewer does (the camera,
// the marker, the spotlight, the pace); only the Stories dock is left out, and the page
// is told where the reader is instead. Messages go both ways with `postMessage`:
//
//   frame to page, `{ source: "codeatlas", ... }`:
//     type "stories"  once the map is up: `stories`, each `{ id, name, summary, actor }`, and
//                     `software` (true when the browser draws the map without the graphics card,
//                     scene/graphics.ts), so the page can say so in its own words, and `pace`, how long
//                     each stage of a story lasts at speed 1 (story/pace.ts PACE)
//     type "story"    after every change: a `Reading` (story/dock.ts) spread in, or `story: null`
//   page to frame, `{ target: "codeatlas", ... }`:
//     type "open"     `story` (an id), optional `chapter` (from 0) and `play` (true starts it playing)
//     type "play" | "pause" | "next" | "back" | "close"
//     type "chapter"  `chapter` (from 0; -1 is the whole route)
//     type "tell"     `how`: "scenes" (a few animated scenes, the default) or "stops" (chapter by chapter, stop
//                     by stop). A `Reading` says which in `told`; told as scenes, its chapters are the scenes.
//     type "pace"     `pace`, seconds for any of the stages in PACE (unknown ones are ignored); it applies
//                     from the next stop on
//
// With the embed's corner controls left to the page (`corner=page` in the address, ui/embed.ts; or
// EMBED.corner "page" in ui/embedLook.ts, small frames only) the page draws the depth control and the
// layout switch itself:
//   frame to page   type "view"     after every change: `levels` (each `{ label, count }`), `level`,
//                                   `layouts` (each `{ name, label }`), `layout`
//   page to frame   type "depth"    `level` (from 0)
//                   type "layout"   `layout` (a name from "view")
//
// Only messages from the page that holds the frame are read. What is sent out is what
// the atlas already shows anyone who opens it: names, summaries and captions.
import type { Api } from "../ui/api";
import type { Graphics } from "../scene/graphics";
import { isEmbedded } from "../ui/embed";
import { storyDock } from "./dock";
import { storiesOf } from "./model";
import { PACE, setPace } from "./pace";
import { strategies } from "../layout/types";
import { levelNames, levels, openLevel } from "../view/visible";

/** Whether this embed was asked to leave the story to the page: `stories=page`. */
export function storiesOnPage(href: string = location.href): boolean {
  return isEmbedded(href) && new URL(href).searchParams.get("stories") === "page";
}

/** What the page may ask, checked: anything else is ignored. */
export type Command =
  | { type: "open"; story: string; chapter?: number; play?: boolean }
  | { type: "play" | "pause" | "next" | "back" | "close" }
  | { type: "chapter"; chapter: number }
  | { type: "tell"; how: "scenes" | "stops" }
  | { type: "depth"; level: number }
  | { type: "layout"; layout: string }
  | { type: "pace"; pace: Record<string, number> };

/** Read a message from the page as a command, or null when it is not one of ours or not well formed. */
export function commandOf(data: unknown): Command | null {
  if (!data || typeof data !== "object") return null;
  const m = data as Record<string, unknown>;
  if (m.target !== "codeatlas" || typeof m.type !== "string") return null;
  const whole = (n: unknown) => typeof n === "number" && Number.isInteger(n);
  switch (m.type) {
    case "open":
      if (typeof m.story !== "string" || !m.story) return null;
      return { type: "open", story: m.story, ...(whole(m.chapter) ? { chapter: m.chapter as number } : {}), ...(m.play === true ? { play: true } : {}) };
    case "chapter":
      return whole(m.chapter) ? { type: "chapter", chapter: m.chapter as number } : null;
    case "tell":
      return m.how === "scenes" || m.how === "stops" ? { type: "tell", how: m.how } : null;
    case "depth":
      return whole(m.level) ? { type: "depth", level: m.level as number } : null;
    case "layout":
      return typeof m.layout === "string" && m.layout ? { type: "layout", layout: m.layout } : null;
    case "pace": {
      if (!m.pace || typeof m.pace !== "object") return null;
      const pace = Object.fromEntries(Object.entries(m.pace as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1])));
      return { type: "pace", pace };
    }
    case "play":
    case "pause":
    case "next":
    case "back":
    case "close":
      return { type: m.type };
    default:
      return null;
  }
}

let stop: (() => void) | null = null;

/**
 * Talk to the page around the frame, when the address asks for it. Call once the Stories dock is mounted.
 * `graphics` is what draws the map; the page is told only whether that is software.
 */
export function mountStoryHost(api: Api, graphics?: Graphics): void {
  stop?.();
  stop = null;
  const dock = storyDock();
  if (!storiesOnPage() || !dock || window.parent === window) return;
  document.documentElement.classList.add("stories-on-page");
  const post = (message: Record<string, unknown>) => window.parent.postMessage({ source: "codeatlas", ...message }, "*");
  const stories = storiesOf(api.world).filter((s) => !s.guide);
  post({ type: "stories", stories: stories.map((s) => ({ id: s.id, name: s.name, summary: s.summary, actor: s.actor })), software: graphics?.software === true, pace: { ...PACE } });
  let last = "";
  const tell = () => {
    const reading = dock.reading();
    const message = reading ? { type: "story", ...reading } : { type: "story", story: null };
    const text = JSON.stringify(message);
    if (text === last) return;
    last = text;
    post(message);
  };
  const quiet = dock.onChange(tell);
  // How far the map is opened and its layout, for a page that draws those controls itself.
  let lastView = "";
  const tellView = () => {
    const view = {
      type: "view",
      levels: levelNames(api.world).slice(0, levels(api.world) + 1),
      level: openLevel(api.world, api.store.state.open),
      layouts: strategies.entries().map(([name, s]) => ({ name, label: s.label })),
      layout: api.store.state.strategy,
    };
    const text = JSON.stringify(view);
    if (text === lastView) return;
    lastView = text;
    post(view);
  };
  tellView();
  const quietView = api.store.subscribe((_, changed) => {
    if (changed.has("open") || changed.has("strategy")) tellView();
  });
  const onMessage = (event: MessageEvent) => {
    if (event.source !== window.parent) return;
    const command = commandOf(event.data);
    if (!command) return;
    if (command.type === "open") {
      if (!stories.some((s) => s.id === command.story)) return;
      dock.open(command.story);
      if (command.chapter != null) dock.chapter(command.chapter);
      if (command.play) dock.play();
    } else if (command.type === "depth") {
      api.explodeTo(Math.max(0, Math.min(levels(api.world), command.level)));
      return;
    } else if (command.type === "layout") {
      if (strategies.has(command.layout)) api.store.set({ strategy: command.layout });
      return;
    } else if (command.type === "pace") {
      setPace(command.pace);
      return;
    } else if (command.type === "tell") dock.tell(command.how);
    else if (command.type === "chapter") dock.chapter(command.chapter);
    else if (command.type === "play") dock.play();
    else if (command.type === "pause") dock.pause();
    else if (command.type === "next") dock.step(1);
    else if (command.type === "back") dock.step(-1);
    else {
      // Back to all stories: the map is framed whole again, as before the story, not left where it ended.
      dock.close();
      api.fit();
    }
    tell();
  };
  window.addEventListener("message", onMessage);
  stop = () => {
    quiet();
    quietView();
    window.removeEventListener("message", onMessage);
  };
}
