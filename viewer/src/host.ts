// Where the viewer is running. Served by `codeatlas view` it can save the
// sidecar file and open source in an editor. As plain static files it reads an
// atlas from a dropped file or a `?atlas=` address and keeps the sidecar in the
// browser. The rest of the app only talks to this interface.
//
// A published site normally keeps its site.json beside index.html. `?site=<address>` names
// another one on the same origin, so one copy of the viewer can open many published atlases
// (each folder holding only its site.json, atlas and overlays). Addresses in that site.json
// are read relative to it.
import { fetchTextWithProgress, loading, megabytes } from "./ui/loading";
import type { Problem } from "./atlas/load";
import type { ChangeSource, ChangeSet, Offers } from "./changes/model";
import type { VocabBundle } from "./vocab/vocab";

export interface AtlasFile {
  text: string;
  /** Address the text came from, used to resolve `child_atlas.href`. */
  url: string | null;
  name: string;
}

/** What `codeatlas publish` wrote beside a published viewer (site.json). */
export interface SiteInfo {
  title?: string;
  atlas: string;
  vocab?: string;
  overlay?: string;
  layout?: string;
  /** What a branch or a pull request changed, to show on the map (`codeatlas publish --changes`). */
  changes?: string;
  published_at?: string;
  generated_at?: string | null;
  /** Per source: the revision the atlas describes, the code's own, and whether the atlas is behind it (`says`: by how much, in words). */
  sources?: { id: string; atlas?: string | null; code?: string | null; behind?: boolean; says?: string }[];
}

export interface Host {
  kind: "server" | "static";
  /** Set when the viewer is a site `codeatlas publish` wrote. */
  site?: SiteInfo | null;
  /** Vocabulary from the server, including any extra packs. Null means use the built-in core. */
  vocab: VocabBundle | null;
  plugins: string[];
  /** Findings from the Python validator, when it ran. */
  diagnostics: Problem[];
  initialAtlas(): Promise<AtlasFile | null>;
  /** Fetch a child atlas named by `href`, relative to its parent. */
  child(parent: AtlasFile, href: string): Promise<AtlasFile>;
  loadSidecar(atlas: AtlasFile): Promise<unknown>;
  saveSidecar(atlas: AtlasFile, sidecar: unknown): Promise<void>;
  /** Whether a source has a local folder, so its files can be opened in an editor. */
  hasRoot(source: string): boolean;
  openInEditor(source: string, path: string, line: number): Promise<string | null>;
  /** The overlay file beside an atlas (`<name>.overlay.json`), or null when there is none. Throws when it is not JSON. */
  overlay(atlas: AtlasFile): Promise<unknown | null>;
  /**
   * Every overlay file beside an atlas: `<name>.overlay.json` (git history),
   * `<name>.metrics.overlay.json` (computed from the code) and any other
   * `<name>.<kind>.overlay.json`. In the order they should be merged.
   */
  overlays?(atlas: AtlasFile): Promise<OverlayFile[]>;
  /** Where live data comes from, when the server runs with `--live`. */
  live?: LiveEndpoints | null;
  /** The live snapshot beside an atlas (`<name>.runtime.json`), or null. See `codeatlas live snapshot`. */
  runtime?(atlas: AtlasFile): Promise<unknown | null>;
  /** What changed in the code: a branch, a pull request, or since the map was made. */
  changes?: ChangeSource | null;
  /** A few lines of a source file, when the source has a local folder. */
  readLines(source: string, path: string, start: number, end: number): Promise<{ start: number; lines: string[] } | { error: string }>;
}

/** The server's live calls. Each needs the token, as `token=` in the query. */
export interface LiveEndpoints {
  stream: string;
  state: string;
  unplaced: string;
  trace: string;
  flow: string;
  past: string;
  /** Switching between real and simulated data, and tuning the simulator (POST, absent on older servers). */
  mode?: string;
  tune?: string;
  save?: string;
  token: string;
}

