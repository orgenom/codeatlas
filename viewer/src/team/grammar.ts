// The questions an atlas can be asked. The patterns, and the words and link kinds the answers go by,
// are the Python package's own file (src/codeatlas/team/questions.json), copied here by `npm run gen`.
import grammar from "./questions.json";

export type Shape = "start" | "untested" | "sensitive" | "breaks" | "go" | "where" | "who" | "uses" | "needs" | "add" | "run" | "how" | "means";

export const GRAMMAR = grammar;

const SHAPES = grammar.shapes.map((s) => ({ shape: s.shape as Shape, patterns: s.patterns.map((p) => new RegExp(p, "i")) }));

/** One question of each kind, for hints. */
export const EXAMPLES: string[] = grammar.shapes.map((s) => s.example);

/** True when the text reads as a question rather than a name or a filter. */
export function isQuestion(text: string): boolean {
  const t = text.trim();
  if (t.endsWith("?") || /^(where|who|what|how|owner of)\b/i.test(t)) return true;
  // "impact of checkout", "can I change checkout": asked without a question word.
  return SHAPES.some(({ patterns }) => patterns.some((p) => p.test(t.replaceAll("’", "'"))));
}

/** The question's shape and its subject. Anything else is a `where is` search. */
export function parse(question: string): { shape: Shape; subject: string } {
  const text = question.trim().replaceAll("’", "'");
  for (const { shape, patterns } of SHAPES) {
    for (const pattern of patterns) {
      const match = pattern.exec(text);
      if (match) return { shape, subject: (match.groups?.x ?? "").trim() };
    }
  }
  return { shape: "where", subject: text.replace(/\?+$/, "").trim() };
}

const CHANGING = new RegExp(grammar.changing, "i");
const LOSING = new RegExp(grammar.losing, "i");

/** Whether a "what breaks" question is about losing a part (true) or changing it (false). Null when it does not say. */
export function loses(question: string, subject: string): boolean | null {
  const rest = question.replace(new RegExp(`(?<!\\w)${subject.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\w)`, "g"), " ");
  if (CHANGING.test(rest)) return false;
  return LOSING.test(rest) ? true : null;
}
