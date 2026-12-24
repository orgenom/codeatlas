// The reader's own choices about the dock, kept from one visit to the next where the browser allows it.
export type Choice = "detail" | "folded" | "play";
const key = (choice: Choice) => `codeatlas.stories.${choice}`;

/** Null when nothing was chosen, or there is no storage: then the default stands. */
export function recall(choice: Choice): string | null {
  try {
    return localStorage.getItem(key(choice));
  } catch {
    return null;
  }
}

export function remember(choice: Choice, value: string | boolean): void {
  try {
    localStorage.setItem(key(choice), typeof value === "boolean" ? (value ? "1" : "0") : value);
  } catch {
    // Not remembered.
  }
}
