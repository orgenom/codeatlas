// What the pieces of the Stories dock share. Each piece is a class in this folder that keeps its own state and reaches the
// others only through this. The dock itself (story/dock.ts) is what implements it.
import type { World } from "../../atlas/world";
import type { Api } from "../../ui/api";
import type { ViewState } from "../../view/state";
import type { Route, Story } from "../model";
import type { Stage } from "../stage";
import type { BoardArt } from "./boardArt";
import type { Foot } from "./foot";
import type { ForkCard } from "./forkCard";
import type { Head } from "./head";
import type { OverMap } from "./overMap";
import type { Picker } from "./picker";
import type { Reader } from "./reader";
import type { Ride } from "./ride";
import type { StoryDock } from "./types";

export interface Desk extends Pick<StoryDock, "close" | "tell"> {
  readonly api: Api;
  readonly world: World;
  readonly root: HTMLElement;
  /** The dock's own box, and the part of it the picker, the blueprint or the scenes are drawn in. */
  readonly panel: HTMLElement;
  readonly body: HTMLElement;

  readonly reader: Reader;
  readonly ride: Ride;
  readonly map: OverMap;
  readonly fork: ForkCard;
  readonly head: Head;
  readonly foot: Foot;
  readonly board: BoardArt;
  readonly picker: Picker;
  readonly stage: Stage;

  readonly stories: Story[];
  /** Tours and recipes: walked like stories, listed apart. */
  readonly guides: Story[];
  /** Where the reader came from, when they followed an avenue out of a story. */
  readonly trail: { story: Story; route: Route; cursor: number }[];
  /** The open story is told as scenes (story/stage.ts), not walked stop by stop. */
  readonly scenic: boolean;
  /** Show how each step arrives, what it carries and where the code is. One line per step otherwise. */
  readonly detail: boolean;
  /** The board is folded away, leaving the title row and the caption. */
  readonly folded: boolean;

  setDetail(on: boolean): void;
  setFolded(on: boolean): void;
  /** Whether this story is told as scenes when it opens. */
  scenesFor(story: Story): boolean;
  openStory(story: Story): void;
  closeStory(): void;
  /** Follow a flow from wherever the reader is: within this story if it is here, else out and (later) back. */
  follow(flowId: string, step?: number): void;
  /** Back to the story the reader followed a flow out of. */
  back(): void;
  /** Write view state without reading it back as the reader's own doing. */
  write(patch: Partial<ViewState>): void;
  render(): void;
  /** Tell whoever listens that something changed. */
  notify(): void;
}
