# Smart tuner

A static page for picking between the options of the viewer's tuner rows (`viewer/src/tuner/rows.ts`): every
option of a row is drawn once, in a headless browser, in each situation the plan lists, and the page shows them as
film strips with a compare grid, hold-to-flip, a wipe, a diff, a pin tray and a live 3D view of the same atlas.
Settings that draw the same picture in a situation are tagged and left out of it (a frame fingerprint,
`viewer/src/view/signature.ts`, decides without drawing).

Everything below runs from `viewer/`.

1. Export the rows: `npx vite-node scripts/smart-tuner/rows-export.ts <out>/rows.json`.
2. Build the viewer: `npx vite build --outDir <dist>`. The capture and the live view set knobs with
   `?tune={"<knobs>":{"<field>":value}}` (viewer/src/main.ts).
3. Draw: `node scripts/smart-tuner/capture.mjs scripts/smart-tuner/plan.json <out>/rows.json <out> --viewer <dist> --jobs 3 [--only row.id,...]`.
   It starts `uv run codeatlas view` per atlas from the repo root. Pictures are cached in `<out>/cache.json` by
   everything that drew them (atlas, viewer build, situation, every knob value), so a re-run draws only what changed.
4. Pack: `python3 scripts/smart-tuner/pack.py <out> <page>` writes `manifest.json`, one sprite per row and the full
   pictures; copy `page/index.html` beside them. For the live view, put a static site of each atlas in
   `<page>/live/<atlas>/` (`uv run codeatlas publish <atlas> --out ...`, built from the same `<dist>`).
5. Check before sharing: `node scripts/smart-tuner/pagecheck.mjs <url>` (desktop and phone pictures),
   `node scripts/smart-tuner/walk.mjs <url>` (every setting, situation and option; reports anything that does not
   show) and `node scripts/smart-tuner/fly2check.mjs <url>` (live 3D keeps the camera when an option changes).
   Pictures go to `$OUT` or the system temp folder.

## plan.json

- `viewport`: picture size. `atlases`: a key per atlas, its path from the plan.
- `situations`: `layout`, `level` (how deep it opens), `viewport`, `tune` (knobs set for that situation),
  `focus`/`rowFocus` + `room` (a close-up on one part, or on the part a row names in `focus[layout]`, by shape
  name), `only: true` (drawn only for rows that list it in `extra`).
- `sections` of rows: `id` is `<knobs>.<field>`; `values` overrides the options, `sits` limits the situations,
  `extra` adds `only` situations, `reload: true` for a knob read only at load, `why` a note shown under the row,
  `noProbe: true` to always draw (a knob whose change the frame fingerprint cannot see).

`atlases/` holds the small labs: one of each special part (`lab`), one of each family part (`family-lab`) and four
repositories on one system (`system`, the only map with a chassis of boards).

Picks made on the page are kept in the browser (`localStorage`) and copied out with "Copy picks"; they go into the
objects the rows name (`file`, `constName`). Then the round is settled: the designs nobody picked leave the viewer with
their rows, and with their rows here. `tests/tuner.test.ts` fails when this plan names a row that is gone.
