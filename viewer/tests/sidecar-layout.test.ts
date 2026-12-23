import { describe, expect, it } from "vitest";
import { isLink, LAYOUTS_VERSION, readSidecar, savedLayout, viewToSave } from "../src/layout/sidecar";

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

describe("what a link leaves in the file", () => {
  const keys = ["strategy", "theme"] as const;
  const now = { strategy: "factory", theme: "light" };

  it("keeps the layout the file had, not the one the address lent", () => {
    const before = { strategy: "circuit", layouts: LAYOUTS_VERSION, theme: "dark" };
    expect(viewToSave(keys, now, new Set(["strategy"]), before)).toEqual({ strategy: "circuit", layouts: LAYOUTS_VERSION, theme: "light" });
    expect(viewToSave(keys, now, new Set(["strategy"]), undefined)).toEqual({ theme: "light" });
  });

  it("does not turn an old default into a pick", () => {
    expect(savedLayout(viewToSave(keys, now, new Set(["strategy"]), { strategy: "factory" }))).toBeNull();
  });

  it("saves a layout picked by hand", () => {
    expect(savedLayout(viewToSave(keys, now, new Set(), undefined))).toBe("factory");
  });

  it("knows a link from a plain address", () => {
    expect(isLink("?layout=factory", "")).toBe(true);
    expect(isLink("", "#sel=entity:a")).toBe(true);
    expect(isLink("", "#")).toBe(false);
    expect(isLink("?stats=1", "")).toBe(false);
  });
});
