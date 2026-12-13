import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { InstanceStore, partsOf } from "../src/scene/instances";

/** A thing drawn as one box. */
function box(): NonNullable<ReturnType<typeof partsOf>> {
  const group = new THREE.Group();
  group.add(new THREE.Mesh(UNIT, LOOK));
  return partsOf(group)!;
}
const UNIT = new THREE.BoxGeometry(1, 1, 1);
const LOOK = new THREE.MeshBasicMaterial({ color: 0x336699 });

/** The one draw the boxes share, with what is waiting to be handed to the graphics card. */
function draw(store: InstanceStore): THREE.InstancedMesh {
  return store.object.children[0] as THREE.InstancedMesh;
}
const runs = (attribute: THREE.BufferAttribute) => attribute.updateRanges.map((r) => [r.start / attribute.itemSize, r.count / attribute.itemSize]);

describe("which copies are handed to the graphics card", () => {
  it("is only the ones that changed", () => {
    const store = new InstanceStore();
    for (let i = 0; i < 1000; i++) store.put(`k${i}`, box(), { type: "entity", id: `e${i}` }, false, i, 0, 0);
    store.sync();
    const mesh = draw(store);
    expect(mesh.count).toBe(1000);
    // The first hand-over is of every copy in use (the draw grew to hold them).
    expect(runs(mesh.instanceMatrix)).toEqual([[0, 1000]]);
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceColor!.clearUpdateRanges();

    store.place("k500", 500, 3, 0);
    store.sync();
    expect(draw(store)).toBe(mesh);
    expect(runs(mesh.instanceMatrix)).toEqual([[500, 1]]);
    // Nothing changed colour, so no colours are sent.
    expect(runs(mesh.instanceColor!)).toEqual([]);
    expect((mesh.instanceMatrix.array as Float32Array)[500 * 16 + 13]).toBe(3);
  });

  it("covers the copy that takes a freed place", () => {
    const store = new InstanceStore();
    for (let i = 0; i < 100; i++) store.put(`k${i}`, box(), { type: "entity", id: `e${i}` }, false, i, 0, 0);
    store.sync();
    const mesh = draw(store);
    mesh.instanceMatrix.clearUpdateRanges();
    store.drop("k10");
    store.sync();
    expect(mesh.count).toBe(99);
    expect(runs(mesh.instanceMatrix)).toEqual([[10, 1]]);
    // The last copy moved into place 10.
    expect((mesh.instanceMatrix.array as Float32Array)[10 * 16 + 12]).toBe(99);
    expect((mesh.userData.refs as { id: string }[])[10]!.id).toBe("e99");
  });

  it("tells the picker which copies changed, and gives up listing when there are too many", () => {
    const store = new InstanceStore();
    for (let i = 0; i < 5000; i++) store.put(`k${i}`, box(), { type: "entity", id: `e${i}` }, false, i, 0, 0);
    store.sync();
    const mesh = draw(store);
    expect(mesh.userData.refsPartial).toBe(true);
    // New buffer: everything.
    expect(mesh.userData.refsRanges).toBeNull();
    // The picker painted them all and starts a list.
    mesh.userData.refsRanges = [];
    store.place("k7", 7, 1, 0);
    store.place("k4000", 4000, 1, 0);
    store.sync();
    expect(mesh.userData.refsRanges).toEqual([7, 7, 4000, 4000]);
    // Copies all over the draw: one hand-over of the lot, and the picker is told the same.
    for (let i = 0; i < 5000; i += 100) store.place(`k${i}`, i, 2, 0);
    store.sync();
    expect(mesh.userData.refsRanges).toBeNull();
    expect(runs(mesh.instanceMatrix).at(-1)).toEqual([0, 5000]);
  });
});
