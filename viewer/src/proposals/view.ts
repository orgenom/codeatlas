// The gallery's proposals view (gallery.html?proposals). One row per core shape
// that has candidates: today's builder first, then each candidate, every card in
// both themes, driven by the same param controls, with the checks a candidate
// must pass to be promoted. Nothing here is reachable from the viewer app.
import * as THREE from "three";
import { tag } from "../scene/dataref";
import { animations, buildContext, dispose, shapes, type NodeShape, type Params } from "../shapes";
import { resolveColor, themes, type Theme } from "../style/themes";
import type { ParamDef } from "../vocab/vocab";
import { inspect, type Inspection } from "./checks";
import { proposals, staged, type ProposalInfo } from "./index";
import "./proposals.css";

const SIZE = { w: 290, h: 200 };
const THEMES = ["dark", "light"] as const;
/** Params that do nothing on a lone shape in the gallery. */
const HIDDEN = new Set(["label"]);

type Child = Node | string | null | undefined | false | Child[];

/** A small element helper. Text always goes in as text, never as HTML. */
function el(tag: string, attrs: Record<string, unknown> = {}, ...children: Child[]): HTMLElement {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value as EventListener);
    else if (key === "class") node.className = String(value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  const add = (c: Child): void => {
    if (Array.isArray(c)) c.forEach(add);
    else if (c != null && c !== false) node.append(c);
  };
  children.forEach(add);
  return node;
}

interface View {
  canvas: HTMLCanvasElement;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  theme: Theme;
  subject: THREE.Object3D | null;
}

interface Card {
  id: string;
  shape: NodeShape;
  own: Record<string, ParamDef>;
  /** The row's param values, shared by every card on it. */
  values: Record<string, unknown>;
  views: View[];
  badges: HTMLElement;
  pointer: HTMLElement;
}

export interface ProposalsView {
  /** Every card's latest measurements, for tests and screenshots. */
  reports(): Record<string, Inspection>;
}

