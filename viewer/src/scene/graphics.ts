// What is drawing the map: the machine's graphics card, or the browser's own
// software stand-in. A browser falls back to software when its graphics
// acceleration is switched off or the card's driver is blocked, and then every
// frame is painted on the processor: a map that holds the screen's full rate on
// a card runs at a few frames a second. Nothing in the viewer can make up for
// that, so the reader is told (ui/graphicsNotice.ts).

export interface Graphics {
  /** The renderer's own name, as the browser gives it. Empty when the browser withholds it. */
  renderer: string;
  /** True when that name is a software renderer's. */
  software: boolean;
}

/** Names software renderers go by: Chrome and Edge (SwiftShader), Windows (Basic Render, WARP), Linux (llvmpipe, softpipe, swrast), macOS. */
const SOFTWARE = [/swiftshader/i, /llvmpipe/i, /softpipe/i, /swrast/i, /software/i, /basic render/i, /\bwarp\b/i, /mesa offscreen/i];

export function isSoftware(renderer: string): boolean {
  return SOFTWARE.some((name) => name.test(renderer));
}

/** Read what a WebGL context is drawn by. A browser that hides the name gets the benefit of the doubt. */
export function readGraphics(gl: WebGLRenderingContext | WebGL2RenderingContext): Graphics {
  let renderer = "";
  try {
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    renderer = String((info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) ?? "");
  } catch {
    /* No name to read: say nothing. */
  }
  return { renderer, software: isSoftware(renderer) };
}

/**
 * Whether this is a phone: a touch screen whose short side is under 600 CSS pixels. Its graphics chip shares the
 * battery and the heat of a small case, and its screen has three device pixels to the CSS pixel, so the picked look
 * (a shadow map, contact shading, a depth outline and glow, drawn at 1.5x) costs it many times what a desktop card
 * pays: the scene draws with the lite look (scene/look.ts `lite`) and at most two device pixels to the CSS pixel.
 * `?look=full` keeps the picked look on a phone and `?look=lite` uses the lite look anywhere, for comparing.
 */
export function isPhone(): boolean {
  const asked = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("look");
  if (asked === "full") return false;
  if (asked === "lite") return true;
  if (typeof matchMedia !== "function" || typeof screen === "undefined") return false;
  return matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 600;
}