/** `tiny.atlas.json` gives `tiny.overlay.json`. */
export const overlayName = (name: string) => siblingName(name, "overlay");
/** `tiny.atlas.json` gives `tiny.<kind>.json`. */
export const siblingName = (name: string, kind: string) => `${name.replace(/\.atlas\.json$|\.json$/, "")}.${kind}.json`;

/** Null when there is no such file. Throws when there is one that is not JSON, so the reader is told. */
async function fetchOverlay(atlas: AtlasFile, kind = "overlay"): Promise<unknown | null> {
  if (!atlas.url) return null;
  let response: Response;
  try {
    response = await fetch(new URL(siblingName(baseName(atlas.url), kind), atlas.url).href);
  } catch {
    return null;
  }
  if (!response.ok || !response.headers.get("Content-Type")?.includes("json")) return null;
  return parseOverlay(await response.text());
}

function parseOverlay(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`Not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`);
  return response.text();
}

/** The first atlas of a page: fetched with the loading bar saying how much has arrived. */
async function fetchAtlasText(url: string): Promise<string> {
  await loading.step("Downloading the atlas", 0.05);
  return fetchTextWithProgress(url, (received, total) => loading.note(total ? `${megabytes(received)} of ${megabytes(total)}` : megabytes(received)));
}

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

interface ServerConfig {
  atlas: string;
  vocab: string;
  layout: string;
  open: string;
  /** Absent on a server older than this viewer. */
  source?: string;
  token: string;
  roots: string[];
  plugins: string[];
  /** The validator's report: its findings carry `path`; the "check still running" stand-in carries `pointer`. */
  diagnostics?: { diagnostics?: { severity: string; code: string; path?: string; pointer?: string; message: string }[] };
  /** Present when the server runs with `--live`. */
  live?: Omit<LiveEndpoints, "token">;
  /** Overlay files found beside the atlas, as kinds (`overlay`, `metrics.overlay`). Absent on an older server. */
  overlays?: string[];
  /** Whether `<name>.runtime.json` (a live snapshot) sits beside the atlas. Absent on an older server. */
  runtime?: boolean;
  /** Where to ask what changed in the code. Absent on an older server. */
  changes?: string;
  /** The comparison to open on (`codeatlas changes --view`). */
  change?: string;
}

/** The overlay kinds a host without a listing tries, in merge order. */
export const OVERLAY_KINDS = ["overlay", "metrics.overlay"];

/** One overlay file found beside an atlas: its parsed value, or why it could not be read. */
export interface OverlayFile {
  name: string;
  value?: unknown;
  error?: string;
}

const failed = (name: string, error: unknown): OverlayFile => ({ name, error: error instanceof Error ? error.message : String(error) });

async function fetchOverlays(atlas: AtlasFile, kinds: string[]): Promise<OverlayFile[]> {
  const found = await Promise.all(
    kinds.map(async (kind): Promise<OverlayFile | null> => {
      const name = siblingName(atlas.name, kind);
      try {
        const value = await fetchOverlay(atlas, kind);
        return value == null ? null : { name, value };
      } catch (error) {
        return failed(name, error);
      }
    }),
  );
  return found.filter((o): o is OverlayFile => o != null);
}

function serverChanges(address: string, headers: Record<string, string>, open?: string): ChangeSource {
  const get = async (query: string) => {
    const response = await fetch(`${address}${query}`, { headers });
    const body = (await response.json()) as { error?: string };
    if (body.error) throw new Error(body.error);
    return body;
  };
  return {
    asks: true,
    open: open ?? null,
    offers: async () => (await get("")) as Offers,
    of: async (spec) => (await get(`?of=${encodeURIComponent(spec)}`)) as unknown as ChangeSet,
  };
}

/** The one change set a published page was made with. */
function publishedChanges(site: SiteInfo | null, siteUrl: string): ChangeSource | null {
  if (!site?.changes) return null;
  const read = async () => JSON.parse(await fetchText(new URL(site.changes!, siteUrl).href)) as ChangeSet;
  return {
    asks: false,
    open: "",
    offers: async () => {
      const made = await read();
      return { offers: [{ spec: "", title: made.title, summary: made.answer.then?.[0] ?? "" }], fresh: [], found: [] };
    },
    of: read,
  };
}

