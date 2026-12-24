// The atlas's own spelling put into words a reader knows. Kinds and facet names are identifiers
// (`external_service`, `story1>=1`); nothing on screen shows them that way except what a person typed.
import { filterSentence } from "../view/filter";

/** A kind as words: `external_service` is "external service". */
export const kindWords = (kind: string): string => kind.replace(/_/g, " ");

/** The filter a playing story lends (story/dock/storyFacet.ts), as its number, or null for any other. */
export const storyOf = (term: string): string | null => /^story(\d+)>=1$/.exec(term.trim())?.[1] ?? null;

/** A finished filter term as its token in the Find box says it. What a person typed stays as typed, less the underscores of a kind. */
export function tokenWords(term: string): string {
  const story = storyOf(term);
  if (story) return `Story ${story}`;
  return /^kind[:=]/.test(term) ? kindWords(term) : term;
}

/** What a token or a chip says when pointed at: the sentence, never the raw term of a story. */
export function tokenTitle(term: string, nameOf: (id: string) => string): string {
  const said = filterSentence(term, nameOf);
  return storyOf(term) ? said : `${said} (${term})`;
}
