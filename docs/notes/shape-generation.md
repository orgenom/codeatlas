# Step 4 spike: generative models for the shape library

Inventory item 12: *generate shape variants offline and judge them in the gallery, outside the runtime, until they prove themselves.*

Written 2026-12-12 on branch `work/step4`. This is a spike: the pipeline works and is tested, the variants are real, and nothing in the runtime changed.

## In short

- **Pick for now: a model writes the shape code.** The model writes parametric three.js builders and `shape.json` definitions straight into a staging pack. This is the only route that gives what CodeAtlas needs: params bound to data, a few hundred triangles, parts that can be picked, the theme's materials, an MIT-clean result and the same output every time. It also ran here: the seven variants below were written that way in this session.
- **Mesh generators (text or image to 3D) do not fit the runtime, and fit poorly as a design aid.** They give one frozen mesh, with no params and no parts to bind data to. A mesh costs thousands to hundreds of thousands of triangles. Their licences run from MIT to "not in the EU, UK or South Korea", and most need a GPU with 24 GB. In this container the model weights cannot be reached at all (Hugging Face is blocked and there is no GPU), so I did not run one.
- **Image models are useful only for concept art**, to agree on a look before code is written. The Apache-2.0 ones (FLUX.2 klein 4B, Qwen-Image, Z-Image) are licence-clean. They produce no geometry.
- **SDF and procedural meshing work on a CPU, but as a design tool, not at runtime.** I tried it once: a grooved drum meshed from a signed distance field. A clean result is about 159,000 triangles and takes 5.7 s. Cut down to 2,000 or 600 triangles it looks lumpy, and it loses its params. The hand-written lathe builder draws the same idea cleanly in 576 to 1,088 triangles and stays parametric.
- **Recommendation: no generation at runtime.** Generation belongs offline, as proposals that a person promotes. The last section gives the conditions under which that should be reconsidered.

## 1. Research

Web search worked in this session. Facts below come from the sources listed at the end. Where I give a judgement rather than a sourced fact, I say so.

### What CodeAtlas needs from a shape

Six requirements, taken from the codebase:

1. **Parametric.** Params come from `shape.json` and may be bound to data (`drum.bands` = schemas, `gate.lanes` = resource groups).
2. **Light.** Hundreds of shapes are on screen at once.
3. **Pickable, with DataRefs.** Every mesh must answer for an atlas thing ("nothing drawn is inert", enforced by `tests/interactive.test.ts`).
4. **Themable.** Materials come from `ctx.finish`, so surfaces, glass focus and both themes reach every part.
5. **Licence-clean** for an MIT project.
6. **Reproducible.** The same atlas draws the same picture.

### (a) Text or image to 3D mesh

| Option (late 2026) | Local or hosted | Licence | Output | Speed and hardware |
|---|---|---|---|---|
| TRELLIS.2 (Microsoft, Dec 2025) | Open weights | MIT (its dependencies are licensed separately) | GLB with PBR maps | 3 to 60 s on an H100; needs about 24 GB of GPU memory |
| Pixal3D (built on TRELLIS.2, 2026) | Open code | MIT | Mesh from an image | GPU |
| Hunyuan3D 2.1 (Tencent) | Open weights | Tencent Hunyuan Community License: does not apply in the EU, UK or South Korea | Mesh plus PBR; about 500k faces by default | About 2 min; 10 to 29 GB of GPU memory |
| Hi3DGen / Hi3D | Open weights | MIT / its own "Hi3D Open License" | Mesh, no texture | 12 to 24 GB of GPU memory |
| TripoSR | Open weights | MIT | NeRF turned into a mesh at about 256³ | Under 1 s on an A100; 6 to 8 GB |
| Stable Fast 3D | Open weights | Stability Community License (free below $1M revenue) | UV-unwrapped mesh | About 0.5 s; about 6 GB |
| SAM 3D Objects (Meta) | Open weights | Custom SAM licence | Mesh or Gaussians | GPU |
| Meshy 6 and 7, Tripo P1 and P2, Rodin Gen-2.5, Seed3D | Hosted only | Commercial terms that depend on the plan | GLB, FBX and others; retopology and rigging | Seconds to 30 min, paid per generation |
| OmniPart, PartCrafter (research) | Code released | Not checked | Mesh split into parts | GPU |

How they fare against the six requirements (my judgement):

