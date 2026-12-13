// Where each browser keeps its graphics acceleration switch. One entry per
// browser: add a browser by adding an entry. The first whose `match` holds is
// the reader's own browser; the rest are offered under "Another browser".
//
// Checked December 2026 against each browser's help pages. Chromium browsers
// renamed the switch from "hardware" to "graphics" acceleration, so the step
// names both. A browser's settings address cannot be opened by a page, only
// typed or pasted into the address bar, which is why it is offered to copy.

export interface BrowserGuide {
  id: string;
  name: string;
  /** Whether this is the browser being used. `brands` are the names a Chromium browser gives (navigator.userAgentData). */
  match(userAgent: string, brands: string[]): boolean;
  /** The settings page to paste into the address bar, where the browser has one. */
  address?: string;
  /** What to do, in order. Short: each is one line in the notice. */
  steps: string[];
  /** Where the browser says what it is drawing with, for when the switch is already on. */
  report?: string;
}

const SWITCH = 'Turn on "Use graphics acceleration when available" (or "hardware acceleration")';
const has = (brands: string[], name: string) => brands.some((b) => b.toLowerCase().includes(name));

export const GUIDES: BrowserGuide[] = [
  {
    id: "edge",
    name: "Edge",
    match: (ua, brands) => has(brands, "edge") || /\bEdg\//.test(ua),
    address: "edge://settings/system",
    steps: ["Open Settings, then System and performance", SWITCH, "Press Restart"],
    report: "edge://gpu",
  },
  {
    id: "opera",
    name: "Opera",
    match: (ua, brands) => has(brands, "opera") || /\bOPR\//.test(ua),
    address: "opera://settings/system",
    steps: ["Open Settings, then Advanced, then Browser, and find System", SWITCH, "Press Relaunch"],
    report: "opera://gpu",
  },
  {
    id: "vivaldi",
    name: "Vivaldi",
    match: (ua, brands) => has(brands, "vivaldi") || /Vivaldi/.test(ua),
    steps: ["Open Settings, then Performance", 'Turn on "Use Hardware Acceleration When Available"', "Restart Vivaldi"],
    report: "vivaldi://gpu",
  },
  {
    id: "brave",
    name: "Brave",
    match: (_ua, brands) => has(brands, "brave"),
    address: "brave://settings/system",
    steps: ["Open Settings, then System", SWITCH, "Press Relaunch"],
    report: "brave://gpu",
  },
  {
    id: "firefox",
    name: "Firefox",
    match: (ua) => /Firefox\//.test(ua),
    address: "about:preferences#general",
    steps: ["Open Settings, then General, and scroll to Performance", 'Untick "Use recommended performance settings"', 'Tick "Use hardware acceleration when available"', "Restart Firefox"],
    report: "about:support",
  },
  {
    id: "safari",
    name: "Safari",
    match: (ua) => /Safari\//.test(ua) && !/Chrom(e|ium)\//.test(ua),
    steps: ["Safari has no switch for this: it always uses the graphics card", "Update macOS, or try another browser"],
  },
  {
    // Last: every Chromium browser says "Chrome" too, so the named ones are asked first.
    id: "chrome",
    name: "Chrome",
    match: (ua, brands) => has(brands, "chrome") || has(brands, "chromium") || /Chrom(e|ium)\//.test(ua),
    address: "chrome://settings/system",
    steps: ["Open Settings, then System", SWITCH, "Press Relaunch"],
    report: "chrome://gpu",
  },
];

/** The guide for the browser in use, or null when it is none of the ones known. */
export function guideFor(userAgent: string, brands: string[] = []): BrowserGuide | null {
  return GUIDES.find((g) => g.match(userAgent, brands)) ?? null;
}
