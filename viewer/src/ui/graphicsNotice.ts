// One line at the top when the map is being drawn without the graphics card:
// what is wrong, and a way to the fix. The steps for the reader's own browser
// open only when asked for, so the line stays a line.
import type { Graphics } from "../scene/graphics";
import { h } from "./dom";
import { onEscape } from "./escape";
import { GUIDES, guideFor, type BrowserGuide } from "./graphicsGuide";

/** Remembered for the visit, so putting it away once is enough until the browser is opened again. */
const PUT_AWAY = "codeatlas-graphics-notice";

interface Where {
  userAgent: string;
  brands: string[];
  /** A browser driven by a test or a screenshot script draws in software on purpose. */
  automated: boolean;
  /** `?graphics-notice=on` shows the notice whatever is drawing, `=off` never: for trying it out and for scripts. */
  forced: string | null;
}

function here(): Where {
  const data = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } }).userAgentData;
  return {
    userAgent: navigator.userAgent,
    brands: (data?.brands ?? []).map((b) => b.brand),
    automated: navigator.webdriver === true,
    forced: new URLSearchParams(location.search).get("graphics-notice"),
  };
}

/** Whether the notice is due. Kept apart from the page so it can be tested. */
export function noticeDue(graphics: Graphics, where: Pick<Where, "automated" | "forced">, putAway: boolean): boolean {
  if (where.forced === "on") return true;
  if (where.forced === "off" || putAway) return false;
  return graphics.software && !where.automated;
}

function steps(guide: BrowserGuide, say: (message: string) => void): HTMLElement {
  const address = guide.address;
  return h(
    "div",
    { class: "graphics-guide" },
    h("strong", {}, guide.name),
    h(
      "ol",
      {},
      address &&
        h(
          "li",
          {},
          "Paste this into the address bar: ",
          h("code", {}, address),
          " ",
          h(
            "button",
            {
              class: "ghost small",
              title: "A page may not open a browser's settings itself, so the address is copied for you to paste",
              onclick: () => void navigator.clipboard?.writeText(address).then(() => say(`Copied ${address}`), () => say(`Type ${address} into the address bar`)),
            },
            "Copy",
          ),
        ),
      guide.steps.map((step, i) => h("li", {}, address && i === 0 ? `Or: ${step.charAt(0).toLowerCase()}${step.slice(1)}` : step)),
    ),
    guide.report && h("p", { class: "hint" }, "Already on? ", h("code", {}, guide.report), " says why the card is not used. An old graphics driver is the usual reason."),
  );
}

/**
 * Show the notice in `root` when `graphics` is software. `say` shows a short message (the toast).
 * Returns the element, or null when no notice is due.
 */
export function mountGraphicsNotice(root: HTMLElement, graphics: Graphics, say: (message: string) => void, where: Where = here()): HTMLElement | null {
  root.querySelector(".graphics-notice")?.remove();
  let putAway = false;
  try {
    putAway = sessionStorage.getItem(PUT_AWAY) === "1";
  } catch {
    /* No storage (a private window, a file opened from disk): the notice simply shows again. */
  }
  if (!noticeDue(graphics, where, putAway)) return null;

  const own = guideFor(where.userAgent, where.brands);
  const body = h("div", { class: "graphics-notice-body" });
  body.hidden = true;
  const others = GUIDES.filter((g) => g !== own);
  const fill = (guide: BrowserGuide | null) => {
    body.replaceChildren(
      ...(guide ? [steps(guide, say)] : [h("p", { class: "hint" }, "Pick your browser:")]),
      h(
        "div",
        { class: "graphics-others" },
        h("span", { class: "hint" }, guide ? "Another browser:" : ""),
        (guide ? GUIDES.filter((g) => g !== guide) : others).map((g) => h("button", { class: "ghost small", onclick: () => fill(g) }, g.name)),
      ),
      h("p", { class: "hint", title: graphics.renderer }, `Drawing with: ${graphics.renderer.replace(/^ANGLE \((.*)\)$/, "$1").slice(0, 90) || "unknown"}`),
    );
  };
  const how = h(
    "button",
    {
      class: "ghost small graphics-how",
      "aria-expanded": "false",
      title: "Steps for your browser",
      onclick: () => {
        body.hidden = !body.hidden;
        how.setAttribute("aria-expanded", String(!body.hidden));
        if (!body.hidden && !body.childElementCount) fill(own);
      },
    },
    "How to fix ▾",
  );
  const notice = h(
    "div",
    { class: "graphics-notice surface", role: "status" },
    h(
      "div",
      { class: "graphics-notice-line" },
      h("span", { class: "graphics-mark", "aria-hidden": "true" }, "⚠"),
      h("span", { title: "The browser is painting every frame on the processor. With graphics acceleration on, the same map runs many times faster." }, "Your graphics card is not being used, so the map will be slow."),
      how,
      h(
        "button",
        {
          class: "ghost small",
          "aria-label": "Put this warning away",
          title: "Put this away until the browser is opened again",
          onclick: () => {
            notice.remove();
            try {
              sessionStorage.setItem(PUT_AWAY, "1");
            } catch {
              /* It is away for this page at least. */
            }
          },
        },
        "×",
      ),
    ),
    body,
  );
  root.append(notice);
  // The steps fold away on Esc like a tray (escape.ts); the warning itself stays until its × is pressed.
  const drop = onEscape({
    name: "graphics steps",
    layer: "tray",
    el: body,
    isOpen: () => notice.isConnected && !body.hidden,
    close: () => {
      body.hidden = true;
      how.setAttribute("aria-expanded", "false");
    },
  });
  new MutationObserver(() => !notice.isConnected && drop()).observe(root, { childList: true });
  return notice;
}

// -- no 3D at all ------------------------------------------------------------------------------

/**
 * Whether an error is the browser refusing to draw in 3D (WebGL off, blocked or missing), not something wrong
 * with the atlas. three.js says "Error creating WebGL context".
 */
export function noGraphics(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /webgl/i.test(message);
}

/** What the page says when the browser cannot draw in 3D: kept apart from the page so it can be tested. */
export const UNAVAILABLE = {
  title: "3D graphics are not available in this browser",
  intro: "CodeAtlas draws the map in 3D (WebGL), and this browser would not start it. The atlas file itself is fine.",
  tries: [
    "Update the browser and the graphics driver, then restart the browser.",
    "Check that no extension, and no work or school policy, blocks WebGL.",
    "Or open the map in another browser.",
  ],
};

/** The help under that title: the switch for the reader's own browser first, then the other things to try. */
export function unavailableHelp(say: (message: string) => void, where: Pick<Where, "userAgent" | "brands"> = here()): HTMLElement {
  const own = guideFor(where.userAgent, where.brands);
  return h(
    "div",
    { class: "graphics-unavailable" },
    h("p", {}, UNAVAILABLE.intro),
    own && h("p", {}, "Graphics acceleration may be off:"),
    own && steps(own, say),
    h("ul", {}, UNAVAILABLE.tries.map((t) => h("li", {}, t))),
  );
}
