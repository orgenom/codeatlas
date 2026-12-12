// Settings: each is one control in the settings panel, bound to a view state
// key. A registry entry, so a plugin's layout or theme shows up without any
// change here, and a plugin can add a setting of its own.
import { strategies } from "../layout/types";
import { Registry } from "../registry";
import { cameras } from "../scene/cameras";
import { themes } from "../style/themes";
import type { ViewState } from "../view/state";

export interface Setting {
  label: string;
  /** The view state key this setting reads and writes. */
  key: keyof ViewState;
  /** Choices, read when the panel opens so late registrations appear. */
  options(): { value: string | boolean; label: string; hint?: string }[];
  /** Short lines shown under the control for the current choice, such as what each mouse button does. */
  notes?(current: unknown): string[];
}

export const settings = new Registry<Setting>("setting");

settings.register("layout", {
  label: "Layout",
  key: "strategy",
  options: () => strategies.entries().map(([value, s]) => ({ value, label: s.label, hint: s.description })),
});
settings.register("camera", {
  label: "Camera",
  key: "camera",
  options: () => cameras.entries().map(([value, c]) => ({ value, label: c.label, hint: c.description })),
  notes: (current) => cameras.getOr(String(current), "free").help,
});
settings.register("theme", {
  label: "Theme",
  key: "theme",
  options: () => themes.entries().map(([value, t]) => ({ value, label: t.label })),
});
settings.register("labels", {
  label: "Name pins",
  key: "labels",
  options: () => [
    { value: "off", label: "Off", hint: "Only what you hover or select." },
    { value: "few", label: "Few", hint: "Landmarks and whatever is in focus." },
    { value: "more", label: "More", hint: "Most things, up to a limit." },
  ],
});
settings.register("edges", {
  label: "Links",
  key: "edges",
  options: () => [
    { value: "all", label: "All" },
    { value: "focus", label: "Focus only", hint: "Only links of what is selected or playing." },
  ],
});
settings.register("motion", {
  label: "Motion",
  key: "motion",
  options: () => [
    { value: true, label: "On" },
    { value: false, label: "Reduced", hint: "No easing, pulsing or flowing." },
  ],
});
settings.register("quality", {
  label: "Sharpness",
  key: "quality",
  options: () => [
    { value: "auto", label: "Auto", hint: "Sharp, but gives up resolution if the scene moves slowly." },
    { value: "sharp", label: "Sharp", hint: "Full resolution always." },
    { value: "fast", label: "Fast", hint: "Lower resolution, for a slow graphics card." },
  ],
});
settings.register("stats", {
  label: "Frame rate",
  key: "stats",
  options: () => [
    { value: false, label: "Hide" },
    { value: true, label: "Show", hint: "Frames a second, cost per frame and draw calls, in the corner." },
  ],
});
