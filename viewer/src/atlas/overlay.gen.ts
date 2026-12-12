/* Generated from schema/overlay/v0.1/overlay.schema.json by `npm run gen`. Do not edit. */

/**
 * Overlay format version, `MAJOR.MINOR.PATCH`.
 */
export type OverlayVersion = string;
/**
 * What wrote it, such as `history`.
 */
export type Kind = string;
/**
 * Title of the atlas it was measured for.
 */
export type Atlas = string | null;
/**
 * When it was written, as an ISO 8601 date and time.
 */
export type GeneratedAt = string | null;
export type Label = string;
export type Unit = string | null;
export type Description = string | null;
/**
 * Which way is good. The viewer colours the bad end warm. Absent: neither.
 */
export type Better = ("low" | "high") | null;
/**
 * What sort of number it is, for formatting.
 */
export type Kind1 = ("count" | "ratio" | "duration" | "date") | null;
/**
 * Where the number comes from: `code`, `git`, `runtime`, `derived` or a tool.
 */
export type Source = string | null;
/**
 * Work the value out from other metrics, for example `churn * log2(complexity + 2)`. Operators + - * / and log10, log2, ln, sqrt, abs, min, max.
 */
export type Formula = string | null;
/**
 * History: the first commit that touched it, as an ISO 8601 date and time. Absent when it is as old as the log read.
 */
export type Born = string | null;
/**
 * Path inside the source.
 */
export type Path = string;
/**
 * Source id.
 */
export type Source1 = string;
/**
 * Non-blank lines.
 */
export type Loc = number;
export type Complexity = number;
export type Todos = number;
export type Test = boolean;
export type Name = string;
/**
 * function, class, type, method...
 */
export type Kind2 = string;
/**
 * First line.
 */
export type Line = number;
/**
 * Last line, 0 when not known.
 */
export type End = number;
export type Public = boolean;
export type Symbols = MeasuredSymbol[];
/**
 * Code: the files it owns directly, with their symbols, up to 80.
 */
export type Files = MeasuredFile[];
/**
 * Entity id. `a` sorts before `b`.
 */
export type A = string;
/**
 * Entity id.
 */
export type B = string;
/**
 * Commits that touched both.
 */
export type Shared = number;
/**
 * Share of the rarer one's commits that also touched the other.
 */
export type Degree = number;
/**
 * A relationship in the atlas already joins them.
 */
export type Linked = boolean;
/**
 * Why they change together with no link, when the atlas already says so: one is tests, build or CI tooling, or a file generated or published from the other side.
 */
export type Expected = ("tests" | "tooling" | "generated") | null;
/**
 * The first commit the pair shared, as an ISO 8601 date and time.
 */
export type Since = string | null;
/**
 * History: pairs of entities that keep changing in the same commits.
 */
export type Couplings = Coupling[];
export type Label1 = string;
export type Description1 = string | null;
/**
 * Where the value comes from: `git`, `code` or a tool.
 */
export type Source2 = string | null;
/**
 * ISO 8601 dates and times; the last one is now.
 */
export type Dates = string[];
/**
 * Commits in the bucket that ends at each date.
 */
export type Commits1 = number[];
export type Start = number;
export type End1 = number;
/**
 * Runtime: each live source that was read, with its adapter and status.
 */
export type Sources = {
  [k: string]: unknown;
}[];
/**
 * Runtime: sources that could not be read, and why.
 */
export type Errors = string[];
/**
 * Entity id where the traffic starts.
 */
export type A1 = string;
/**
 * Entity id where it arrives.
 */
export type B1 = string;
export type Edges = LiveEdge[];
/**
 * Entity id it was placed on, if any.
 */
export type Entity = string | null;
export type Issues = LiveIssue[];
/**
 * Entity id of the service, if it was found.
 */
export type Entity1 = string | null;
export type Revisions1 = LiveRevision[];

/**
 * An overlay file. Only `overlay_version` and `kind` are required.
 */
