// The strip a playing flow shows above the bar: its steps, the caption of the one on screen, and the buttons.
import type { Api } from "../api";
import { add, clear, h } from "../dom";
import type { Page } from "./page";

export class FlowStrip {
  readonly el = h("div", { class: "strip surface" });

  constructor(private readonly page: Page) {
    this.el.hidden = true;
  }

  render(api: Api): void {
    const strip = this.el;
    const { state } = api.store;
    const flow = state.flow && api.world.flows.find((f) => f.id === state.flow!.id);
    // With the Stories dock open, the dock shows the step. The caption is printed once.
    strip.hidden = !flow || this.page.root.classList.contains("stories-open");
    if (strip.hidden || !flow) return;
    const index = state.flow!.step;
    const step = index > 0 ? flow.steps[index - 1] : null;
    const last = flow.steps.length;
    clear(strip);
    add(strip,
      h(
        "div",
        { class: "strip-steps", role: "tablist", "aria-label": flow.raw.name },
        h("button", { class: "step trigger", title: flow.raw.trigger, "aria-current": String(index === 0), onclick: () => api.setStep(0) }, "▸"),
        flow.steps.map((s, i) =>
          h(
            "button",
            { class: `step${s.raw.condition ? " conditional" : ""}`, title: s.raw.caption, "aria-current": String(index === i + 1), onclick: () => api.setStep(i + 1) },
            String(i + 1),
          ),
        ),
      ),
      // The caption is the one line of text on screen during playback.
      h(
        "p",
        { class: "caption" },
        step ? step.raw.caption : flow.raw.trigger,
        step?.raw.condition && h("button", { class: "chip only-when", title: step.raw.condition, onclick: () => api.store.set({ panel: true, selection: null }) }, "only when…"),
      ),
      h(
        "div",
        { class: "strip-buttons" },
        h("button", { class: "ghost", "aria-label": "Previous step", disabled: index === 0, onclick: () => api.setStep(index - 1) }, "‹"),
        h(
          "button",
          { class: "ghost", "aria-label": state.playing ? "Pause" : "Play", onclick: () => api.store.set({ playing: !state.playing }) },
          state.playing ? "❚❚" : "▶",
        ),
        h("button", { class: "ghost", "aria-label": "Next step", disabled: index >= last, onclick: () => api.setStep(index + 1) }, "›"),
        h("button", { class: "ghost", "aria-label": "Close the flow", onclick: () => api.stopFlow() }, "×"),
      ),
    );
  }
}
