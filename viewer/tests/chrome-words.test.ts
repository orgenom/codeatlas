import { describe, expect, it } from "vitest";
import { traceLabel } from "../src/ui/chrome/chips";

describe("the trace chip", () => {
  it("says what the part feeds when the trace runs downstream", () => {
    expect(traceLabel("down", "checkout")).toBe("Tracing what checkout feeds");
  });
  it("says what feeds the part when the trace runs upstream", () => {
    expect(traceLabel("up", "checkout")).toBe("Tracing what feeds checkout");
  });
});

import { filterSentence } from "../src/view/filter";

describe("the filter chip", () => {
  const names = (id: string) => ({ shop: "Shop services" })[id] ?? id;
  it("says a kind filter as a plural", () => {
    expect(filterSentence("kind:service", names)).toBe("Showing only services");
  });
  it("names what an in: filter keeps", () => {
    expect(filterSentence("in:shop", names)).toBe("Showing only what is in Shop services");
  });
  it("joins terms and says comparisons in words", () => {
    expect(filterSentence("kind:library churn>10", names)).toBe("Showing only libraries and churn over 10");
  });
  it("says an open story's footprint as the story", () => {
    expect(filterSentence("story2>=1", names)).toBe("Showing only what story 2 reaches");
    expect(filterSentence("story2>=3", names)).toBe("Showing only story2 at least 3");
  });
});
