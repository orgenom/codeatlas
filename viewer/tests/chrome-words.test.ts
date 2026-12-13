import { describe, expect, it } from "vitest";
import { traceLabel } from "../src/ui/chrome";

describe("the trace chip", () => {
  it("says what the part feeds when the trace runs downstream", () => {
    expect(traceLabel("down", "checkout")).toBe("What checkout feeds");
  });
  it("says what feeds the part when the trace runs upstream", () => {
    expect(traceLabel("up", "checkout")).toBe("What feeds checkout");
  });
});
