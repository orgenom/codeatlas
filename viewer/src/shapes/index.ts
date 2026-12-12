// Everything a builder or a plugin needs from the shapes folder.
import "./core";
import { surfaces, type Finish } from "./surfaces";
import type { Theme } from "../style/themes";
import type { BuildContext } from "./types";

export { animations } from "./animations";
export { dispose } from "./kit";
export { surfaces } from "./surfaces";
export * from "./types";

export function buildContext(theme: Theme, mode: "space" | "ground"): BuildContext {
  return {
    theme,
    mode,
    finish: (surface, color, opacity, emphasis = 0): Finish =>
      surfaces.getOr(surface, "solid")({ color, opacity, emphasis, theme }),
  };
}
