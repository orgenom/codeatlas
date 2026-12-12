// The answer card, in the detail panel: who looks after this and how to reach
// them, where to read more, and for a repository how to run it. Each part is
// its own panel section, placed right after the header so the answer comes
// before the detail (rule: every answer ends in a place, a person and a next step).
import type { Api } from "../ui/api";
import { h, safeUrl } from "../ui/dom";
import { panelSections } from "../ui/panel";
import { NOBODY } from "./facet";
import { filterValue, ORIGINS, orderedCommands, ownersOf, sourcesRootedAt, unowned, type Link, type Owner } from "./model";

type Kid = Node | string | null | undefined | false | Kid[];
const titled = (title: string, ...children: Kid[]) => h("section", { class: "panel-section team-section" }, h("h3", {}, title), children);

async function copy(api: Api, text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    api.notify(`Copied ${what}.`);
  } catch {
    api.notify(`Could not copy. ${what}: ${text}`);
  }
}

function showOwned(api: Api, name: string): void {
  api.store.set({ filter: `owner=${filterValue(name)}` });
}

export function linkChips(links: Link[] | null | undefined): HTMLElement | null {
  const safe = (links ?? []).map((l) => ({ ...l, href: safeUrl(l.url) })).filter((l) => l.href);
  if (!safe.length) return null;
  return h(
    "div",
    { class: "chips team-links" },
    safe.map((l) => h("a", { class: "chip link-chip", href: l.href!, target: "_blank", rel: "noopener noreferrer", title: l.url } as never, h("span", { class: "link-kind" }, l.kind), l.label ?? new URL(l.href!).host)),
  );
}

function ownerRow(api: Api, owner: Owner): HTMLElement {
  const origin = ORIGINS[owner.origin];
  return h(
    "div",
    { class: "owner" },
    h(
      "div",
      { class: "owner-head" },
      h("button", { class: "owner-name", title: "Light up everything this team looks after", onclick: () => showOwned(api, owner.team.name) }, owner.team.name),
      owner.share < 1 && h("span", { class: "owner-share", title: "Share of its files" }, h("span", { class: "bar" }, h("i", { style: `width:${Math.round(owner.share * 100)}%` })), `${Math.round(owner.share * 100)}%`),
      h("span", { class: `chip origin origin-${owner.origin}`, title: origin.meaning }, origin.label),
    ),
    owner.team.summary && h("p", { class: "hint" }, owner.team.summary),
    owner.team.contact &&
      h(
        "div",
        { class: "contact" },
        h("span", { class: "kind" }, "Ask"),
        h("button", { class: "ghost small", title: "Copy", onclick: () => void copy(api, owner.team.contact!, "the contact") }, owner.team.contact),
      ),
    linkChips(owner.team.links),
  );
}

panelSections.registerAfter("header", "team", (target, api) => {
  if (target.type !== "entity") return null;
  const owners = ownersOf(target.entity, api.world);
  if (owners.length) {
    return titled("Who looks after it", owners.map((o) => ownerRow(api, o)));
  }
  if (!unowned(target.entity, api.world)) return null;
  return titled(
    "Who looks after it",
    h("p", { class: "note inferred" }, "Nobody is named for this. Add it to CODEOWNERS, or to [[owner]] in the repository's .codeatlas/team.toml."),
    h("button", { class: "ghost small", onclick: () => showOwned(api, NOBODY) }, "Show everything with no owner"),
  );
});

panelSections.registerAfter("team", "team-links", (target) => {
  const links = target.type === "entity" ? target.entity.raw.links : target.type === "group" ? target.group.raw.links : null;
  const chips = linkChips(links);
  return chips && titled("Read more", chips);
});

panelSections.registerAfter("team-links", "run-it", (target, api) => {
  if (target.type !== "entity") return null;
  const sources = sourcesRootedAt(target.entity, api.world).filter((s) => s.commands?.length || s.needs?.length || s.links?.length);
  if (!sources.length) return null;
  return titled(
    "Run it",
    sources.map((source) =>
      h(
        "div",
        { class: "run-it" },
        sources.length > 1 && h("div", { class: "kind" }, source.name ?? source.id),
        source.needs?.length ? h("div", { class: "chips" }, h("span", { class: "kind" }, "Needs"), source.needs.map((n) => h("span", { class: "chip" }, n))) : null,
        orderedCommands(source).map((c) =>
          h(
            "div",
            { class: "command", title: c.note ?? undefined },
            h("span", { class: "kind" }, c.does),
            h("code", {}, c.cwd && c.cwd !== "." ? `cd ${c.cwd} && ${c.cmd}` : c.cmd),
            h("button", { class: "ghost small", title: "Copy", onclick: () => void copy(api, c.cwd && c.cwd !== "." ? `cd ${c.cwd} && ${c.cmd}` : c.cmd, `the ${c.does} command`) }, "copy"),
            c.note && h("p", { class: "hint" }, c.note),
          ),
        ),
        linkChips(source.links),
      ),
    ),
  );
});
