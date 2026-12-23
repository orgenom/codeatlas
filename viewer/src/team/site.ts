// A published site (`codeatlas publish`) says when it was made and whether the
// code has moved on since. When it has, a quiet line says so at the top, so
// nobody trusts an old map without knowing it is old.
import { staleSources } from "../host";
import type { Api } from "../ui/api";
import { h } from "../ui/dom";

export function mountSite(root: HTMLElement, api: Api): void {
  root.querySelector(".site-notice")?.remove();
  const site = api.host.site;
  if (!site) return;
  if (site.title) document.title = `${site.title} · CodeAtlas`;
  const stale = staleSources(site);
  if (!stale.length) return;
  const by = (site.sources ?? []).filter((s) => s.behind && s.says).map((s) => (stale.length > 1 ? `${s.id}: ${s.says}` : s.says));
  const when = site.published_at ? new Date(site.published_at) : null;
  const notice = h(
    "div",
    { class: "site-notice surface", role: "status" },
    h("span", {}, `This map was made before the latest changes to ${stale.join(", ")}. ${by.length ? `${by.join("; ")}.` : "Some things may have moved."}`),
    when && !Number.isNaN(when.getTime()) && h("span", { class: "muted" }, ` Published ${when.toLocaleDateString()}.`),
    h("button", { class: "ghost small", "aria-label": "Dismiss", onclick: () => notice.remove() }, "×"),
  );
  root.append(notice);
}
