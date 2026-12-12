// Scales turn a fact (a metric, a tag) into a param value. Each is a registry
// entry: a function from a value and its domain to a position between 0 and 1,
// or to an index for categorical data.
import { Registry } from "../registry";

export interface Scale {
  /** Numeric scales place a value between 0 and 1 inside [min, max]. */
  position?(value: number, min: number, max: number): number;
  /** Categorical scales pick by position in the list of distinct values. */
  categorical?: boolean;
}

function unit(value: number, min: number, max: number, f: (x: number) => number): number {
  if (!(max > min)) return 0.5;
  const t = (f(value) - f(min)) / (f(max) - f(min));
  return Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0.5;
}

export const scales = new Registry<Scale>("scale");

scales.register("linear", { position: (v, a, b) => unit(v, a, b, (x) => x) });
scales.register("sqrt", { position: (v, a, b) => unit(v, a, b, (x) => Math.sqrt(Math.max(0, x))) });
// log1p keeps zero valid, which matters for metrics such as line counts.
scales.register("log", { position: (v, a, b) => unit(v, a, b, (x) => Math.log1p(Math.max(0, x))) });
scales.register("categorical", { categorical: true });
