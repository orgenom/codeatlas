// Which way is good for every number the map can be coloured by. Colour puts the warm, "bad" end on the
// other side of `better`, so a missing or wrong direction paints the best-tested or best-explained parts as
// trouble. Each built-in number facet is listed here on purpose: a new one fails until someone decides.
import { describe, expect, it } from "vitest";
import { encode, facets } from "../src/view/facets";
import "../src/structures";
import "../src/team";
import "../src/live";
import { tinyWorld } from "./helpers";

/** `high`: more is good. `low`: more is trouble. `louder`: neither, more just stands out. */
const DIRECTION: Record<string, "high" | "low" | "louder"> = {
  notes: "high",
  evidence: "high",
  tests: "high",
  risks: "low",
  findings: "low",
  cycle: "low",
  coupled: "low",
  inheritance: "low",
  live_errors: "low",
  live_p95: "low",
  live_warnings: "low",
  live_level: "low",
  rules: "louder",
  fan_in: "louder",
  fan_out: "louder",
  flows: "louder",
  children: "louder",
  states: "louder",
  live_rate: "louder",
  live_logs: "louder",
};

describe("facet directions", () => {
  it("every built-in number facet says which way is good, as listed", () => {
    const numbers = facets.names().filter((n) => facets.get(n)!.kind === "number" && !/^story\d+$/.test(n));
    const found = Object.fromEntries(numbers.map((n) => [n, facets.get(n)!.better ?? "louder"]));
    expect(found).toEqual(DIRECTION);
  });

  it("paints the most-tested part calm and an untested one warm", () => {
    const world = tinyWorld();
    const enc = encode(world, { colorBy: "tests", sizeBy: "atlas", baseBy: "atlas" });
    expect(enc.legend?.kind).toBe("number");
    const legend = enc.legend as Extract<typeof enc.legend, { kind: "number" }>;
    const bad = world.theme.tokens.bad;
    // The low end is the warm one.
    expect(legend.colors[0]).toBe(bad);
    expect(legend.colors[2]).not.toBe(bad);
  });
});
