// Derived metrics: a metric_defs entry with a `formula` is worked out from
// other metrics, for example `churn * log2(complexity + 2)`. The formula is
// parsed once into a small tree and evaluated per entity. Nothing in it can
// run code: only numbers, metric names, + - * / ( ), and a few functions.
//
// A metric missing on an entity makes the whole value missing, so a derived
// number never pretends to know something it does not.

type Node =
  | { k: "num"; v: number }
  | { k: "var"; name: string }
  | { k: "neg"; a: Node }
  | { k: "bin"; op: "+" | "-" | "*" | "/"; a: Node; b: Node }
  | { k: "call"; fn: string; args: Node[] };

const FUNCTIONS: Record<string, (...x: number[]) => number> = {
  log10: Math.log10,
  log2: Math.log2,
  ln: Math.log,
  sqrt: Math.sqrt,
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
};

export interface Formula {
  /** Metric names it reads. */
  names: string[];
  evaluate(read: (name: string) => number | null | undefined): number | null;
}

const cache = new Map<string, Formula | null>();

/** Parse a formula. Null when it does not parse, so a typo shows as "not recorded" and never breaks the page. */
export function compileFormula(text: string): Formula | null {
  if (cache.has(text)) return cache.get(text)!;
  let result: Formula | null = null;
  try {
    const tokens = text.match(/\d+(?:\.\d+)?|[A-Za-z_][A-Za-z0-9_]*|[-+*/(),]|\S/g) ?? [];
    let at = 0;
    const peek = () => tokens[at];
    const take = (want?: string) => {
      const t = tokens[at++];
      if (t === undefined || (want && t !== want)) throw new Error(`expected ${want ?? "more"} in '${text}'`);
      return t;
    };
    const names = new Set<string>();
    const primary = (): Node => {
      const t = take();
      if (/^\d/.test(t)) return { k: "num", v: Number(t) };
      if (t === "(") {
        const inner = sum();
        take(")");
        return inner;
      }
      if (t === "-") return { k: "neg", a: primary() };
      if (/^[A-Za-z_]/.test(t)) {
        if (peek() === "(") {
          if (!FUNCTIONS[t]) throw new Error(`unknown function ${t}`);
          take("(");
          const args = [sum()];
          while (peek() === ",") {
            take(",");
            args.push(sum());
          }
          take(")");
          return { k: "call", fn: t, args };
        }
        names.add(t);
        return { k: "var", name: t };
      }
      throw new Error(`unexpected '${t}'`);
    };
    const product = (): Node => {
      let node = primary();
      while (peek() === "*" || peek() === "/") node = { k: "bin", op: take() as "*" | "/", a: node, b: primary() };
      return node;
    };
    const sum = (): Node => {
      let node = product();
      while (peek() === "+" || peek() === "-") node = { k: "bin", op: take() as "+" | "-", a: node, b: product() };
      return node;
    };
    const tree = sum();
    if (at !== tokens.length) throw new Error(`unexpected '${tokens[at]}'`);
    const run = (node: Node, read: (name: string) => number | null | undefined): number | null => {
      switch (node.k) {
        case "num":
          return node.v;
        case "var": {
          const v = read(node.name);
          return typeof v === "number" && Number.isFinite(v) ? v : null;
        }
        case "neg": {
          const v = run(node.a, read);
          return v == null ? null : -v;
        }
        case "bin": {
          const [a, b] = [run(node.a, read), run(node.b, read)];
          if (a == null || b == null) return null;
          if (node.op === "/") return b === 0 ? null : a / b;
          return node.op === "+" ? a + b : node.op === "-" ? a - b : a * b;
        }
        case "call": {
          const args = node.args.map((n) => run(n, read));
          if (args.some((v) => v == null)) return null;
          const v = FUNCTIONS[node.fn]!(...(args as number[]));
          return Number.isFinite(v) ? v : null;
        }
      }
    };
    result = {
      names: [...names],
      evaluate: (read) => {
        const v = run(tree, read);
        return v == null ? null : Math.round(v * 100) / 100;
      },
    };
  } catch {
    result = null;
  }
  cache.set(text, result);
  return result;
}
