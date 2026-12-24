// Name pins: small labels in the page, held over a place in the scene.
//
// A pin costs nothing until it is shown. A map of 20,000 modules names a dozen
// of them at a time, so a pin is only a few numbers until the first time it is
// visible, when its element is made. Each drawn frame only the pins on show
// are placed, however many things the scene holds. (The stock label renderer
// walks every object in the scene on every frame, which at 2,000 modules was
// 40% of a frame.)
import * as THREE from "three";
import { DETAILS_KEY } from "../keys";
import { SLOTS } from "./pinSlots";

export interface Pin {
  /** The point the pin follows. A live vector: the pin moves as it does. */
  readonly at: THREE.Vector3;
  /** Offset from that point, in scene units. */
  dx: number;
  dy: number;
  /** Offset in depth. An open container's name sits at its far edge, clear of what stands inside it. */
  dz: number;
  readonly className: string;
  readonly onClick: () => void;
  readonly onOpen: () => void;
  element: HTMLElement | null;
  shown: boolean;
  selected: boolean;
  title: string;
  /** A container's "▸ 6": a button after the name that opens it. Empty for none. */
  badge: string;
  /** A tab after the name ("Details"), pressed to run `onTab`. Empty for none. */
  tab: string;
  onTab: (() => void) | null;
  /**
   * Its place among the first view's names (landmarks and region titles, view/compose.ts), lower first, or
   * undefined for a name the reader asked for (the selection, a hover, a start). A small screen shows only the first few.
   */
  order?: number;
  /** Which of SLOTS the pin sits in, and where on the page its anchor last was. */
  slot: number;
  /** The slot its stalk was last drawn for. */
  leaned: number;
  x: number;
  y: number;
}

/** How far above its anchor a name's foot stands, in pixels (`.pin` in ui/style/pins.css): the length of its stalk. */
export const PIN_LIFT = 14;

const point = new THREE.Vector3();

export class PinLayer {
  private readonly shown = new Set<Pin>();

  constructor(private readonly dom: HTMLElement) {}

  make(at: THREE.Vector3, className: string, onClick: () => void, onOpen: () => void, dx = 0, dy = 0): Pin {
    return { at, dx, dy, dz: 0, className, onClick, onOpen, element: null, shown: false, selected: false, title: "", badge: "", tab: "", onTab: null, slot: 0, leaned: 0, x: 0, y: 0 };
  }

  /** Show or hide a pin and set what it says. */
  set(pin: Pin, name: string, visible: boolean, glass: boolean, selected: boolean): void {
    pin.selected = selected;
    if (!visible) {
      if (pin.shown) {
        pin.shown = false;
        this.shown.delete(pin);
        if (pin.element) pin.element.style.display = "none";
      }
      return;
    }
    let element = pin.element;
    if (!element) {
      element = pin.element = document.createElement("div");
      element.className = `pin ${pin.className}`;
      element.style.position = "absolute";
      element.setAttribute("draggable", "false");
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        pin.onClick();
      });
      element.addEventListener("dblclick", (event) => {
        event.stopPropagation();
        pin.onOpen();
      });
      element.style.display = "none"; // Until it is first placed.
      this.dom.append(element);
    }
    if (!pin.shown) {
      pin.shown = true;
      this.shown.add(pin);
    }
    const says = `${name}\n${pin.badge}\n${pin.tab}`;
    if (element.dataset.says !== says) {
      element.dataset.says = says;
      element.replaceChildren(name); // Text only, never HTML.
      if (pin.badge) {
        const more = document.createElement("button");
        more.className = "pin-more";
        more.textContent = pin.badge;
        more.title = "Open it: show what is inside";
        more.addEventListener("click", (event) => {
          event.stopPropagation();
          pin.onOpen();
        });
        element.append(more);
      }
      if (pin.tab && pin.onTab) {
        const tab = document.createElement("button");
        tab.className = "pin-tab";
        tab.append(pin.tab);
        const key = document.createElement("kbd");
        key.textContent = DETAILS_KEY.cap;
        tab.append(key);
        tab.title = `Its details (${DETAILS_KEY.label})`;
        tab.addEventListener("click", (event) => {
          event.stopPropagation();
          pin.onTab?.();
        });
        element.append(tab);
      }
    }
    if (pin.title && element.title !== pin.title) element.title = pin.title;
    element.classList.toggle("is-glass", glass);
    element.classList.toggle("is-selected", selected);
  }

  remove(pin: Pin): void {
    this.shown.delete(pin);
    pin.shown = false;
    pin.element?.remove();
    pin.element = null;
  }

  /** The pins on show, for decluttering. */
  visible(): Pin[] {
    return [...this.shown];
  }

  /** Move a pin to another slot (see pinSlots). */
  seat(pin: Pin, slot: number): void {
    if (pin.slot === slot) return;
    pin.slot = slot;
    if (pin.element) this.put(pin);
  }

  private put(pin: Pin): void {
    const slot = SLOTS[pin.slot] ?? SLOTS[0]!;
    if (pin.leaned !== pin.slot) {
      // The stalk always comes down on the anchor, wherever the name went.
      pin.leaned = pin.slot;
      pin.element!.style.setProperty("--stalk-x", `${-slot.x * 100}%`);
      pin.element!.style.setProperty("--stalk-lines", String(-1 - slot.y));
    }
    pin.element!.style.transform = `translate(${slot.x * 100}%,${slot.y * 100}%) translate(${pin.x.toFixed(1)}px,${pin.y.toFixed(1)}px)`;
  }

  /** Put every shown pin over its place. Nearer pins sit on top. */
  render(camera: THREE.Camera, width: number, height: number): void {
    for (const pin of this.shown) {
      const element = pin.element!;
      point.set(pin.at.x + pin.dx, pin.at.y + pin.dy, pin.at.z + pin.dz).project(camera);
      const visible = point.z >= -1 && point.z <= 1;
      element.style.display = visible ? "" : "none";
      if (!visible) continue;
      pin.x = (point.x * 0.5 + 0.5) * width;
      pin.y = (-point.y * 0.5 + 0.5) * height;
      this.put(pin);
      element.style.zIndex = String(Math.round((1 - point.z) * 100000));
    }
  }
}
