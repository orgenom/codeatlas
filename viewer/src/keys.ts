// Which key does what, where two places have to agree on it. The camera travels with W A S D, Q and E
// (scene/cameras.ts), so no letter of those may also be a command: a press would do both at once.
// tests/keys.test.ts holds the two lists apart.

/** Opens and closes the details of what is picked. `label` is how a tooltip says it, `cap` what a small key cap prints. */
export const DETAILS_KEY = { key: "Enter", label: "Enter", cap: "↵" } as const;

/** Single letters the app itself listens for (`bindGlobal` in app.ts). A new one goes here too. */
export const APP_LETTERS = ["i", "x", "f", "o", "m", "n"] as const;

/** Where Enter already means something: a focused control presses itself, a text box takes the key. */
const TAKES_ENTER = "button, a[href], summary, input, select, textarea, [contenteditable], [role=button], [role=menuitem]";

/** Whether this press is the details key and nothing with focus wants it for itself. */
export function isDetailsKey(event: Pick<KeyboardEvent, "key" | "repeat" | "metaKey" | "ctrlKey" | "altKey" | "target">): boolean {
  if (event.key !== DETAILS_KEY.key || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return false;
  const target = event.target as { closest?: (selector: string) => unknown } | null;
  return !target?.closest?.(TAKES_ENTER);
}
