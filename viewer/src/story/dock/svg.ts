// Drawing helpers the dock's pieces share.
const SVG = "http://www.w3.org/2000/svg";

type Attrs = Record<string, string | number | null | undefined>;
export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (SVGElement | string | null | false)[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) if (value != null) el.setAttribute(name, String(value));
  for (const child of children) if (child) el.append(child);
  return el;
}
/** A tooltip. Atlas text only ever reaches the page as text. */
export const tip = (text: string) => svg("title", {}, text);
export const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
export const minutes = (seconds: number) => `about ${Math.max(1, Math.round(seconds / 60))} min`;

const LANE_COLORS = ["accent-2", "accent-1", "accent-3", "accent-4", "accent-6", "accent-5"];
const token = (chapter: number) => `--${LANE_COLORS[chapter % LANE_COLORS.length]}`;
/** A chapter's colour, for a style. */
export const chapterColour = (chapter: number): string => `var(${token(chapter)})`;
/** The same colour as a hex, for what the scene draws. `on` is an element that has the theme's colours. */
export function chapterHex(on: HTMLElement, chapter: number): string {
  const value = getComputedStyle(on).getPropertyValue(token(chapter)).trim();
  return /^#[0-9a-f]{3,8}$/i.test(value) ? value : "#ffb84d";
}