- **None of them is parametric.** A generated mesh is one fixed object. You cannot bind `bands` to a schema count without generating a new mesh.
- **None of them is light.** Typical output is 10k to 500k triangles. Remeshing services can bring that down, at the cost of more tooling.
- **Parts.** Only the part-aware research models produce parts at all, and the parts they choose are not the ones CodeAtlas means (a crate per flow step, a band per schema).
- **Themes.** They bake in their own textures, which fight both themes.
- **Licences.** Only the MIT-licensed ones (TRELLIS.2, TripoSR, Hi3DGen) are clean. Hunyuan3D's territory clause alone rules it out for an MIT project with users in the EU and UK.
- **Reproducibility.** That needs pinned weights, a pinned seed and a pinned GPU stack.

### (b) Image generation for concept art

Apache-2.0 open weights: FLUX.2 klein 4B (the other FLUX.2 checkpoints are non-commercial), Qwen-Image and its edit and layered variants, and Z-Image. Hosted models (Qwen-Image 2.0 and others) are API-only.

They are good for a mood board of materials and silhouettes ("a datastore as stacked platters, flat-shaded, two-tone") that a person or a code-writing model then turns into a builder. They produce no geometry. An image only reaches the repository if someone deliberately commits it as reference art, so licences matter only there.

### (c) A model writes the procedural code

A model writes `shape.json` and a three.js builder that uses the kit (`part`, `nodeFinish`, `halo`, lathe, extrude and merged geometry).

Evidence that this works in general: Parametric CAD Bench v3 (Nov 2026) has agents write editable FreeCAD models. The best system (Claude Code with Opus 5.5) scores 61% overall and 85% on reconstruction from drawings. Edit tasks are still hard: the best score is 44%. 30% of trials scored zero, mostly geometry that missed the target. Text2CAD-Bench and Text-to-CadQuery report similar results.

So a model writes usable parametric code often, and wrong code often enough that a person must look at every result. That is exactly what the gallery's proposals view is for.

Against the six requirements:

- **Parametric:** yes, the params are the code's inputs.
- **Light:** yes, the budget can be tested.
- **Pickable:** yes, the existing DataRef audit applies unchanged.
- **Themable:** yes, provided it uses `ctx.finish`. This can be tested, and the spike tests it.
- **Licence:** the code is the project's own.
- **Reproducible:** the code is the artifact. It is deterministic and reviewable in a diff.

### (d) SDF and procedural meshing

- **At runtime:** raymarching SDF shapes in a shader gives smooth blends cheaply per pixel. But it is a second rendering path with no meshes, so the scene's raycast picking, DataRefs, edge outlines and glass swap would all need rebuilding. It is a poor fit (my judgement).
- **Offline:** SDF to mesh through a level set (manifold3d, Apache-2.0) or marching cubes is CPU-friendly and deterministic. But at a quality worth looking at it produces dense meshes, and the result is static. See the experiment below.

The useful lesson is the reverse direction: SDF-style thinking (round, blend, cut grooves) is easy to write directly as lathe and extrude profiles, which is what `drum--grooved` does.

### Scores

1 is poor, 3 is good. Each row's total is out of 18.

| Route | Parametric | Light | Pickable | Themable | Licence | Reproducible | Runs here | Total |
|---|---|---|---|---|---|---|---|---|
| (a) Mesh generators, open weights | 1 | 1 | 1 | 1 | 2 | 2 | No (no GPU, Hugging Face blocked) | 8 |
| (a) Mesh generators, hosted | 1 | 1 | 1 | 1 | 1 | 1 | No (blocked, no keys) | 6 |
| (b) Image generation as concept art | n/a | n/a | n/a | n/a | 3 | 2 | No | design aid only |
| (c) Model-written builders | 3 | 3 | 3 | 3 | 3 | 3 | **Yes** | **18** |
| (d) SDF offline, then a mesh | 1 | 1 | 2 | 3 | 3 | 3 | Yes | 13 |
| (d) SDF raymarched at runtime | 2 | 2 | 1 | 2 | 3 | 3 | Yes | 13 |

## 2. What was built

