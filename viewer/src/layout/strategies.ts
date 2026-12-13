// The built-in strategies. All use the shared engine and differ only in which
// arrangement each hint maps to, whether things float or stand, and how links
// are routed between them.
import { cloud, grid, ring, row, rows, stack } from "./arrangements";
import { runLayout } from "./engine";
import { line } from "./line";
import "./routing";
import "../style/factorySkin";
import { strategies } from "./types";

strategies.register("factory", {
  label: "Factory",
  description: "A production line. Work enters on the left and moves right, station to station, on belts.",
  mode: "ground",
  viewFrom: [-0.25, 0.75, 1],
  routing: "conveyor",
  floor: true,
  // A closed container is a glass hall over a model of what is inside (style/factorySkin.ts).
  skin: "factory",
  layout: (input) =>
    runLayout(input, {
      mode: "ground",
      // Everything becomes a line unless the atlas gave an order of its own:
      // `row` and `layers` are already sequences, so they run down the line
      // as listed. `ring`, `grid` and `free` say nothing about order.
      arrangements: { grid: line, free: line, ring: line, line, row, layers: row },
      fallback: "line",
      rootArrangement: "line",
      gap: 0.7,
    }),
});

strategies.register("constellation", {
  label: "Constellation",
  description: "A floating 3D space. Each container is a small cloud of the things inside it.",
  mode: "space",
  viewFrom: [0.55, 0.35, 1],
  layout: (input) =>
    runLayout(input, {
      mode: "space",
      // `grid` and `free` carry no meaning of their own, so the cloud decides.
      // `layers` runs front to back, one sheet behind the next. Stacking them
      // vertically would add every height together, and heights carry a metric.
      arrangements: { grid: cloud, free: cloud, cloud, row, ring, layers: rows, stack },
      fallback: "cloud",
      rootArrangement: "cloud",
      gap: 0.5,
    }),
});

strategies.register("districts", {
  label: "Districts",
  description: "A ground plane, like a city. Containers are plates and code stands on them.",
  mode: "ground",
  viewFrom: [0.6, 0.8, 1],
  layout: (input) =>
    runLayout(input, {
      mode: "ground",
      arrangements: { grid, free: grid, row, ring, layers: rows },
      fallback: "grid",
      rootArrangement: "grid",
      gap: 0.6,
    }),
});

// The circuit layout registers itself. It is imported here so every entry point that has layouts has it.
import "../circuit";
