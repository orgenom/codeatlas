// What a link does, in the six groups a reader tells apart, and how each is drawn. One table for the circuit's wires,
// the accents on the factory's belts (view/concepts.ts) and the key (ui/key.ts), so a colour means one thing.
export type WirePattern = "solid" | "long" | "short" | "dots" | "double" | "thin";

export interface LinkKind {
  id: "calls" | "reads" | "writes" | "messages" | "checks" | "uses";
  /** What the key calls it. */
  label: string;
  detail: string;
  /** On a dark board, and on a light one. */
  color: string;
  light: string;
  pattern: WirePattern;
  /** Width against a plain wire. */
  width: number;
}

export const LINK_KINDS: readonly LinkKind[] = [
  { id: "calls", label: "Calls", detail: "Asks the other to do something", color: "#ff9d3c", light: "#a64b00", pattern: "solid", width: 1.25 },
  { id: "reads", label: "Reads", detail: "Takes data or a file from it", color: "#3fd0ff", light: "#00607f", pattern: "long", width: 1.1 },
  { id: "writes", label: "Writes", detail: "Puts data in it", color: "#ff5d8f", light: "#a80f4a", pattern: "double", width: 1 },
  { id: "messages", label: "Sends out", detail: "Events, and what it publishes for others", color: "#b58cff", light: "#5a2fb0", pattern: "dots", width: 1.5 },
  { id: "checks", label: "Checks or builds", detail: "Tests it, or generates it", color: "#54d98c", light: "#0c6336", pattern: "short", width: 1 },
  { id: "uses", label: "Is built on", detail: "Imports, extends, or follows its contract", color: "#aeb8c8", light: "#3d4654", pattern: "thin", width: 0.55 },
];
const BY_ID = new Map(LINK_KINDS.map((k) => [k.id as string, k]));

/** Relationship kinds of the atlas format, and the group each belongs to. One not named here is "Is built on"; a pack with kinds of its own adds them. */
export const GROUP_OF: Record<string, LinkKind["id"]> = {
  calls: "calls",
  reads: "reads",
  loads: "reads",
  writes: "writes",
  publishes: "messages",
  notifies: "messages",
  verifies: "checks",
  generates: "checks",
};
/** The group a relationship kind belongs to. */
export const linkKindOf = (relationship: string): LinkKind => BY_ID.get(GROUP_OF[relationship] ?? "uses")!;