```
proposals/                              the staging pack (never loaded by default)
  pack.json                             name "proposals"
  proposals.json                        one entry per proposal: replaces, title, status, rationale, provenance
  shapes/<shape>--<variant>.shape.json  the candidate definition (a normal ShapeDef, fallback = the shape it replaces)
  experiments/sdf_drum.py               the SDF experiment, runnable with `uv run --with ...`
src/codeatlas/proposals.py              check | export | promote, run with `python -m codeatlas.proposals`
viewer/src/proposals/
  registry.ts                           a separate Registry<NodeShape>("proposal"); not the runtime `shapes`
  index.ts                              one register line per builder (the same pattern as shapes/core/index.ts)
  builders/<id>.ts                      candidate builders in core style: promotion is a file move
  checks.ts                             triangles, draws, DataRef rule, bounds, theme-finish checks
  view.ts, proposals.css                the gallery's proposals view
  proposals.gen.json                    the pack exported for the gallery (freshness checked by pytest)
viewer/scripts/proposal-shots.mjs       screenshots and checks.json for every row
viewer/src/gallery.ts                   `?proposals` loads the view as its own chunk; a "Proposals" link in the head
```

### How the runtime stays clean

These are the facts that keep proposals out of anything the viewer draws for an atlas. Each is checked by a test.

- `load_registry()` never sees the pack. It is not under `src/codeatlas/packs`, so it is not in the wheel either.
- Candidate builders register in their own registry. No shape name contains `--`.
- `main.ts`, `app.ts`, `plugin.ts` and the shape indexes never mention proposals.
- `vite build` puts the proposals view in its own chunk (`view-*.js`, 28 kB), loaded only by `gallery.html?proposals`.

The folder is still a valid pack. `codeatlas view --pack proposals` would load its definitions, and without a builder each one falls back to the core shape it replaces.

### The proposals view

Open `gallery.html?proposals`. There is a "Proposals" link in the gallery head. There is one row per core shape that has candidates:

- **Controls.** The row's controls are on the left. They are the union of every card's params, and a param added by a candidate (`detail`, `arched`) is drawn in amber. They drive every card on the row at once.
- **Cards.** Today's builder comes first (dashed outline), then each candidate. Each card shows the dark theme above the light theme, at one camera distance for the whole row, so sizes compare honestly.
- **Badges** on each card:
  - triangles;
  - draws (meshes plus lines);
  - `DataRef` pass or fail: the scene's audit run under a tagged root, plus a check that nothing answers for a different ref;
  - `bounds` pass or fail: the solid parts fit `bounds()`, which layout trusts; decoration may spill;
  - `theme` pass or fail: every solid part's material came from `ctx.finish`, checked in both themes.
- **Pointing.** Pointing at a part shows the ref it would answer for.
- **Text.** Each card also shows its rationale and provenance (method, author, date).

### The seven variants

All seven were written by Claude Opus 5.5 in this session, as code (method `llm-code`).

| Proposal | Idea | Tris (default) | Tris (busy) | Draws | Checks |
|---|---|---|---|---|---|
| drum (today) | Cylinder plus a torus per band | 928 | 9,376 (12 bands) | 3 to 14 | **bounds fail** (the bands stick out 6%) |
| `drum--grooved` | One turned profile: grooves cut in, rounded lip | 576 | 3,392 | 2 | all pass |
| `drum--platters` | The stacked-disc database symbol, merged into one geometry | 616 | 3,696 | 2 | all pass |
| orb (today) | Smooth sphere plus fake latitude lines | 1,656 | 2,808 (ring) | 4 to 5 | pass |
| `orb--faceted` | Icosphere with real facet outlines; adds `detail` | 80 | 656 (ring) | 2 to 3 | all pass |
| `orb--cloud` | Merged puffs: somebody else's cloud | 1,080 | 1,656 (ring) | 1 to 2 | all pass |
| beacon (today) | Mast plus a glowing lamp | 1,072 | 1,072 | 4 | **theme fail** (makes its own materials) |
| `beacon--lighthouse` | Tower, gallery, lamp room, a turning beam (decoration) | 184 | 184 | 9 | all pass |
| `beacon--antenna` | Mast that sends out a fading ring per beat | 512 | 512 | 7 | all pass |
| gate (today) | Posts and a beam | 36 | 168 (12 lanes) | 6 to 28 | pass |
| `gate--portal` | A wall with N arched doorways, extruded once; adds `arched` | 88 | 924 | 2 | all pass |

The view found two problems in core shapes that the existing tests do not catch:

- **`drum` spills past its own bounds.** The band tori sit at `r × 1.01` plus their tube.
- **`beacon` creates its own `MeshBasicMaterial`.** Its lamp ignores surfaces and glass focus.

Both are worth fixing whether or not a proposal is promoted.

