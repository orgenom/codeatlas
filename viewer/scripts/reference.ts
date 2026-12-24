// Renders docs/viewer-reference.md from the viewer's live registries, so the
// reference cannot drift from the code. `scripts/docs.mjs` loads this through
// Vite (the same way the app is built) and writes or checks the file.
//
// Importing the app and the plugin API runs every registration the app runs
// at start-up, before anything is drawn, so what is listed here is exactly what
// a reader and a plugin see.
import "../src/app";
import "../src/plugin";
import { strategies } from "../src/layout/types";
import { routers } from "../src/layout/routing";
import { cameras } from "../src/scene/cameras";
import { animations } from "../src/shapes/animations";
import { surfaces } from "../src/shapes/surfaces";
import { shapes } from "../src/shapes/types";
import { scales } from "../src/style/scales";
import { skins } from "../src/style/skins";
import { themes } from "../src/style/themes";
import { barTrays, findAnswers } from "../src/ui/answers";
import { describers } from "../src/ui/describe";
import { panelSections } from "../src/ui/panel";
import { settings } from "../src/ui/settings";
import { clocks } from "../src/time/clock";
import { facets } from "../src/view/facets";
import { lookFeeds } from "../src/view/feeds";
import { layers } from "../src/view/layers";
import { DEFAULT_SHOW, initialState } from "../src/view/state";
import core from "../src/vocab/core.vocab.json";
import type { VocabBundle } from "../src/vocab/vocab";

const cell = (text: unknown): string =>
  String(text ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\s*\n\s*/g, " ")
    .trim();
const code = (name: string): string => `\`${name}\``;
const yes = (flag: unknown): string => (flag ? "yes" : "");

function table(head: string[], rows: unknown[][]): string[] {
  return [
    `| ${head.join(" | ")} |`,
    `|${head.map(() => "---").join("|")}|`,
    ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
    "",
  ];
}

function section(title: string, intro: string, body: string[]): string[] {
  return [`## ${title}`, "", intro, "", ...body];
}

