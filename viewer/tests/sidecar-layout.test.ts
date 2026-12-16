import { describe, expect, it } from "vitest";
import { LAYOUTS_VERSION, readSidecar, savedLayout } from "../src/layout/sidecar";

describe("the layout a sidecar asks for", () => {
  it("reads an old factory as the old default, not a choice", () => {
    expect(savedLayout({ strategy: "factory" })).toBeNull();
    expect(savedLayout({ strategy: "factory", cameras: 2 })).toBeNull();
  });

  it("keeps factory picked since circuit became the default", () => {
    expect(savedLayout({ strategy: "factory", layouts: LAYOUTS_VERSION })).toBe("factory");
  });

  it("keeps any other layout, old or new (a plugin's too; the app drops one it does not have)", () => {
    expect(savedLayout({ strategy: "blueprint" })).toBe("blueprint");
    expect(savedLayout({ strategy: "circuit", layouts: LAYOUTS_VERSION })).toBe("circuit");
  });

  it("holds nothing when there is no view or no layout", () => {
    expect(savedLayout(undefined)).toBeNull();
    expect(savedLayout({ theme: "dark" })).toBeNull();
    expect(savedLayout({ strategy: 3 })).toBeNull();
  });
});

describe("the board shape saved beside the atlas", () => {
  it("reads a sensible aspect and drops a strange one", () => {
    expect(readSidecar({ aspect: 2 }).aspect).toBe(2);
    expect(readSidecar({ aspect: "wide" }).aspect).toBeUndefined();
    expect(readSidecar({ aspect: 40 }).aspect).toBeUndefined();
  });
});