My own reading of the screenshots:

- `drum--platters` reads as "database" at a glance, best at `bands` of 3 or more. `drum--grooved` is close to it and cheaper.
- `gate--portal` is the clearest improvement.
- `orb--faceted` is a large saving in triangles for a modest change in look.
- `orb--cloud` reads well alone but loses its ring.
- The lighthouse beam is hard to read in a still image.

These are a person's calls to make in the gallery.

### Screenshots

These are in `viewer/shots/step4/`, which is gitignored. Regenerate them with `cd viewer && node scripts/proposal-shots.mjs`.

- `00-proposals-page.png`: the whole page.
- `01` to `08`: each row at its defaults, then with telling params:
  - drum with `bands=3`;
  - orb with `ring` on;
  - beacon at `height=2.6`;
  - gate with `lanes=3` and `width=3`.
- `checks.json`: every card's checks as last shown.
- `09-sdf-drum-159k-2000-600-tris.png`: the SDF experiment.

## 3. How to run it

```
uv run python -m codeatlas.proposals check     # validate the pack, manifest, compatibility and builders
uv run python -m codeatlas.proposals export    # refresh viewer/src/proposals/proposals.gen.json
cd viewer && npm run dev                        # open /gallery.html?proposals
npm test                                        # tests/proposals.test.ts runs every check at every param extreme
uv run pytest tests/test_proposals.py
```

### Adding a proposal

Whoever writes it, a model or a person:

1. Pick an id, `<shape>--<variant>`.
2. Write `proposals/shapes/<id>.shape.json`. Copy the core definition, set `name` to the id and `fallback` to the core shape, and add params only with defaults.
3. Add an entry to `proposals/proposals.json`: `title`, `status: candidate`, `rationale`, and `provenance` (method, author, date, brief).
4. Write `viewer/src/proposals/builders/<id>.ts`, exporting `builder`, and add one line in `viewer/src/proposals/index.ts`.
5. Run `export`, then the tests, then look at it in the gallery.

`check` refuses a candidate that would break existing atlases. Each of these fails it:

- a different category;
- a fallback other than the shape it replaces;
- dropping a param;
- changing a param's type;
- losing bindability;
- narrowing a range;
- dropping enum values;
- a new param without a default.

The vitest suite then fails any candidate that breaks the DataRef rule, its bounds or the theme finish, or that goes over the triangle budget (2,500 at defaults, 6,000 at the extremes), in either theme. It runs the defaults, every numeric param at its min and its max, every flag flipped, every surface, and full emphasis.

## 4. How to promote a variant

```
uv run python -m codeatlas.proposals promote drum--platters          # prints the plan
uv run python -m codeatlas.proposals promote drum--platters --apply  # writes the two files
```

`--apply` does two things:

- It rewrites `src/codeatlas/packs/core/shapes/drum.shape.json` from the candidate: `name` back to `drum`, the core `fallback` kept, `version` bumped, and the core file's key order kept so the diff is small.
- It writes `viewer/src/shapes/core/drum.ts` from the builder: the `// Proposal` line goes, imports change to `../kit` and `../types`, and `export const builder` becomes `export const drum`.

`shapes/core/index.ts` needs no change. Then the person:

1. Marks the proposal `promoted` in `proposals.json`, or deletes its three files.
2. Runs `cd viewer && npm run gen` and `uv run python -m codeatlas.proposals export`.
3. Runs `uv run pytest`, `npm test` and `npx tsc --noEmit`.
4. Looks once more in the gallery, then adds a CHANGELOG line.

A test runs `--apply` on a copy of the repository and checks what it writes.

## 5. The generator experiment

The brief asked for one attempt at a local mesh generator, capped at about 20 minutes.

- **Learned mesh models:** not possible here. The weights for TripoSR, TRELLIS.2 and the rest are on Hugging Face, which the proxy blocks (403), as it does the PyTorch wheel index. The container has 4 CPUs and no GPU. On a CPU, TripoSR is the only plausible candidate, at minutes per mesh (my estimate, not measured).
- **SDF to mesh on the CPU: done.** `proposals/experiments/sdf_drum.py` (manifold3d Apache-2.0, trimesh MIT, fast-simplification MIT) defines a rounded drum with three grooves as an SDF, meshes it, then decimates it:

