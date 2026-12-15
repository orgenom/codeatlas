// Word-sized graphics for the panel: a sparkline, and a strip that marks one
// value among its peers. Both are plain SVG/HTML built from numbers, no library.
const NS = "http://www.w3.org/2000/svg";

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

export interface SparkOptions {
  width?: number;
  height?: number;
  /** A CSS colour; defaults to the theme's first accent. */
  color?: string;
  /** Shade the area under the line. */
  fill?: boolean;
  /** What a point is, for the tooltip: "commits in the 90 days to {label}". */
  label?: (value: number, index: number) => string;
}

/**
 * A line of recent values with the latest one marked. Nulls are gaps. With fewer
 * than two numbers there is nothing to draw, and it returns null.
 */
export function sparkline(values: (number | null)[], options: SparkOptions = {}): SVGSVGElement | null {
  const nums = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (nums.length < 2) return null;
  const w = options.width ?? 120;
  const h = options.height ?? 22;
  const color = options.color ?? "var(--ui-accent)";
  const max = Math.max(...nums);
  const min = Math.min(0, ...nums);
  const x = (i: number) => (values.length < 2 ? w / 2 : (i / (values.length - 1)) * (w - 4) + 2);
  const y = (v: number) => h - 3 - ((v - min) / (max - min || 1)) * (h - 6);
  const root = svg("svg", { viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: "none", class: "spark", "aria-hidden": "true" });
  const points = values.map((v, i) => (typeof v === "number" ? `${x(i).toFixed(1)},${y(v).toFixed(1)}` : null));
  const runs: string[][] = [[]];
  for (const p of points) {
    if (p) runs[runs.length - 1]!.push(p);
    else if (runs[runs.length - 1]!.length) runs.push([]);
  }
  for (const run of runs.filter((r) => r.length > 1)) {
    if (options.fill !== false) {
      const first = run[0]!.split(",")[0];
      const last = run[run.length - 1]!.split(",")[0];
      root.append(svg("polygon", { points: `${first},${h - 3} ${run.join(" ")} ${last},${h - 3}`, fill: color, opacity: 0.14 }));
    }
    root.append(svg("polyline", { points: run.join(" "), fill: "none", stroke: color, "stroke-width": 1.4, "vector-effect": "non-scaling-stroke" }));
  }
  const lastIndex = values.map((v, i) => (typeof v === "number" ? i : -1)).filter((i) => i >= 0).pop()!;
  root.append(svg("circle", { cx: x(lastIndex), cy: y(values[lastIndex] as number), r: 2.2, fill: color }));
  if (options.label) {
    const title = svg("title", {});
    title.textContent = values.map((v, i) => (typeof v === "number" ? options.label!(v, i) : null)).filter(Boolean).slice(-4).join("\n");
    root.prepend(title);
  }
  return root;
}

/** Where a value sits among its peers' values: a tick per peer, a dot for this one. */
export function peerStrip(value: number, peers: number[]): HTMLElement {
  const all = [...peers, value];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const at = (v: number) => `${(((v - lo) / (hi - lo || 1)) * 100).toFixed(1)}%`;
  const strip = document.createElement("span");
  strip.className = "peer-strip";
  for (const p of peers) {
    const tick = document.createElement("i");
    tick.style.left = at(p);
    strip.append(tick);
  }
  const dot = document.createElement("b");
  dot.style.left = at(value);
  strip.append(dot);
  return strip;
}

/** "1st", "2nd", "23rd". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}
