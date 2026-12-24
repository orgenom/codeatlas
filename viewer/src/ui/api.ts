// What the UI may ask the app to do. UI code never touches the scene or the
// world's internals directly, which keeps panels and plugins simple.
import type { Problem } from "../atlas/load";
import type { World } from "../atlas/world";
import type { Host } from "../host";
import type { Frame } from "../view/compose";
import type { Selection, Store } from "../view/state";
import type { Vocab } from "../vocab/vocab";
import type { Action } from "./describe";
import type { StoryRoute } from "../scene/SceneView";
import type { StoryCue } from "../story/motion";

export interface Api {
  world: World;
  store: Store;
  host: Host;
  vocab: Vocab;
  problems: Problem[];
  frame(): Frame | null;
  select(selection: Selection): void;
  /** Open or close a container. Loads its child atlas first when it has one. */
  toggleOpen(id: string): Promise<void>;
  /** Open every container down to a level, close the rest, and frame the result. 0 is the closed system. */
  /** Open the map to a level. `still`: the camera stays where it is (a viewpoint changes what is open and moves nothing). */
  explodeTo(level: number, options?: { still?: boolean }): void;
  /** Make an entity visible, select it and bring it into view. */
  reveal(id: string): void;
  startFlow(id: string): void;
  setStep(step: number): void;
  stopFlow(): void;
  fit(): void;
  /** Forget dragged positions for the current layout. */
  resetLayout(): void;
  /** Number of dragged positions saved. */
  pins(): number;
  downloadSidecar(): void;
  openFile(): void;
  notify(message: string): void;
  /** Select an entity and bring one of its notes into view in the panel. */
  showNote(id: string, index: number): void;
  /** Put a link to the current view on the clipboard, optionally with something selected. */
  copyLink(selection?: Selection): void;
  /** Offer a list of things to do, at the pointer. */
  menu(actions: Action[]): void;
  /** Step through earlier views. */
  back(): void;
  forward(): void;
  canGo(): { back: boolean; forward: boolean };
  /** Where the camera is and what it looks at, or null before the scene is up. `at` is the middle of what the panels leave in view. */
  camera(): { position: [number, number, number]; target: [number, number, number]; at?: [number, number, number] } | null;
  /** Slide the camera so it looks at a point on the floor, keeping its angle and distance. */
  lookAt(x: number, z: number): void;
  /**
   * Outline parts on the map without selecting them, for a panel beside it pointing at what it means
   * (the matrix's rows). `uses` and `usedBy` take the selection's two colours. Null clears.
   */
  highlight(items: { id: string; role?: "uses" | "usedBy" }[] | null): void;
  /** Pull a station apart into its files and symbols, or put it back with null. */
  xray(id: string | null): void;
  /** Frame a box in space: a stack of floors, a part of a layer. */
  frameBox(center: [number, number, number], size: [number, number, number]): void;
  /** Say how many pixels at the bottom of the scene a panel covers, so things are framed in what is left free. */
  inset?(bottom: number): void;
  /** Seconds until the flow marker reaches the step it is travelling to. Zero when it is resting. */
  arrival?(): number;
  /** Bring these things into view together, with a little room around them. */
  frameThings?(ids: string[]): void;
  /**
   * A story's start (story/dock.ts): fold the map to its top level of parts (the repositories), then open it a
   * level at a time to the deepest over about `seconds`, while the camera flies from where it is in to frame
   * `things()`, asked again as the map opens. `done` runs once the deepest level is open. Returns the way to
   * stop early, which opens the deepest level at once and leaves the camera where it is (`done` does not run).
   */
  uncover?(seconds: number, things: () => string[], done: () => void): () => void;
  /** Fly in to one thing, keeping the direction the camera looks from (double-click). */
  diveTo?(id: string): void;
  /** Turn the camera back to straight on where it is (Home, the compass). */
  squareUp?(): void;
  /** Draw routes made of links on the map until replaced: a story's chapter and the trail behind it. Empty clears them. */
  storyRoutes?(routes: StoryRoute[]): void;
  /** Tell the scene about the story stop shown next: a new chapter and its places, or hold the camera still (story/motion.ts). */
  cueStory?(cue: StoryCue | null): void;
  /** Frame these things to fill the part of the view nothing covers. `steepest` lets the camera look down up to that many degrees when it fills more. */
  frameFill?(ids: string[], steepest?: number): void;
  /** Where the flow marker is on screen, while it is shown. */
  markerScreen?(): { x: number; y: number } | null;
  /** The link drawn between two drawn things, as points in page pixels from `a` to `b`. Null when none is drawn. */
  linkOnScreen?(a: string, b: string): { x: number; y: number }[] | null;
  /** Where a drawn thing is on screen, in page pixels: the middle of its top and about how wide it looks. */
  screenOf?(id: string): { x: number; y: number; r: number } | null;
}