export interface CodeAtlasOverlay {
  overlay_version: OverlayVersion;
  kind: Kind;
  atlas?: Atlas;
  generated_at?: GeneratedAt;
  metric_defs?: MetricDefs;
  entities?: Entities;
  revisions?: Revisions;
  commits?: Commits;
  couplings?: Couplings;
  fact_defs?: FactDefs;
  /**
   * History: the dates each entity's `series` runs over.
   */
  timeline?: Timeline | null;
  files?: Files1;
  /**
   * Runtime: the window of time the numbers sum.
   */
  window?: RuntimeWindow | null;
  sources?: Sources;
  errors?: Errors;
  /**
   * Runtime: the live map's state for the window, drawn by the viewer's live layer. `entities` above carries the same numbers as metrics.
   */
  live?: LiveState | null;
  /**
   * This interface was referenced by `CodeAtlasOverlay`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Labels and units for the metrics in `entities`.
 */
export interface MetricDefs {
  [k: string]: MetricDef;
}
/**
 * Display metadata for a metric, so the viewer can show it as a gauge.
 */
export interface MetricDef {
  label: Label;
  unit?: Unit;
  description?: Description;
  better?: Better;
  kind?: Kind1;
  source?: Source;
  formula?: Formula;
  /**
   * This interface was referenced by `MetricDef`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Facts per entity, by entity id.
 */
export interface Entities {
  [k: string]: EntityFacts;
}
/**
 * What was measured about one entity.
 */
export interface EntityFacts {
  metrics?: Metrics;
  facts?: Facts;
  series?: Series;
  born?: Born;
  files?: Files;
  /**
   * This interface was referenced by `EntityFacts`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Numbers by metric name. Describe each in `metric_defs`. They join the atlas's own metrics in the viewer.
 */
export interface Metrics {
  [k: string]: number;
}
/**
 * Values that are words, by fact name, such as `owner`. Describe each in `fact_defs`.
 */
export interface Facts {
  [k: string]: string;
}
/**
 * History: one list per metric, a value per `timeline` date, null where it did not exist yet.
 */
export interface Series {
  [k: string]: (number | null)[];
}
/**
 * One file an entity owns directly, as `codeatlas metrics` read it.
 */
export interface MeasuredFile {
  path: Path;
  source: Source1;
  loc: Loc;
  complexity?: Complexity;
  todos?: Todos;
  test?: Test;
  symbols?: Symbols;
  /**
   * This interface was referenced by `MeasuredFile`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * A function, class or type found in a file by its line pattern.
 */
export interface MeasuredSymbol {
  name: Name;
  kind: Kind2;
  line: Line;
  end?: End;
  public?: Public;
  /**
   * This interface was referenced by `MeasuredSymbol`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * History: the commit each source was read at, by source id.
 */
export interface Revisions {
  [k: string]: string;
}
/**
 * History: how many commits were read, by source id.
 */
export interface Commits {
  [k: string]: number;
}
/**
 * Two entities that keep changing in the same commits. Written by `codeatlas history`.
 */
export interface Coupling {
  a: A;
  b: B;
  shared: Shared;
  degree: Degree;
  linked: Linked;
  expected?: Expected;
  since?: Since;
  /**
   * This interface was referenced by `Coupling`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Labels for the facts in `entities`.
 */
export interface FactDefs {
  [k: string]: FactDef;
}
/**
 * What a fact (a value that is a word, such as a main author) is called, and its source.
 */
export interface FactDef {
  label: Label1;
  description?: Description1;
  source?: Source2;
  /**
   * This interface was referenced by `FactDef`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * History: the dates a series has a value for, oldest first, and commits per bucket.
 */
export interface Timeline {
  dates: Dates;
  commits?: Commits1;
  /**
   * This interface was referenced by `Timeline`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Code: how many files were measured, by source id.
 */
export interface Files1 {
  [k: string]: number;
}
/**
 * The span of time a runtime snapshot sums, in seconds since 1970.
 */
export interface RuntimeWindow {
  start: Start;
  end: End1;
  /**
   * This interface was referenced by `RuntimeWindow`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * The live map's own numbers, as `codeatlas view --live` streams them to the viewer.
 */
export interface LiveState {
  entities?: Entities1;
  edges?: Edges;
  issues?: Issues;
  revisions?: Revisions1;
  [k: string]: unknown;
}
/**
 * Rolling sums, gauges and placing confidence per entity id.
 */
export interface Entities1 {
  [k: string]: {
    [k: string]: unknown;
  };
}
/**
 * Traffic seen between two entities. `drawn` says whether the atlas links them.
 */
export interface LiveEdge {
  a: A1;
  b: B1;
  [k: string]: unknown;
}
/**
 * An error seen in the window, grouped as the monitoring stack groups it.
 */
export interface LiveIssue {
  entity?: Entity;
  [k: string]: unknown;
}
/**
 * Which revision a service was running, against the one the atlas was drawn from.
 */
export interface LiveRevision {
  entity?: Entity1;
  [k: string]: unknown;
}
