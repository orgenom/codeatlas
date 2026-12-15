// A page's own look: `?ui=<stylesheet>` puts the page's stylesheet after the viewer's, so a site that frames
// the viewer (or links to it full screen) can dress the panels, cards, buttons and labels in its own style.
//
// The stylesheet sets the UI tokens that ui/style.css declares at its top (`--ui-font`, `--ui-accent`,
// `--ui-round`, ...) on `#app`, and may restyle anything else it wants. Only the page that asks gets it: the
// viewer's own look is the default, so a frame on any other site is untouched. The address must be on the
// viewer's own origin (a relative path, or the same host), so a link cannot pull in someone else's styles.
//
// The setting travels with the view: the full-screen link keeps every search parameter but `embed` and `full`
// (ui/embed.ts fullAddress), so the page opened from a themed frame is themed too.

/** The stylesheet the address asks for, as an absolute URL, or null when it asks for none or for another origin. */
export function pageThemeUrl(href: string = location.href): string | null {
  const here = new URL(href);
  const value = here.searchParams.get("ui");
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value, here);
  } catch {
    return null;
  }
  if (url.origin !== here.origin || !/^https?:$/.test(url.protocol)) return null;
  return url.href;
}

/**
 * Load the page's stylesheet when the address names one. Resolves once it has loaded (or failed, which
 * leaves the viewer's own look), so the first frame is drawn in the page's look. Never waits more than `wait` ms.
 */
export function mountPageTheme(href: string = location.href, wait = 1500): Promise<void> {
  const url = pageThemeUrl(href);
  if (!url) return Promise.resolve();
  document.documentElement.classList.add("ui-page-theme");
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url;
  link.dataset.pageTheme = "";
  return new Promise((done) => {
    const finish = () => done();
    link.addEventListener("load", finish, { once: true });
    link.addEventListener("error", () => {
      document.documentElement.classList.remove("ui-page-theme");
      link.remove();
      done();
    }, { once: true });
    window.setTimeout(finish, wait);
    // After the viewer's own sheets, so equal rules in the page's sheet win.
    document.head.append(link);
  });
}
