import { installPack } from "./pack";
import { App } from "./app";
import { detectHost } from "./host";
import { loadPlugins } from "./plugin";
import "./ui/style.css";
import { mountEmbed } from "./ui/embed";
import { mountPageTheme } from "./ui/pageTheme";
import { knobs } from "./knobs";

// A one-file site carries its files inside the page: answer fetches from them first.
installPack();
const root = document.getElementById("app")!;
// `?embed=1`: the map alone, for a frame on another page (ui/embed.ts).
mountEmbed(root);
// `?ui=<stylesheet>`: the page that frames or links here dresses the UI in its own look (ui/pageTheme.ts).
const themed = mountPageTheme();
const host = await detectHost();
// Plugins register before anything is drawn, so their shapes and layouts are available from the first frame.
const failures = await loadPlugins(host.plugins);
await themed;
// `?tune={"<knobs>":{"<field>":value}}`: start with knob values set, for the smart tuner's pictures and live view
// (scripts/smart-tuner). A bad value is ignored.
try {
  const tune = new URLSearchParams(location.search).get("tune");
  if (tune) {
    for (const [name, fields] of Object.entries(JSON.parse(tune) as Record<string, Record<string, unknown>>)) {
      const set = knobs.get(name);
      if (set) Object.assign(set, fields);
    }
  }
} catch {
  // Left as shipped.
}
const app = new App(root, host);
(window as unknown as { codeatlas: App }).codeatlas = app;
await app.start(failures);
