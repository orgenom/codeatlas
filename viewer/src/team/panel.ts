// The answer card, in the detail panel: who looks after this and how to reach
// them, where to read more, and for a repository how to run it. Each part is
// its own panel section, placed right after the header so the answer comes
// before the detail (rule: every answer ends in a place, a person and a next step).
import type { Api } from "../ui/api";
import { h, safeUrl } from "../ui/dom";
import { glanceFlags } from "../ui/glance";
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

/** Two letters for a team: "@open-telemetry/demo-approvers" gives "DA". */
function initials(name: string): string {
  const words = name.replace(/^@[^/]*\//, "").replace(/^@/, "").split(/[-_\s.]+/).filter(Boolean);
  return (words.length > 1 ? words[0]![0]! + words[1]![0]! : (words[0] ?? "?").slice(0, 2)).toUpperCase();
}

/** One owner: initials, the team, where that came from, and a button that copies how to reach them. */
function ownerRow(api: Api, owner: Owner): HTMLElement {
  const origin = ORIGINS[owner.origin];
  const reach = owner.team.contact ?? (owner.team as { handles?: string[] | null }).handles?.[0] ?? null;
  return h(
    "div",
    { class: "owner" },
    h("span", { class: "owner-initials", "aria-hidden": "true" }, initials(owner.team.name)),
    h(
      "span",
      { class: "owner-who" },
      h("button", { class: "owner-name", title: "Light up everything this team looks after", onclick: () => showOwned(api, owner.team.name) }, owner.team.name),
      h(
        "span",
        { class: `owner-from origin-${owner.origin}`, title: origin.meaning },
        `from ${origin.label}`,
        owner.share < 1 && ` · ${Math.round(owner.share * 100)}% of its files`,
        reach && reach !== owner.team.name && ` · ask ${reach}`,
      ),
    ),
    reach && h("button", { class: "small", title: `Copy ${reach}`, onclick: () => void copy(api, reach, "the contact") }, "Copy"),
    owner.team.summary && h("p", { class: "hint owner-summary" }, owner.team.summary),
    linkChips(owner.team.links),
  );
}

/** A CODEOWNERS line for an entity's code, for the empty state's button. */
function codeownersLine(target: { entity: { raw: { source?: { path: string }[] | null } } }): string {
  const path = target.entity.raw.source?.[0]?.path ?? "path/";
  return `/${path.replace(/^\/+/, "")}${/\.[a-z0-9]+$/i.test(path) || path.endsWith("/") ? "" : "/"} @your-team`;
}

panelSections.registerAfter("header", "team", (target, api) => {
  if (target.type !== "entity") return null;
  const owners = ownersOf(target.entity, api.world);
  if (owners.length) {
    return titled("Who looks after it", owners.map((o) => ownerRow(api, o)));
  }
  if (!unowned(target.entity, api.world)) return null;
  const section = titled(
    "Who looks after it",
    h("p", {}, "No one is named for this yet."),
    h(
      "div",
      { class: "actions" },
      h("button", { class: "small", title: "Paste it into .github/CODEOWNERS and put your team's handle in", onclick: () => void copy(api, codeownersLine(target), "a CODEOWNERS line") }, "Copy a CODEOWNERS line"),
      h("button", { class: "ghost small", onclick: () => showOwned(api, NOBODY) }, "Show others with no owner"),
    ),
  );
  return section;
});

glanceFlags.register("owner", (entity, api) => (unowned(entity, api.world) && !ownersOf(entity, api.world).length ? { text: "no owner", section: "team" } : null));

panelSections.registerAfter("team", "team-links", (target) => {
  const links = target.type === "entity" ? target.entity.raw.links : target.type === "group" ? target.group.raw.links : null;
  const chips = linkChips(links);
  return chips && titled("Read more", chips);
});

const fullCommand = (c: { cmd: string; cwd?: string | null }) => (c.cwd && c.cwd !== "." ? `cd ${c.cwd} && ${c.cmd}` : c.cmd);

panelSections.registerAfter("team-links", "run-it", (target, api) => {
  if (target.type !== "entity") return null;
  const sources = sourcesRootedAt(target.entity, api.world).filter((s) => s.commands?.length || s.needs?.length || s.links?.length);
  if (!sources.length) return null;
  return titled(
    "Run it",
    sources.map((source) => {
      const commands = orderedCommands(source);
      // The one most people want: the first "run", else the first command.
      const main = commands.find((c) => c.does === "run") ?? commands[0];
      const rest = commands.filter((c) => c !== main);
      return h(
        "div",
        { class: "run-it" },
        sources.length > 1 && h("div", { class: "kind" }, source.name ?? source.id),
        main &&
          h(
            "div",
            { class: "run-main" },
            h("span", { class: "hint" }, main.does === "run" ? "Start it" : capitalise(main.does)),
            h(
              "div",
              { class: "command big" },
              h("code", {}, fullCommand(main)),
              h("button", { class: "small", title: "Copy", onclick: () => void copy(api, fullCommand(main), `the ${main.does} command`) }, "Copy"),
            ),
            main.note && h("p", { class: "hint" }, main.note),
          ),
        source.needs?.length ? h("p", { class: "hint" }, `Needs ${source.needs.join(", ")}.`) : null,
        rest.length > 0 &&
          h(
            "details",
            { class: "run-rest" },
            h("summary", {}, `${rest.length} more: ${rest.map((c) => (c.does === main?.does ? c.cmd : c.does)).join(", ")}`),
            rest.map((c) =>
              h(
                "div",
                { class: "command", title: c.note ?? undefined },
                h("span", { class: "kind" }, c.does),
                h("code", {}, fullCommand(c)),
                h("button", { class: "ghost small", title: "Copy", onclick: () => void copy(api, fullCommand(c), `the ${c.does} command`) }, "Copy"),
                c.note && h("p", { class: "hint" }, c.note),
              ),
            ),
          ),
        linkChips(source.links),
      );
    }),
  );
});

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
