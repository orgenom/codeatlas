// Knobs: the objects a layout keeps its look choices in, by name, so a tuner
// page (or a test) can change them in place and call `debug().retune()`.
// A layout registers its own: `knobs.register("factory", FACTORY)`.
import { Registry } from "./registry";

export const knobs = new Registry<Record<string, unknown>>("knobs");