| Edge length | Triangles | Time |
|---|---|---|
| 0.08 | 12,192 | 0.11 s |
| 0.04 | 40,240 | 0.78 s |
| 0.02 | 159,432 | 5.7 s |
| decimated to 2,000 | 2,000 | 0.2 s (lumpy) |
| decimated to 600 | 600 | 0.1 s (faceted and lumpy) |

The result is watertight and deterministic. But the clean version is 150 to 270 times heavier than the builder, the light versions look worse than the builder, and every value of `bands` would need its own mesh.

Verdict: SDF meshing is useful for sculpting a one-off reference to compare against, not for producing shapes.

## 6. Recommendation: does generation belong at runtime?

**No, not now.** Generation belongs in the development loop, as proposals, the way this spike runs it. At runtime it would cost on every requirement:

- **Accessibility.** It needs a GPU or a paid hosted API with keys. It cannot work offline, or in a static deployment with `plugins.json`.
- **Completeness.** It produces no params, so data binding, the meaning of `bands` and `lanes`, and fallbacks are all gone.
- **Efficiency.** It means seconds to minutes per shape, and 10 to 1,000 times the triangles.
- **Determinism.** The same atlas could draw differently on two machines.
- **Trust.** A model-written builder that runs at load time is model-written code executing in the viewer. Atlases are deliberately data and can never load code.

Conditions under which I would look at it again. All of them must hold:

1. Generation happens once, at authoring time, and its output is a **pack plus a builder** that goes through this same proposals pipeline, never a mesh made at view time.
2. Or, if meshes are ever allowed, they are an **optional decoration skin**:
   - generated offline and committed as GLB;
   - with a licence recorded per asset;
   - under a triangle budget;
   - outside the DataRef body, like `halo`;
   - with the parametric builder still drawing the pickable body.
3. A generator exists that is local, MIT or Apache-licensed, runs on a CPU in seconds, is deterministic from a seed, and produces **parts the builder can name**. Nothing in the late-2026 landscape meets that.

## 7. Next steps

1. **The maintainer judges the seven variants** in `gallery.html?proposals` and marks each `preferred` or `rejected` in `proposals.json`. Then promote one end to end (I would start with `gate--portal`) to prove the promote path on a real change.
2. **Fix the two core findings**:
   - draw `drum`'s bands inside its bounds, or widen `bounds`;
   - make `beacon`'s lamp take `ctx.finish`.
   Then consider moving the bounds and theme checks from `tests/proposals.test.ts` into `tests/interactive.test.ts` for every core shape.
3. **A plugin route for proposals.** Once plugin API v2 lands, let a plugin register candidates (for example for `neon:spire`) into the proposals registry, so third-party packs get the same workbench. The registry is already separate and exported. It needs only a `viewer.proposals` hook.
4. **Ask a model through a skill.** Add a short "propose a shape" instruction to the exploration skill: given a shape and a brief, write the shape file, the manifest entry and the builder; run `check`, `export` and `npm test`; and stop for a person to look.
5. **Per-part refs from builders.** A builder could mark sub-parts (`userData.part = { part: "rung", index }`) for the scene to turn into narrower refs. That needs a small SceneView hook, owned by the layout team.
6. **Concept art, only if wanted.** A FLUX.2 klein 4B or Qwen-Image prompt sheet for each shape, kept outside the repository, or committed only with its licence noted.

## Sources

- [AI 3D model generation in 2026: every major release, dated (Cinevva)](https://app.cinevva.com/guides/ai-3d-model-generation-timeline-2026)
- [Best image-to-3D models on Hugging Face (trellis2.app, unaffiliated; licence labels are its own)](https://trellis2.app/blog/best-image-to-3d-models-huggingface)
- [State of AI 3D generation 2026 (3D AI Studio, a vendor)](https://3daistudio.com/state-of-ai-3d-generation-2026)
- [Open-source image models: the licence matrix (invideo, Aug 2026)](https://invideo.io/blog/open-source-image-models-licenses/)
- [Parametric CAD Bench v3 (arXiv 2611.02659)](https://arxiv.org/pdf/2611.02659)
- [Text2CAD-Bench (arXiv 2605.18430)](https://arxiv.org/abs/2605.18430)
- [Text-to-CadQuery (arXiv 2505.06507)](https://arxiv.org/html/2505.06507v1)
- [OmniPart: part-aware 3D generation (arXiv 2507.06165)](https://arxiv.org/abs/2507.06165)
- [PartCrafter (arXiv 2506.05573)](https://arxiv.org/html/2506.05573v1)
