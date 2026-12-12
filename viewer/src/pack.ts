// One-file sites. `codeatlas publish --one-file` writes a single HTML file that
// a teammate opens by double-clicking: the viewer, the atlas, its overlays, its
// layout and the vocabulary all inside it. Browsers will not fetch files beside
// a page opened from disk, so the files the viewer would fetch from a published
// folder travel in the page as one JSON block:
//
//   <script type="application/json" id="codeatlas-pack">
//     {"files": {"site.json": "...", "atlas/team.atlas.json": "...", ...}}
//   </script>
//
// When that block is there, `fetch` answers paths beside the page from it, and
// says 404 for any other path beside the page (api/config, plugins.json), so the
// rest of the viewer reads a one-file site exactly as it reads a published
// folder. Addresses elsewhere (a git host for source links) go to the network.

export interface Pack {
  files: Record<string, string>;
}

const TYPES: [RegExp, string][] = [
  [/\.json$/, "application/json"],
  [/\.html?$/, "text/html"],
];

function typeOf(path: string): string {
  return TYPES.find(([re]) => re.test(path))?.[1] ?? "text/plain";
}

/** The pack in this page, if it is a one-file site. */
export function readPack(doc: Document = document): Pack | null {
  const text = doc.getElementById("codeatlas-pack")?.textContent;
  if (!text) return null;
  try {
    const pack = JSON.parse(text) as Pack;
    return pack && typeof pack.files === "object" ? pack : null;
  } catch {
    return null;
  }
}

/** The path of `url` relative to the folder `base` is in, or null when it is not under it. */
export function besidePage(url: string, base: string): string | null {
  const folder = base.replace(/[?#].*$/, "").replace(/[^/]*$/, "");
  const clean = url.replace(/[?#].*$/, "");
  if (!clean.startsWith(folder)) return null;
  try {
    return decodeURIComponent(clean.slice(folder.length));
  } catch {
    return null;
  }
}

/** A `fetch` that answers from the pack for paths beside the page. */
export function packedFetch(pack: Pack, base: string, real: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url = input instanceof Request ? input.url : new URL(String(input), base).href;
    const path = besidePage(url, base);
    if (path == null) return real(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const body = pack.files[path];
    if (body == null || method !== "GET") return new Response(null, { status: 404, statusText: "Not in this file" });
    return new Response(body, { status: 200, headers: { "Content-Type": typeOf(path) } });
  };
}

/** Answer fetches from the pack, when this page carries one. Runs before anything fetches. */
export function installPack(): boolean {
  if (typeof document === "undefined") return false;
  const pack = readPack();
  if (!pack) return false;
  window.fetch = packedFetch(pack, location.href, window.fetch.bind(window));
  return true;
}
