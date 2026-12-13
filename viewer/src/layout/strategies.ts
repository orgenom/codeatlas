// The built-in strategies. All use the shared engine and differ only in which
// arrangement each hint maps to, whether things float or stand, and how links
// are routed between them.
import { grid, ring, row, rows } from "./arrangements";
import { runLayout } from "./engine";
import "./routing";
import { strategies } from "./types";

// The factory layout registers itself (factory/index.ts).
import "../factory";

// The Constellation layout registers itself (constellation/index.ts).
import "../constellation";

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