function serverHost(config: ServerConfig, vocab: VocabBundle): Host {
  const headers = { "Content-Type": "application/json", "X-CodeAtlas-Token": config.token };
  return {
    kind: "server",
    vocab,
    plugins: config.plugins,
    diagnostics: (config.diagnostics?.diagnostics ?? []).map((d) => ({
      severity: d.severity === "error" ? "error" : d.severity === "warning" ? "warning" : "info",
      code: d.code,
      pointer: d.path ?? d.pointer ?? "/",
      message: d.message,
    })),
    initialAtlas: async () => ({
      text: await fetchAtlasText(config.atlas),
      url: new URL(config.atlas, location.href).href,
      name: baseName(config.atlas),
    }),
    child: async (parent, href) => {
      const url = new URL(href, parent.url ?? location.href).href;
      return { text: await fetchText(url), url, name: baseName(href) };
    },
    loadSidecar: async () => JSON.parse(await fetchText(config.layout)),
    saveSidecar: async (_atlas, sidecar) => {
      const response = await fetch(config.layout, { method: "PUT", headers, body: JSON.stringify(sidecar) });
      if (!response.ok) throw new Error(`Saving the layout failed: ${response.status}`);
    },
    hasRoot: (source) => config.roots.includes(source),
    openInEditor: async (source, path, line) => {
      const response = await fetch(config.open, { method: "POST", headers, body: JSON.stringify({ source, path, line }) });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      return response.ok ? null : (body.error ?? "Could not open the file.");
    },
    overlay: fetchOverlay,
    overlays: (atlas) => fetchOverlays(atlas, config.overlays ?? OVERLAY_KINDS),
    changes: config.changes ? serverChanges(config.changes, headers, config.change) : null,
    live: config.live ? { ...config.live, token: config.token } : null,
    // The server says whether the main atlas has a snapshot, so a missing one costs no request (and no 404).
    runtime: (atlas) =>
      config.runtime === false && baseName(atlas.url ?? "") === baseName(config.atlas)
        ? Promise.resolve(null)
        : fetchOverlay(atlas, "runtime"),
    readLines: async (source, path, start, end) => {
      if (!config.source) return { error: "This server cannot read source lines. Update codeatlas." };
      const query = new URLSearchParams({ source, path, start: String(start), end: String(end), token: config.token });
      const response = await fetch(`${config.source}?${query}`);
      return (await response.json().catch(() => ({ error: "Could not read the file." }))) as { start: number; lines: string[] } | { error: string };
    },
  };
}

/** Files a person dropped on the page, by name, so child atlases can be found among them. */
export const dropped = new Map<string, string>();

