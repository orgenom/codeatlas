import { installPack } from "./pack";
import { App } from "./app";
import { detectHost } from "./host";
import { loadPlugins } from "./plugin";
import "./ui/style.css";

// A one-file site carries its files inside the page: answer fetches from them first.
installPack();
const root = document.getElementById("app")!;
const host = await detectHost();
// Plugins register before anything is drawn, so their shapes and layouts are available from the first frame.
const failures = await loadPlugins(host.plugins);
const app = new App(root, host);
(window as unknown as { codeatlas: App }).codeatlas = app;
await app.start(failures);
