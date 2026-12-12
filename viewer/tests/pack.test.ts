import { describe, expect, it } from "vitest";
import { besidePage, packedFetch } from "../src/pack";

const base = "file:///C:/Users/me/Downloads/Team%20map.html?role=designer";
const pack = { files: { "site.json": '{"atlas":"atlas/a.atlas.json"}', "atlas/a.atlas.json": "{}", "atlas/my map.layout.json": "[]" } };

describe("one-file sites", () => {
  it("names a path beside the page, and nothing elsewhere", () => {
    expect(besidePage("file:///C:/Users/me/Downloads/site.json", base)).toBe("site.json");
    expect(besidePage("file:///C:/Users/me/Downloads/atlas/my%20map.layout.json", base)).toBe("atlas/my map.layout.json");
    expect(besidePage("file:///C:/Users/me/other.json", base)).toBeNull();
    expect(besidePage("https://github.com/x/y/blob/main/a.py", base)).toBeNull();
  });

  it("answers from the pack, 404s other paths beside the page, and leaves the network alone", async () => {
    const seen: string[] = [];
    const real = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response("net");
    }) as typeof fetch;
    const f = packedFetch(pack, base, real);
    const site = await f("site.json");
    expect(site.ok).toBe(true);
    expect(site.headers.get("Content-Type")).toContain("json");
    expect(await site.json()).toEqual({ atlas: "atlas/a.atlas.json" });
    expect(await (await f(new URL("atlas/my map.layout.json", base))).text()).toBe("[]");
    expect((await f("api/config")).status).toBe(404);
    expect((await f("plugins.json")).ok).toBe(false);
    expect((await f("site.json", { method: "PUT", body: "{}" })).status).toBe(404);
    expect(await (await f("https://example.com/x")).text()).toBe("net");
    expect(seen).toEqual(["https://example.com/x"]);
  });
});
