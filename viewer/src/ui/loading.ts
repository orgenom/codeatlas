// The loading bar: says the viewer is alive, and which step it is on, from the
// moment the page opens until the first frame is drawn.
//
// The bar is in index.html, so it shows before any script has run. A big atlas
// keeps the page busy for seconds at a time, and nothing can be redrawn while
// it is: so each step is announced *before* it starts (`step` waits for the
// browser to paint), and the stripe on the bar is a CSS animation the browser
// keeps moving by itself while the page is busy.
//
// Steps are a registry-free list on purpose: whoever does slow work calls
// `loading.step("what is happening", share)`, where `share` is roughly how far
// through the whole load that step starts (0 to 1). Times are kept in
// `loading.times` so a perf run can say where a slow load went.

export interface LoadStep {
  label: string;
  /** Milliseconds since the page started loading when the step began. */
  at: number;
}

const paint = (): Promise<void> =>
  // Two frames: the first commits the change, the second lets it reach the screen.
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

class Loading {
  /** Every step so far, in order. The last entry is `done` once the map is up. */
  readonly times: LoadStep[] = [];
  private host: HTMLElement | null = null;
  private clock: number | null = null;

  private element(): HTMLElement {
    if (this.host) return this.host;
    let host = document.getElementById("loading");
    if (!host) {
      // A page that did not ship the bar (a plugin's own page) gets one made here.
      host = document.createElement("div");
      host.id = "loading";
      host.innerHTML = '<div class="loading-box"><div class="loading-title">CodeAtlas</div><div class="loading-step"></div><div class="loading-track"><div class="loading-fill"></div></div><div class="loading-note"></div></div>';
      document.body.append(host);
    }
    this.host = host;
    return host;
  }

  /**
   * Announce the step that is about to start and wait until it is on screen.
   * `share` is how far along the whole load this step begins, 0 to 1.
   * `note` is a second, quieter line: a size, a count.
   */
  async step(label: string, share: number, note = ""): Promise<void> {
    this.times.push({ label, at: Math.round(performance.now()) });
    const host = this.element();
    host.hidden = false;
    host.classList.remove("loading-done");
    (host.querySelector(".loading-step") as HTMLElement).textContent = label; // Text only, never HTML.
    (host.querySelector(".loading-fill") as HTMLElement).style.width = `${Math.round(Math.max(0.03, Math.min(1, share)) * 100)}%`;
    this.note(note);
    if (this.clock == null) this.clock = window.setInterval(() => this.tick(), 500);
    await paint();
  }

  /** Change the quiet line without starting a new step: download progress, a count going up. */
  note(text: string): void {
    const line = this.element().querySelector(".loading-note") as HTMLElement;
    line.dataset.note = text;
    this.tick();
  }

  private tick(): void {
    const line = this.element().querySelector(".loading-note") as HTMLElement;
    const seconds = Math.round(performance.now() / 1000);
    const note = line.dataset.note ?? "";
    // The seconds only move when the page is free to move them; the stripe moves regardless.
    line.textContent = seconds >= 3 ? `${note}${note ? " · " : ""}${seconds} s` : note;
  }

  /** Match the map's theme once it is known: light for a light theme, dark (as the page opens) otherwise. */
  tone(dark: boolean): void {
    this.element().classList.toggle("loading-light", !dark);
  }

  /** The map is up: fade the bar out. */
  done(): void {
    this.times.push({ label: "done", at: Math.round(performance.now()) });
    if (this.clock != null) window.clearInterval(this.clock);
    this.clock = null;
    const host = this.element();
    host.classList.add("loading-done");
    window.setTimeout(() => {
      if (host.classList.contains("loading-done")) host.hidden = true;
    }, 320);
  }

  /** Something went wrong and another screen says so: take the bar away at once. */
  hide(): void {
    if (this.clock != null) window.clearInterval(this.clock);
    this.clock = null;
    this.element().hidden = true;
  }
}

export const loading = new Loading();

/** Fetch text, reporting how much has arrived. Falls back to a plain fetch where streaming is not there. */
export async function fetchTextWithProgress(url: string, onProgress: (received: number, total: number | null) => void): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`);
  // Content-Length counts the bytes sent. A compressed response (gzip, br) is read here decompressed, so
  // its length is no total for what arrives ("367 kB of 121 kB"): then only what has arrived is said.
  const length = Number(response.headers.get("content-length"));
  const encoding = (response.headers.get("content-encoding") ?? "identity").trim().toLowerCase();
  const sent = Number.isFinite(length) && length > 0 && encoding === "identity" ? length : null;
  if (!response.body) return response.text();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const pieces: string[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    pieces.push(decoder.decode(value, { stream: true }));
    // A proxy can drop Content-Encoding and keep the compressed length: a total already passed is no total.
    onProgress(received, sent != null && received <= sent ? sent : null);
  }
  pieces.push(decoder.decode());
  return pieces.join("");
}

export const megabytes = (bytes: number): string => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(bytes >= 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} kB`);
