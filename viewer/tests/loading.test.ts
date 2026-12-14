// The loading screen's download note: "367 kB of 121 kB" came from comparing the bytes read (decompressed)
// with a gzip response's Content-Length (compressed). A total is only given when it counts the same bytes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchTextWithProgress } from "../src/ui/loading";

const TEXT = "x".repeat(3000);

/** Serve TEXT in three pieces with these headers. */
function serve(headers: Record<string, string>) {
  const bytes = new TextEncoder().encode(TEXT);
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < 3; i++) c.enqueue(bytes.slice(i * 1000, (i + 1) * 1000));
      c.close();
    },
  });
  vi.stubGlobal("fetch", async () => new Response(body, { headers }));
}

/** Read it and keep every (received, total) the note was given. */
async function progress() {
  const seen: [number, number | null][] = [];
  const text = await fetchTextWithProgress("/atlas.json", (r, t) => seen.push([r, t]));
  expect(text).toBe(TEXT);
  return seen;
}

afterEach(() => vi.unstubAllGlobals());

describe("download progress", () => {
  it("gives the length as the total when the response is not compressed", async () => {
    serve({ "content-length": "3000" });
    expect(await progress()).toEqual([[1000, 3000], [2000, 3000], [3000, 3000]]);
  });

  it("gives no total for a compressed response, whose length counts the compressed bytes", async () => {
    serve({ "content-length": "1210", "content-encoding": "gzip" });
    expect((await progress()).map(([, t]) => t)).toEqual([null, null, null]);
  });

  it("drops a total that what arrived has already passed (a proxy kept the length, dropped the encoding)", async () => {
    serve({ "content-length": "1210" });
    expect(await progress()).toEqual([[1000, 1210], [2000, null], [3000, null]]);
  });
});
