// A stylesheet as the page gets it: every `@import "./part.css"` replaced by the part, in order.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/** `name` is a path under src/, such as "ui/style.css". */
export function sheet(name: string): string {
  const read = (file: string): string =>
    readFileSync(file, "utf8").replace(/@import\s+"(\.[^"]+)";/g, (_, part: string) => read(resolve(dirname(file), part)));
  return read(resolve(import.meta.dirname, "../src", name));
}
