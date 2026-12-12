// A synthetic atlas of a chosen size, for measuring layout and routing.
// One system, a few repositories, packages in each, modules in each package,
// and about two links per module: most to a module nearby, some across the repo,
// a few across repositories. Seeded, so the same size gives the same atlas.
import type { Atlas } from "../src/atlas/types";
import { mulberry32 } from "../src/layout/random";

export function synthAtlas(modules: number, seed = 7): Atlas {
  const random = mulberry32(seed);
  const repos = Math.max(2, Math.round(Math.sqrt(modules) / 6));
  const perRepo = Math.ceil(modules / repos);
  const packagesPerRepo = Math.max(2, Math.round(Math.sqrt(perRepo) / 1.5));
  const entities: Record<string, unknown>[] = [{ id: "sys", kind: "system", name: "synthetic" }];
  const mods: { id: string; repo: number; pkg: number }[] = [];
  for (let r = 0; r < repos; r++) {
    const repo = `sys/r${r}`;
    entities.push({ id: repo, kind: "repository", name: `repo${r}`, parent: "sys" });
    for (let p = 0; p < packagesPerRepo; p++) {
      const pkg = `${repo}/p${p}`;
      entities.push({ id: pkg, kind: "package", name: `pkg${p}`, parent: repo });
      const count = Math.ceil(perRepo / packagesPerRepo);
      for (let m = 0; m < count && mods.length < modules; m++) {
        const id = `${pkg}/m${m}`;
        entities.push({ id, kind: "module", name: `mod${m}`, parent: pkg });
        mods.push({ id, repo: r, pkg: p });
      }
    }
  }
  const relationships: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  // Pools are built once: filtering every module for every link made a 100,000 module atlas take minutes.
  const byRepo = new Map<number, typeof mods>();
  const byPkg = new Map<string, typeof mods>();
  for (const m of mods) {
    if (!byRepo.has(m.repo)) byRepo.set(m.repo, []);
    byRepo.get(m.repo)!.push(m);
    const k = `${m.repo}/${m.pkg}`;
    if (!byPkg.has(k)) byPkg.set(k, []);
    byPkg.get(k)!.push(m);
  }
  const pick = (from: (typeof mods)[number]) => {
    const roll = random();
    const pool = roll < 0.6 ? byPkg.get(`${from.repo}/${from.pkg}`)! : roll < 0.9 ? byRepo.get(from.repo)! : mods;
    return pool[Math.floor(random() * pool.length)]!;
  };
  for (const from of mods) {
    for (let n = 0; n < 2; n++) {
      const to = pick(from);
      const key = `${from.id}>${to.id}`;
      if (to.id === from.id || seen.has(key)) continue;
      seen.add(key);
      relationships.push({ id: `l${relationships.length}`, kind: random() < 0.5 ? "calls" : "depends_on", from: from.id, to: to.id });
    }
  }
  return {
    $schema: "https://codeatlas.dev/schema/atlas/v0.1/atlas.schema.json",
    atlas_version: "0.1.0",
    meta: { title: `synthetic-${modules}`, generated_at: "2026-12-12T00:00:00Z", generator: { name: "synth", version: "0.1.0" } },
    extensions: [{ pack: "core", version: "0.1" }],
    sources: [{ id: "synth", kind: "dir", name: "synth" }],
    entities,
    relationships,
  } as unknown as Atlas;
}
