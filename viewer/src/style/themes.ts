// Themes give values to the vocabulary's colour tokens, plus the few colours
// the viewer itself needs. An atlas can override tokens with hex values.
import { Registry } from "../registry";

export interface Theme {
  label: string;
  dark: boolean;
  /** Vocabulary tokens: ink, muted, surface, accent-1..6, good, warn, bad. */
  tokens: Record<string, string>;
  background: string;
  /** Second background colour, for the gradient behind the scene. */
  backgroundEdge: string;
  /** Colour of the glass that unfocused things turn into. */
  glass: string;
  panel: string;
  panelBorder: string;
}

export const themes = new Registry<Theme>("theme");

themes.register("dark", {
  label: "Dark",
  dark: true,
  tokens: {
    ink: "#e8edf6",
    muted: "#7d8aa3",
    surface: "#33405c",
    "accent-1": "#5aa9ff",
    "accent-2": "#c58bff",
    "accent-3": "#3ddbc0",
    "accent-4": "#ffb454",
    "accent-5": "#ff7a90",
    "accent-6": "#a3d95b",
    good: "#4fd18b",
    warn: "#ffc857",
    bad: "#ff6b6b",
  },
  background: "#0a0e17",
  backgroundEdge: "#141c2e",
  glass: "#8fa3c8",
  panel: "rgba(16, 22, 36, 0.94)",
  panelBorder: "rgba(140, 160, 200, 0.22)",
});

themes.register("light", {
  label: "Light",
  dark: false,
  tokens: {
    ink: "#1d2433",
    muted: "#8490a6",
    surface: "#c9d2e3",
    "accent-1": "#2f6fdb",
    "accent-2": "#8a4fd6",
    "accent-3": "#12998a",
    "accent-4": "#d98112",
    "accent-5": "#d6456a",
    "accent-6": "#5f9a1f",
    good: "#1f9d61",
    warn: "#c98a00",
    bad: "#d23f3f",
  },
  background: "#f3f5fa",
  backgroundEdge: "#dfe5f0",
  glass: "#6f7f9c",
  panel: "rgba(255, 255, 255, 0.95)",
  panelBorder: "rgba(40, 60, 100, 0.18)",
});

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function isHex(value: unknown): value is string {
  return typeof value === "string" && HEX.test(value);
}

function expand(hex: string): string {
  return hex.length === 4
    ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`.toLowerCase()
    : hex.toLowerCase();
}

/** A theme with an atlas's token overrides applied. Only hex values are accepted. */
export function withOverrides(theme: Theme, overrides: Record<string, unknown> | undefined): Theme {
  const tokens = { ...theme.tokens };
  for (const [name, value] of Object.entries(overrides ?? {})) {
    if (isHex(value)) tokens[name] = expand(value);
  }
  return { ...theme, tokens };
}

/** Turn a colour param (hex or token) into hex. Unknown values fall back to `muted`. */
export function resolveColor(value: unknown, theme: Theme): string {
  if (isHex(value)) return expand(value);
  if (typeof value === "string" && theme.tokens[value]) return theme.tokens[value];
  return theme.tokens.muted ?? "#888888";
}

export function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(expand(a).slice(1), 16);
  const pb = parseInt(expand(b).slice(1), 16);
  const k = Math.min(1, Math.max(0, t));
  const channel = (shift: number) =>
    Math.round(((pa >> shift) & 255) * (1 - k) + ((pb >> shift) & 255) * k);
  return `#${((channel(16) << 16) | (channel(8) << 8) | channel(0)).toString(16).padStart(6, "0")}`;
}