export function renderReference(): string {
  const defaults = initialState();
  const vocabShapes = (core as unknown as VocabBundle).packs.core?.shapes ?? {};
  const usedBy = (field: "skin" | "routing") => (name: string) =>
    strategies
      .entries()
      .filter(([, s]) => (s[field] ?? (field === "routing" ? "direct" : undefined)) === name)
      .map(([n]) => code(n))
      .join(", ");
  const skinUsers = usedBy("skin");
  const routerUsers = usedBy("routing");

  const out: string[] = [
    "# Viewer reference",
    "",
    "Generated from the viewer's live registries by `npm run docs` in `viewer/`. Do not edit by hand: `npm run docs:check` fails when it is stale.",
    "Every table is one registry, listed in registration order, and a plugin adds to each the same way the core does (see [Extending](extending.md#the-viewer)).",
    "What each part stands for on the map is in [Layouts](layouts.md), and how the viewer is built in [Viewer internals](viewer-internals.md).",
    "",
  ];

  out.push(
    ...section(
      "Layout strategies",
      "`strategies` in `src/layout/types.ts`. Chosen under Settings, or by `layout.strategy` in the atlas.",
      table(
        ["Name", "Label", "Default", "Mode", "Routing", "Skin", "What it does"],
        strategies.entries().map(([name, s]) => [
          code(name),
          s.label,
          yes(name === defaults.strategy),
          s.mode,
          code(s.routing ?? "direct"),
          s.skin ? code(s.skin) : "",
          s.description,
        ]),
      ),
    ),
    ...section(
      "Camera schemes",
      "`cameras` in `src/scene/cameras.ts`. What the mouse and keys do.",
      table(
        ["Name", "Label", "Default", "What it does", "Controls"],
        cameras.entries().map(([name, c]) => [
          code(name),
          c.label,
          yes(name === defaults.camera),
          c.description,
          c.help.join("; "),
        ]),
      ),
    ),
    ...section(
      "Themes",
      "`themes` in `src/style/themes.ts`. An atlas's `theme.tokens` override a theme's colours.",
      table(
        ["Name", "Label", "Default", "Dark"],
        themes.entries().map(([name, t]) => [code(name), t.label, yes(name === defaults.theme), yes(t.dark)]),
      ),
    ),
    ...section(
      "Skins",
      "`skins` in `src/style/skins.ts`. A layout's own way of drawing things, applied after the atlas's style rules.",
      table(
        ["Name", "Used by", "Restyles"],
        skins.entries().map(([name, s]) => [
          code(name),
          skinUsers(name),
          [s.entity && "entities", s.edge && "links", s.group && "groups"].filter(Boolean).join(", "),
        ]),
      ),
    ),
    ...section(
      "Layers",
      "`layers` in `src/view/layers.ts`. Things drawn over the map. **Always** layers have no switch; the others are switched under Show, and the address bar remembers the choice.",
      table(
        ["Name", "Label", "Default", "Draws in the scene", "What it shows"],
        layers.entries().map(([name, l]) => [
          code(name),
          l.label,
          name.startsWith("+") ? "always" : DEFAULT_SHOW.includes(name) ? "on" : "off",
          l.compose ? "yes" : "no, beside it",
          l.meaning,
        ]),
      ),
    ),
    ...section(
      "Facets",
      "`facets` in `src/view/facets.ts`. Facts about an entity that can drive colour, height and base, and that the filter can ask about. Every metric in an atlas is a facet too, named after the metric.",
      table(
        ["Name", "Label", "Kind", "Unit", "Meaning"],
        facets.entries().map(([name, f]) => [code(name), f.label, f.kind, f.unit ?? "", f.meaning ?? ""]),
      ),
    ),
    ...section(
      "Panel sections",
      "`panelSections` in `src/ui/panel.ts`. The detail panel shows them in this order, each only when it has something to say about the selection.",
      table(
        ["Order", "Name"],
        panelSections.names().map((name, i) => [i + 1, code(name)]),
      ),
    ),
    ...section(
      "Settings",
      "`settings` in `src/ui/settings.ts`. One control each in the settings panel, bound to a view-state key. Choices that come from another registry follow it.",
      table(
        ["Name", "Label", "View state", "Default", "Choices"],
        settings.entries().map(([name, s]) => [
          code(name),
          s.label,
          code(String(s.key)),
          code(String(defaults[s.key] as unknown)),
          s
            .options()
            .map((o) => code(String(o.value)))
            .join(", "),
        ]),
      ),
    ),
    ...section(
      "Clocks",
      "`clocks` in `src/time/clock.ts`. The kinds of time the time strip can wind the map back through. The strip offers each one the atlas has data for.",
      table(
        ["Name", "Label", "What moving it does"],
        clocks.entries().map(([name, c]) => [code(name), c.label, c.meaning]),
      ),
    ),
    ...section(
      "Look feeds",
      "`lookFeeds` in `src/view/feeds.ts`. Data that changes while the map is open, setting the params of shapes already drawn. Each runs after the style rules, the facets and the skin, once per entity per frame, in this order.",
      table(
        ["Name"],
        lookFeeds.entries().map(([name]) => [code(name)]),
      ),
    ),
    ...section(
      "Find answers",
      "`findAnswers` in `src/ui/answers.ts`. Text typed into Find that is not a name or a filter, answered above the names that match. The first one that claims the text answers it.",
      table(
        ["Name"],
        findAnswers.entries().map(([name]) => [code(name)]),
      ),
    ),
    ...section(
      "Bar trays",
      "`barTrays` in `src/ui/answers.ts`. Buttons in the bottom bar, after Stories, that open a tray of their own. Each shows only when it has something for this atlas.",
      table(
        ["Name", "Title"],
        barTrays.entries().map(([name, t]) => [code(name), t.title]),
      ),
    ),
    ...section(
      "Shapes",
      "`shapes` in `src/shapes/types.ts`. Builders for the vocabulary's shapes, and the parts a skin swaps in. Params are in the [vocabulary reference](vocabulary.md).",
      table(
        ["Name", "Category", "In the vocabulary", "Meaning"],
        shapes.entries().map(([name, s]) => {
          const def = vocabShapes[name];
          return [code(name), s.category, def ? "core" : "no, drawn by a skin", def?.meaning ?? ""];
        }),
      ),
    ),
    ...section(
      "Describers",
      "`describers` in `src/ui/describe.ts`. What each kind of drawn part says and does, keyed by the type and part of its `DataRef`. Every part the scene can pick has one, since nothing drawn is inert, and every one gives a card and a click.",
      table(
        ["Part", "Double click", "Right-click menu"],
        describers.entries().map(([name, d]) => [code(name), yes(d.open), yes(d.actions)]),
      ),
    ),
    ...section(
      "Other registries",
      "The smaller registries a shape, layout or plugin draws on.",
      table(
        ["Registry", "Where", "Entries"],
        [
          ["Routers (how links are routed)", "`src/layout/routing.ts`", routers.names().map((n) => `${code(n)}${routerUsers(n) ? ` (${routerUsers(n)})` : ""}`).join(", ")],
          ["Scales (metric to param)", "`src/style/scales.ts`", scales.names().map(code).join(", ")],
          ["Surfaces (materials)", "`src/shapes/surfaces.ts`", surfaces.names().map(code).join(", ")],
          ["Animations", "`src/shapes/animations.ts`", animations.names().map(code).join(", ")],
        ],
      ),
    ),
  );
  return out.join("\n").replace(/\n+$/, "\n");
}
