// Friendly names for the generated atlas types. The generated file is the
// contract; this file only renames, so a schema change still fails the build.
import type {
  Binding,
  CodeAtlasAtlas,
  Entity,
  Flow,
  Group,
  Match,
  MetricDef,
  Note,
  Relationship,
  ShapeUse,
  Source,
  SourceRef,
  Step,
  StyleRule,
  Visual,
} from "./types.gen";

export type Atlas = CodeAtlasAtlas;
export type {
  Binding,
  Entity,
  Flow,
  Group,
  Match,
  MetricDef,
  Note,
  Relationship,
  ShapeUse,
  Source,
  SourceRef,
  Step,
  StyleRule,
  Visual,
};

export type Scalar = boolean | number | string;
export type ParamValue = Scalar | Binding;
export type Section = "entities" | "relationships" | "groups";
/** Anything a style rule can apply to. */
export type Thing = Entity | Relationship | Group;

export function isBinding(value: unknown): value is Binding {
  return typeof value === "object" && value !== null && typeof (value as Binding).bind === "string";
}