function staticHost(plugins: string[], site: SiteInfo | null = null, vocab: VocabBundle | null = null, siteUrl: string = location.href): Host {
  const key = (atlas: AtlasFile) => `codeatlas.layout:${atlas.name}`;
  /** The published layout: everyone starts from the arrangement the team saved, until they move things themselves. */
  const published = async (): Promise<unknown> => {
    if (!site?.layout) return {};
    try {
      return JSON.parse(await fetchText(new URL(site.layout, siteUrl).href)) as unknown;
    } catch {
      return {};
    }
  };
  return {
    kind: "static",
    site,
    vocab,
    plugins,
    diagnostics: [],
    initialAtlas: async () => {
      // A link may name another atlas; a published site opens its own otherwise.
      const named = new URLSearchParams(location.search).get("atlas");
      const address = named ?? site?.atlas;
      if (!address) return null;
      const url = new URL(address, named ? location.href : siteUrl).href;
      return { text: await fetchAtlasText(url), url, name: baseName(address) };
    },
    child: async (parent, href) => {
      const local = dropped.get(baseName(href));
      if (local != null) return { text: local, url: null, name: baseName(href) };
      if (!parent.url) {
        throw new Error(`'${href}' was not among the dropped files. Drop the parent and its child atlases together.`);
      }
      const url = new URL(href, parent.url).href;
      return { text: await fetchText(url), url, name: baseName(href) };
    },
    loadSidecar: async (atlas) => {
      const saved = localStorage.getItem(key(atlas));
      return saved != null ? (JSON.parse(saved) as unknown) : published();
    },
    saveSidecar: async (atlas, sidecar) => localStorage.setItem(key(atlas), JSON.stringify(sidecar)),
    hasRoot: () => false,
    openInEditor: async () => "Opening files needs `codeatlas view --root`.",
    overlay: async (atlas) => {
      const local = dropped.get(overlayName(atlas.name));
      return local != null ? parseOverlay(local) : fetchOverlay(atlas);
    },
    overlays: async (atlas) => {
      // Dropped files first: every `<name>.*overlay.json` among them, `<name>.overlay.json` first.
      const stem = atlas.name.replace(/\.atlas\.json$|\.json$/, "");
      const names = [...dropped.keys()].filter((n) => n.startsWith(`${stem}.`) && n.endsWith("overlay.json")).sort((a, b) => Number(a !== `${stem}.overlay.json`) - Number(b !== `${stem}.overlay.json`) || a.localeCompare(b));
      if (names.length) {
        return names.map((n) => {
          try {
            return { name: n, value: parseOverlay(dropped.get(n)!) };
          } catch (error) {
            return failed(n, error);
          }
        });
      }
      return fetchOverlays(atlas, OVERLAY_KINDS);
    },
    changes: publishedChanges(site, siteUrl),
    live: null,
    runtime: async (atlas) => {
      const local = dropped.get(siblingName(atlas.name, "runtime"));
      if (local != null) {
        try {
          return JSON.parse(local) as unknown;
        } catch {
          return null;
        }
      }
      return fetchOverlay(atlas, "runtime");
    },
    readLines: async () => ({ error: "Reading source needs `codeatlas view --root`." }),
  };
}

export async function detectHost(): Promise<Host> {
  try {
    const response = await fetch("api/config");
    if (response.ok && response.headers.get("Content-Type")?.includes("json")) {
      const config = (await response.json()) as ServerConfig;
      const vocab = JSON.parse(await fetchText(config.vocab)) as VocabBundle;
      return serverHost(config, vocab);
    }
  } catch {
    // Not served by `codeatlas view`. Fall through to static.
  }
  // A site `codeatlas publish` wrote says which atlas to open and carries the vocabulary it was checked with.
  let site: SiteInfo | null = null;
  let vocab: VocabBundle | null = null;
  const siteUrl = siteAddress(location.href);
  try {
    const response = await fetch(siteUrl);
    if (response.ok && response.headers.get("Content-Type")?.includes("json")) {
      const read = (await response.json()) as SiteInfo;
      if (typeof read?.atlas === "string") site = read;
      if (site?.vocab) vocab = JSON.parse(await fetchText(new URL(site.vocab, siteUrl).href)) as VocabBundle;
    }
  } catch {
    // Not a published site.
  }
  // A static deployment may list plugin modules in plugins.json next to index.html.
  let plugins: string[] = [];
  try {
    const response = await fetch("plugins.json");
    if (response.ok) {
      const list: unknown = await response.json();
      if (Array.isArray(list)) plugins = list.filter((p): p is string => typeof p === "string");
    }
  } catch {
    // No plugins.
  }
  return staticHost(plugins, site, vocab, siteUrl);
}

/**
 * Where this page's site.json is: `?site=` when it names one on this page's origin, otherwise
 * site.json beside the page. Another origin is ignored, so a link cannot point a shared viewer
 * at someone else's files.
 */
export function siteAddress(page: string): string {
  const here = new URL(page);
  const named = here.searchParams.get("site");
  if (named) {
    const url = new URL(named, here);
    if (url.origin === here.origin) return url.href;
  }
  return new URL("site.json", here).href;
}

/** Sources whose code has moved on since the atlas was made, for a "may be out of date" line. */
export function staleSources(site: SiteInfo | null | undefined): string[] {
  return (site?.sources ?? []).filter((s) => s.behind).map((s) => s.id);
}