export function mountProposals(root: HTMLElement, renderer: THREE.WebGLRenderer): ProposalsView {
  renderer.setSize(SIZE.w, SIZE.h, false);
  const page = themes.getOr("dark", "dark");
  root.style.setProperty("--bg", page.background);
  root.style.setProperty("--panel", page.panel);
  root.style.setProperty("--panel-border", page.panelBorder);
  for (const [token, value] of Object.entries(page.tokens)) root.style.setProperty(`--${token}`, value);

  let mode: "space" | "ground" = "space";
  const latest: Record<string, Inspection> = {};
  const rows: (() => void)[] = [];
  const cards: Card[] = [];
  const targets = [...new Set(staged.proposals.map((p) => p.replaces))];

  function makeView(theme: Theme): View {
    const canvas = el("canvas", { "aria-label": `${theme.label} theme` }) as HTMLCanvasElement;
    canvas.width = SIZE.w;
    canvas.height = SIZE.h;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334466, 1.15));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(6, 12, 8);
    scene.add(sun);
    return { canvas, scene, camera: new THREE.PerspectiveCamera(36, SIZE.w / SIZE.h, 0.1, 200), theme, subject: null };
  }

  /** The params a card's builder gets in one theme: colours resolved, the rest as set. */
  function literal(values: Record<string, unknown>, defs: Record<string, ParamDef>, theme: Theme): Params {
    return Object.fromEntries(
      Object.entries(defs).map(([k, d]) => {
        const v = values[k] ?? d.default;
        return [k, d.type === "color" ? resolveColor(v, theme) : (v as Params[string])];
      }),
    );
  }

  function badge(label: string, ok: boolean | null, title: string): HTMLElement {
    return el("span", { class: `badge${ok === true ? " good" : ok === false ? " bad" : ""}`, title }, label);
  }

  function row(target: string, candidates: ProposalInfo[]): HTMLElement {
    const current = staged.targets[target]!;
    // Every param any card in the row understands; a builder ignores the rest.
    const defs: Record<string, ParamDef> = { ...current.params };
    for (const p of candidates) for (const [k, d] of Object.entries(p.params)) defs[k] ??= d;
    const values: Record<string, unknown> = Object.fromEntries(Object.entries(defs).map(([k, d]) => [k, d.default]));

    const rowCards: Card[] = [
      { id: target, shape: shapes.get(target) as NodeShape, own: current.params, values, views: [], badges: el("div"), pointer: el("div") },
      ...candidates.map((p) => ({ id: p.id, shape: proposals.get(p.id)!, own: p.params, values, views: [], badges: el("div"), pointer: el("div") })),
    ];

    const rebuild = (): void => {
      // One camera distance for the whole row, so sizes compare honestly.
      let radius = 0.6;
      for (const card of rowCards) {
        const bounds = card.shape.bounds(literal(values, card.own, page));
        radius = Math.max(radius, Math.hypot(...bounds) / 2);
      }
      for (const card of rowCards) {
        const checks: Inspection[] = [];
        for (const view of card.views) {
          if (view.subject) {
            view.scene.remove(view.subject);
            dispose(view.subject);
            view.subject = null;
          }
          view.scene.background = new THREE.Color(view.theme.backgroundEdge);
          try {
            const { object, report } = inspect(card.shape, literal(values, card.own, view.theme), buildContext(view.theme, mode));
            checks.push(report);
            const holder = tag(new THREE.Group(), { type: "entity", id: card.id, part: "body" });
            holder.add(object);
            view.subject = holder;
            view.scene.add(holder);
            view.canvas.title = "";
          } catch (error) {
            view.canvas.title = `This builder failed: ${error instanceof Error ? error.message : String(error)}`;
            console.error(card.id, error);
          }
          const distance = (radius / Math.sin((view.camera.fov * Math.PI) / 360)) * 1.15;
          view.camera.position.set(0.55, 0.4, 1).normalize().multiplyScalar(distance);
          view.camera.lookAt(0, 0, 0);
        }
        const [dark, light] = checks;
        if (!dark || !light) {
          card.badges.replaceChildren(badge("build failed", false, "See the console."));
          continue;
        }
        latest[card.id] = dark;
        const themable = dark.themable.pass && light.themable.pass;
        card.badges.replaceChildren(
          badge(`${dark.triangles.toLocaleString("en")} tris`, null, "Triangles drawn by one copy, decoration included."),
          badge(`${dark.draws} draws`, null, "Meshes and lines in one copy: roughly its draw calls."),
          badge(`DataRef ${dark.dataRef.pass ? "pass" : "fail"}`, dark.dataRef.pass, dark.dataRef.detail),
          badge(`bounds ${dark.bounds.pass ? "pass" : "fail"}`, dark.bounds.pass, dark.bounds.detail),
          badge(`theme ${themable ? "pass" : "fail"}`, themable, themable ? dark.themable.detail : (dark.themable.pass ? light : dark).themable.detail),
        );
      }
    };
    rows.push(rebuild);

    const controls = Object.entries(defs)
      .filter(([name]) => !HIDDEN.has(name))
      .map(([name, def]) => control(name, def, (v) => ((values[name] = v), rebuild()), !(name in current.params)));

    const cardEls = rowCards.map((card, i) => {
      card.views = THEMES.map((t) => makeView(themes.getOr(t, "dark")));
      for (const view of card.views) pick(view, card);
      cards.push(card);
      const info = i === 0 ? null : candidates[i - 1]!;
      return el(
        "article",
        { class: `proposal-card surface${info ? "" : " today"}` },
        el("div", { class: "pair" }, card.views.map((v) => v.canvas)),
        el(
          "h3",
          {},
          info ? info.title : `${target} today`,
          " ",
          el("span", { class: "chip" }, info ? info.status : "core"),
          " ",
          el("code", {}, info ? info.id : `shapes/core/${target}.ts`),
        ),
        card.badges,
        el("p", { class: "rationale" }, info ? info.rationale : "The builder the viewer uses now. Every candidate on this row would replace it."),
        info ? el("p", { class: "provenance" }, `${info.provenance.method} · ${info.provenance.author} · ${info.provenance.date}`) : null,
        card.pointer,
      );
    });

    return el(
      "section",
      { class: "proposal-row" },
      el("header", {}, el("h2", {}, target), el("p", { class: "meaning" }, current.meaning)),
      el("div", { class: "proposal-body" }, el("div", { class: "proposal-controls surface" }, controls), el("div", { class: "proposal-cards" }, cardEls)),
    );
  }

  function control(name: string, def: ParamDef, change: (v: unknown) => void, added: boolean): HTMLElement {
    const output = el("output", {}, "");
    let input: HTMLElement;
    if (def.type === "number" || def.type === "integer") {
      output.textContent = String(def.default ?? 1);
      input = el("input", {
        type: "range",
        min: def.min ?? 0,
        max: def.max ?? 10,
        step: def.type === "integer" ? 1 : 0.05,
        value: def.default ?? 1,
        oninput: (e: Event) => {
          const v = Number((e.target as HTMLInputElement).value);
          output.textContent = String(v);
          change(v);
        },
      });
    } else if (def.type === "enum" || def.type === "color") {
      const options = def.type === "color" ? Object.keys(page.tokens) : (def.values ?? []);
      input = el(
        "select",
        { onchange: (e: Event) => change((e.target as HTMLSelectElement).value) },
        options.map((v) => {
          const option = el("option", { value: v }, v) as HTMLOptionElement;
          option.selected = v === def.default;
          return option;
        }),
      );
    } else if (def.type === "boolean") {
      input = el("input", { type: "checkbox", checked: Boolean(def.default), onchange: (e: Event) => change((e.target as HTMLInputElement).checked) });
    } else {
      input = el("input", { type: "text", value: def.default ?? "", onchange: (e: Event) => change((e.target as HTMLInputElement).value) });
    }
    const title = [def.description, added ? "Added by a candidate: today's shape ignores it." : null].filter(Boolean).join(" ");
    return el("label", { class: `param${added ? " added" : ""}`, title: title || null }, el("span", {}, name), input, output);
  }

  /** Point at a card to see what the part under the pointer would answer for. */
  function pick(view: View, card: Card): void {
    const ray = new THREE.Raycaster();
    view.canvas.addEventListener("pointermove", (event) => {
      if (!view.subject) return;
      const rect = view.canvas.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), view.camera);
      const hit = ray.intersectObject(view.subject, true).find((h) => (h.object as THREE.Mesh).isMesh && !h.object.userData.decoration);
      let ref: unknown = null;
      for (let at: THREE.Object3D | null = hit?.object ?? null; at && !ref; at = at.parent) ref = at.userData.ref;
      card.pointer.textContent = hit ? `Pointer on a ${hit.object.type} that answers for ${JSON.stringify(ref)}` : "";
    });
    view.canvas.addEventListener("pointerleave", () => (card.pointer.textContent = ""));
  }

  const count = staged.proposals.length;
  root.append(
    el(
      "div",
      { class: "gallery-head" },
      el("h1", {}, "Shape proposals"),
      el("span", { class: "hint" }, `${count} candidates for ${targets.length} shapes · never loaded by the viewer`),
      el(
        "select",
        {
          "aria-label": "Layout mode",
          onchange: (e: Event) => {
            mode = (e.target as HTMLSelectElement).value as typeof mode;
            rows.forEach((r) => r());
          },
        },
        el("option", { value: "space" }, "Floating"),
        el("option", { value: "ground" }, "On the ground"),
      ),
      el("a", { href: "./gallery.html" }, "Back to the gallery"),
    ),
    el(
      "p",
      { class: "proposal-intro" },
      "Each row starts with today's shape, then the candidates that would replace it, each in the dark and the light theme. " +
        "The controls on the left drive every card in the row. A candidate is ready to promote when it reads better and every check passes: " +
        "DataRef (nothing drawn is inert), bounds (layout can trust it) and theme (every solid part takes the theme's finish). " +
        "Staged in proposals/; promote with `uv run python -m codeatlas.proposals promote <id>`.",
    ),
    ...targets.map((t) => row(t, staged.proposals.filter((p) => p.replaces === t))),
  );
  rows.forEach((r) => r());

  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const t = clock.getElapsedTime();
    for (const card of cards) {
      for (const view of card.views) {
        const rect = view.canvas.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > window.innerHeight || !view.subject) continue;
        view.subject.rotation.y = t * 0.35;
        const inner = view.subject.children[0];
        if (inner) {
          animations.getOr(String(card.values.animation ?? "none"), "none")(inner, t * Number(card.values.animation_speed ?? 1));
          (inner.userData.tick as ((t: number) => void) | undefined)?.(t);
        }
        renderer.render(view.scene, view.camera);
        view.canvas.getContext("2d")!.drawImage(renderer.domElement, 0, 0);
      }
    }
  });

  return { reports: () => ({ ...latest }) };
}
