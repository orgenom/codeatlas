// "Changes" in the bar: what there is to compare, and a box for a branch, a tag or a pull request.
import { barTrays } from "../ui/answers";
import { h } from "../ui/dom";
import { changesOn } from "./model";
import { findChanges, hideChanges, showChanges } from "./show";
import { offersOf } from "./offers";

barTrays.register("changes", {
  label: (api) => (changesOn(api.world) ? "Changes: on" : "Changes"),
  title: "Changes: what a branch or a pull request changed on this map, and what that reaches",
  available: (api) => Boolean(offersOf(api)?.offers.length || offersOf(api)?.found.length),
  fill: (api, tray, close) => {
    const known = offersOf(api);
    const now = changesOn(api.world);
    const show = async (spec: string, busy: HTMLElement) => {
      busy.setAttribute("aria-busy", "true");
      const set = await findChanges(api, spec);
      if (!set) return busy.removeAttribute("aria-busy");
      // Closed first, so the map is fitted to the room there is without it.
      close();
      showChanges(api, set);
    };
    const box = h("input", {
      type: "text",
      placeholder: "Branch, tag or #pull request",
      "aria-label": "Another branch, a tag or a pull request",
      autocomplete: "off",
      onkeydown: (e) => {
        if (e.key === "Enter" && box.value.trim()) void show(box.value.trim(), box);
      },
    });
    tray.append(
      h("h3", {}, "Show what changed"),
      h(
        "div",
        { class: "changes-offers" },
        (known?.offers ?? []).map((offer) => {
          const button: HTMLButtonElement = h(
            "button",
            { "aria-pressed": String(now?.spec === offer.spec), onclick: () => void show(offer.spec, button) },
            h("strong", {}, offer.title),
            offer.summary && h("span", { class: "muted" }, offer.summary),
          );
          return button;
        }),
        !known?.offers.length && h("p", { class: "hint" }, "Nothing has changed since this map was made."),
      ),
      ...(api.host.changes?.asks
        ? [h("div", { class: "changes-ask" }, box, h("button", { onclick: () => box.value.trim() && void show(box.value.trim(), box) }, "Show"))]
        : []),
      ...(now ? [h("div", { class: "actions" }, h("button", { class: "ghost small", onclick: () => (close(), hideChanges(api)) }, "Take it off the map"))] : []),
    );
  },
});
