// A tiny DOM helper. Strings always become text nodes, never HTML, because
// everything the viewer shows comes from an atlas, and an atlas is untrusted.

type Child = Node | string | number | null | undefined | false | Child[];

interface Props {
  class?: string;
  title?: string;
  type?: string;
  value?: string;
  href?: string;
  placeholder?: string;
  role?: string;
  tabindex?: number;
  disabled?: boolean;
  checked?: boolean;
  min?: string;
  max?: string;
  step?: string;
  for?: string;
  id?: string;
  style?: string;
  "aria-label"?: string;
  "aria-pressed"?: string;
  "aria-current"?: string;
  "aria-expanded"?: string;
  "aria-hidden"?: string;
  "aria-haspopup"?: string;
  autocomplete?: string;
  /** Any data-* attribute, kept as text. */
  [data: `data-${string}`]: string | undefined;
  onclick?: (event: MouseEvent) => void;
  oninput?: (event: Event) => void;
  onchange?: (event: Event) => void;
  onkeydown?: (event: KeyboardEvent) => void;
}

function append(parent: Node, child: Child): void {
  if (child == null || child === false) return;
  if (Array.isArray(child)) for (const c of child) append(parent, c);
  else parent.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (name.startsWith("on")) element.addEventListener(name.slice(2), value as EventListener);
    else if (name === "class") element.className = String(value);
    else if (name === "value") (element as HTMLInputElement).value = String(value);
    else if (name === "checked") (element as HTMLInputElement).checked = Boolean(value);
    else if (name === "disabled") (element as HTMLButtonElement).disabled = Boolean(value);
    else element.setAttribute(name, String(value));
  }
  append(element, children);
  return element;
}

export function clear(element: Element): void {
  element.replaceChildren();
}

/** Only http and https links are ever made clickable. */
export function safeUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/** Append children to an element, skipping null, undefined and false. */
export function add(parent: Element, ...children: Child[]): void {
  append(parent, children);
}

/** A file path that may break only after a slash, never inside a name. */
export function pathText(text: string): HTMLElement {
  const parts = text.split("/");
  const out = h("code", { class: "path" });
  parts.forEach((part, i) => {
    out.append(part + (i < parts.length - 1 ? "/" : ""));
    if (i < parts.length - 1) out.append(document.createElement("wbr"));
  });
  return out;
}
