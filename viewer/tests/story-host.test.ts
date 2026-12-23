import { describe, expect, it } from "vitest";
import { commandOf, storiesOnPage } from "../src/story/host";

describe("the page that draws the story", () => {
  it("is asked for with stories=page, in an embed only", () => {
    expect(storiesOnPage("https://x.test/v/index.html?embed=1&stories=page")).toBe(true);
    expect(storiesOnPage("https://x.test/v/index.html?stories=page")).toBe(false);
    expect(storiesOnPage("https://x.test/v/index.html?embed=1")).toBe(false);
  });

  it("reads only well-formed commands addressed to the viewer", () => {
    expect(commandOf({ target: "codeatlas", type: "open", story: "app/checkout", chapter: 2, play: true })).toEqual({ type: "open", story: "app/checkout", chapter: 2, play: true });
    expect(commandOf({ target: "codeatlas", type: "open", story: "app/checkout", chapter: "2", play: "yes" })).toEqual({ type: "open", story: "app/checkout" });
    expect(commandOf({ target: "codeatlas", type: "open" })).toBeNull();
    expect(commandOf({ target: "codeatlas", type: "chapter", chapter: -1 })).toEqual({ type: "chapter", chapter: -1 });
    expect(commandOf({ target: "codeatlas", type: "tell", how: "stops" })).toEqual({ type: "tell", how: "stops" });
    expect(commandOf({ target: "codeatlas", type: "tell", how: "fast" })).toBeNull();
    expect(commandOf({ target: "codeatlas", type: "chapter", chapter: 1.5 })).toBeNull();
    expect(commandOf({ target: "codeatlas", type: "pause" })).toEqual({ type: "pause" });
    expect(commandOf({ target: "codeatlas", type: "delete" })).toBeNull();
    expect(commandOf({ target: "codeatlas", type: "depth", level: 2 })).toEqual({ type: "depth", level: 2 });
    expect(commandOf({ target: "codeatlas", type: "depth", level: "2" })).toBeNull();
    expect(commandOf({ target: "codeatlas", type: "layout", layout: "circuit" })).toEqual({ type: "layout", layout: "circuit" });
    expect(commandOf({ target: "codeatlas", type: "layout", layout: "" })).toBeNull();
    expect(commandOf({ target: "codeatlas", type: "pace", pace: { read: 3, title: "long", travel: Infinity } })).toEqual({ type: "pace", pace: { read: 3 } });
    expect(commandOf({ target: "codeatlas", type: "pace", pace: 3 })).toBeNull();
    expect(commandOf({ type: "play" })).toBeNull();
    expect(commandOf("play")).toBeNull();
    expect(commandOf(null)).toBeNull();
  });
});
