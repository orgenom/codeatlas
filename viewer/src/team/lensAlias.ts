// Pack lenses folded into the seven question-led viewpoints in 0.4.1 (round 22 research, report 11 R7). A link
// with `role=lead`, a remembered pick, a team lens `from: "artist"` and a guide written `for` one of them still
// work: each old id stands for the viewpoint it joined. Kept in step with LENS_ALIASES in model/knowledge.py.
export const LENS_ALIASES: Readonly<Record<string, string>> = {
  product: "newcomer",
  support: "newcomer",
  writer: "newcomer",
  contributor: "programmer",
  lead: "programmer",
  artist: "designer",
};

/** The viewpoint an id stands for today: itself, or the one an old id was folded into. */
export const canonicalLens = (id: string): string => LENS_ALIASES[id] ?? id;
