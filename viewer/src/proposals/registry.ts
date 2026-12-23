// Shape proposals: candidate builders for core shapes, kept apart from the
// runtime. They register here, never in `shapes`, so nothing the viewer draws
// for an atlas can pick one up by accident. Only the gallery's proposals view
// imports this folder. See docs/notes/shape-generation.md and `proposals/` at the repo root.
import { Registry } from "../registry";
import type { NodeShape } from "../shapes/types";
import type { ParamDef } from "../vocab/vocab";
import data from "./proposals.gen.json";

export interface ProposalInfo {
  /** `<shape>--<variant>`, the same as its shape file and builder file. */
  id: string;
  /** The core shape it would replace. */
  replaces: string;
  title: string;
  status: "candidate" | "preferred" | "rejected" | "promoted";
  rationale: string;
  provenance: { method: string; author: string; date: string; brief?: string };
  meaning: string;
  /** Every param it accepts: the category's shared params, then its own. */
  params: Record<string, ParamDef>;
}

export interface Staged {
  targets: Record<string, { meaning: string; params: Record<string, ParamDef> }>;
  proposals: ProposalInfo[];
}

/** The proposals pack as the Python side exported it. */
export const staged = data as unknown as Staged;

/** Candidate builders by proposal id. */
export const proposals = new Registry<NodeShape>("proposal");
