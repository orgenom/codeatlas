# Embed a map

A published map can stand in a frame on another page. Make one with `codeatlas publish FILE --out site/` ([which form to choose](team.md#sharing-the-map)), host the folder, and point a frame at it:

```html
<iframe src="/map/?embed=1" title="How the system fits together" style="width:100%;height:600px;border:0"></iframe>
```

## Address options

| Option | Does |
|---|---|
| `embed=1` | The map alone, with no bottom bar. The depth control stands in the top left corner and the layout switch in the top right. Dragging, zooming, cards and details still work. |
| `full=0` | Leaves out the **Full screen ↗** link. |
| `layout=circuit` | Opens in that layout: `circuit`, `factory` or one a plugin adds. It is not saved. |
| `reveal=1` | Opens on the closed system and unfolds it in about 3 seconds. Any press ends it. It is skipped when the link already points somewhere, or the reader asked for reduced motion. |
| `ui=<stylesheet>` | Dresses the panels, cards and buttons in [your page's look](#your-pages-look). |
| `stories=page` | Your page draws the stories, and the map plays them. See [Talk to the frame](#talk-to-the-frame). |
| `corner=page` | Your page draws the depth control and layout switch. |
| `site=<address>` | Reads `site.json` from that address, on the same origin, so one copy of the viewer can open many published maps. |
| `graphics-notice=off` | Hides the warning about drawing without the graphics card. |

To point the frame somewhere, change its hash: `#flow=<id>@0&play=1` plays a flow, and `#sel=entity:<id>` selects a part. The viewer writes the same hash as you move around, so you can copy one from its address bar.

## On a phone

In a frame under 600 px wide, the two controls fold behind one **View ▾** button, and details rise from the foot as a sheet. On any touch screen, one finger scrolls your page and two fingers move the map.

## Your page's look

`?ui=/static/my-look.css` adds your stylesheet after the viewer's own. It must be on the viewer's own origin. These are the values to set:

| Token | Set on | What it is | Default |
|---|---|---|---|
| `--ui-font` | `:root` | Body text | the system's font |
| `--ui-mono` | `:root` | Numbers, commands, code | the system's monospace |
| `--ui-display` | `:root` | The name on a panel or card | `--ui-font` |
| `--ui-label-font`, `--ui-label-case`, `--ui-label-spacing` | `:root` | Small labels | body text, as written |
| `--ui-round` | `:root` | Every corner's rounding is multiplied by this. `0` squares them. | `1` |
| `--ui-shadow` | `:root` | The shadow under cards, panels and menus | soft and dark |
| `--ui-ink`, `--ui-muted` | `#app` | Text, and quiet text | the theme's |
| `--ui-panel`, `--ui-border` | `#app` | A surface's fill and edge | the theme's |
| `--ui-accent`, `--ui-accent-ink` | `#app` | Links, focus and filled buttons, and text on them | the theme's |
| `--ui-bg` | `#app` | Behind surfaces | the theme's |

Write the `#app` ones under `html.ui-page-theme #app { ... }`, so that they win over the atlas's theme. The frame is a separate document, so declare web fonts in the sheet again. You can restyle anything else with rules that start with `html.ui-page-theme`, but class names can change between versions. The map itself does not read these values.

## Talk to the frame

With `stories=page`, your page lists the stories and drives them with `postMessage`. The frame listens only to the page that holds it.

```js
const map = document.querySelector("iframe").contentWindow;
addEventListener("message", (e) => {
  if (e.source !== map || e.data?.source !== "codeatlas") return;
  if (e.data.type === "stories") map.postMessage({ target: "codeatlas", type: "open", story: e.data.stories[0].id, play: true }, "*");
});
```

Messages to the frame carry `target: "codeatlas"` and one of these:

| `type` | With | Does |
|---|---|---|
| `open` | `story`, and optionally `chapter`, `play` | Opens a story, at a chapter (from 0), playing. |
| `play`, `pause`, `next`, `back`, `close` | | What the viewer's own buttons do. |
| `chapter` | `chapter` | Plays one chapter. -1 shows the whole route. |
| `tell` | `how` | Tells stories as `"scenes"` (the default) or `"stops"`. |
| `pace` | `pace` | Sets how many seconds stages last: any of `title`, `trace`, `establish`, `travel`, `read`, `end`, `ask`, `overview`, `uncover`, and `why`, which is a share of the reading time. |
| `depth` | `level` | Opens the map to a level, from 0. |
| `layout` | `layout` | Switches to a layout named in `view`. |

Messages from the frame carry `source: "codeatlas"`:

| `type` | With | Sent |
|---|---|---|
| `stories` | `stories` (each `{id, name, summary, actor}`), `pace`, `software` | Once the map is up. `software` is true when it draws without the graphics card. |
| `story` | `story`, `chapters`, `chapter`, `stop`, `stops`, `caption`, `told`, `playing`, `seconds`, `reason`, `fork`, `ask` | After every change. `story` is null when it closes, and `chapter` is -1 on the whole route. |
| `view` | `levels` (each `{label, count}`), `level`, `layouts` (each `{name, label}`), `layout` | When the map opens or changes layout. |

In a `story` message:

- `chapters` are `{label, kind, pass, stops}`. Told as scenes, each chapter is a scene and `caption` is its sentence, and playing stops at the end of each scene until `next`.
- The last three are set only when told as stops. `reason` is why the story came to this stop: `{to, from, text, written}`. `fork` is a decision: `{ways, taken, waiting}`, each way `{when, what, why, chapters}`. `ask` is set while it waits before a step that does not always happen: `{to, why, when}`.
