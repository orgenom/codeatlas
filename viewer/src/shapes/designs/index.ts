// How the special parts and the far stand-ins look. The registry is on the plugin API (`viewer.designs`).
import "./far";
import "./special";

export type { Design, Kit, Palette } from "./kit";
export { designs, drawDesign, specialPart, withFar, type PartDesign } from "./registry";
