// What is picked, hovered, related or pointed at, outlined: boxes a few pixels wide at any distance, and the light along a hovered link's route.
import * as THREE from "three";
import type { Stage } from "./stage";
import type { Theme } from "../style/themes";
import { exempt } from "./dataref";
import { Outline, RelatedOutlines, RouteLight } from "./highlights";

const UNIT_BOX = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));

export class Emphasis {
  // The selection's outline, the hovered part's (with a glow), and for a hovered link the light along its route and
  // rings on the two parts it joins (UI study, round 13).
  private readonly selectionBox = new Outline("selection", 3);
  private readonly hoverBox = new Outline("hover", 2.5, 7);
  private readonly routeLight = new RouteLight();
  private readonly routeEnds = [new Outline("hover", 2), new Outline("hover", 2)] as const;
  private readonly relatedBoxes = new RelatedOutlines();
  private readonly storyBox = exempt(new THREE.LineSegments(UNIT_BOX, new THREE.LineBasicMaterial({ transparent: true })), "flow-highlight");
  /** Parts outlined for a panel beside the map (the matrix): its own colour, or the selection's two. */
  private pointed: { id: string; role?: "uses" | "usedBy" }[] = [];

  constructor(private readonly stage: Stage) {
    this.selectionBox.visible = this.hoverBox.visible = this.storyBox.visible = false;
  }

  /** Everything this draws, for the scene. */
  get objects(): THREE.Object3D[] {
    return [this.selectionBox, this.hoverBox, this.routeLight, ...this.routeEnds, this.relatedBoxes, this.storyBox];
  }

  /** Take the theme's colours. */
  colour(theme: Theme): void {
    const accent = theme.tokens["accent-1"] ?? theme.tokens.ink ?? "#ffffff";
    this.selectionBox.color = accent;
    this.hoverBox.color = accent;
    this.routeLight.color = theme.tokens.ink ?? "#ffffff";
    for (const end of this.routeEnds) end.color = theme.tokens.ink ?? "#ffffff";
    (this.storyBox.material as THREE.LineBasicMaterial).color.set(theme.tokens.warn ?? "#ffc857");
  }

  /** Put every outline where its subject stands now. */
  place(): void {
    this.outline(this.selectionBox, this.stage.parts.selected, 1.12);
    const ref = this.stage.pointing.hoverActs ? this.stage.pointing.hoverRef : null;
    const whole = (ref?.type === "entity" && (ref.part ?? "body") === "body") || ref?.type === "start";
    const hovered = whole ? ref!.id : null;
    // A spot inside an opened part (a pad, a note, a file plate) is outlined itself, not the part it is in.
    const spot = ref && !whole ? this.stage.extras.boxOf(ref) : null;
    if (spot) this.hoverBox.over(spot.position, spot.size, 1.0);
    else this.outline(this.hoverBox, hovered !== this.stage.parts.selected ? hovered : null, 1.06);
    this.placeRouteLight();
    const accent = this.stage.theme.tokens["accent-1"] ?? "#ffffff";
    this.relatedBoxes.show(
      [...(this.pointed.length ? this.pointed : this.stage.parts.related)].flatMap(({ id, role }) => {
        const box = id === this.stage.parts.selected && !this.pointed.length ? null : this.stage.parts.boxOf(id);
        return box ? [{ position: box.position, size: box.size, color: role ? this.stage.links.roleColor(role) : accent }] : [];
      }),
    );
    this.placeStoryBox(this.stage.frame?.marker?.at ?? null);
  }

  highlight(items: { id: string; role?: "uses" | "usedBy" }[] | null): void {
    this.pointed = items ?? [];
    this.stage.invalidate();
  }

  private outline(box: Outline, id: string | null, grow: number): void {
    const target = id ? this.stage.parts.boxOf(id) : null;
    if (target) box.over(target.position, target.size, grow);
    else box.visible = false;
  }

  /** The link under the pointer (or the link a hovered port belongs to) lights along its route, and its two ends get rings. */
  private placeRouteLight(): void {
    const ref = this.stage.pointing.hoverRef;
    const record = ref?.type === "edge" ? this.stage.links.edges.get(ref.id) : undefined;
    if (!record || record.glass) {
      if (this.routeLight.visible) this.routeLight.hide();
      for (const end of this.routeEnds) end.visible = false;
      return;
    }
    this.routeLight.along(ref!.id, record.line.points);
    [record.edge.a, record.edge.b].forEach((id, i) => this.outline(this.routeEnds[i]!, id, 1.1));
  }

  /** The part a story is at, in a plain box that stays still while it is read. */
  private placeStoryBox(id: string | null): void {
    const target = id ? this.stage.parts.boxOf(id) : null;
    this.storyBox.visible = Boolean(target);
    if (!target) return;
    this.storyBox.position.copy(target.position);
    this.storyBox.scale.set(...target.size).multiplyScalar(1.2);
    (this.storyBox.material as THREE.LineBasicMaterial).opacity = 0.85;
  }

  dispose(): void {
    for (const o of [this.selectionBox, this.hoverBox, this.routeLight, ...this.routeEnds, this.relatedBoxes]) o.dispose();
  }
}
