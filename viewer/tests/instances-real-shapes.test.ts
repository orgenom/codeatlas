// What real atlases draw that a synthetic one does not: boxes set off-centre,
// outlines of round parts, people that face the camera, shapes that move
// themselves. Each must end up as copies of a shared shape, or a real map
// costs a draw per thing again.
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { InstanceStore, partsOf, stillParts } from "../src/scene/instances";

const look = () => new THREE.MeshStandardMaterial({ color: "#336699" });

describe("real shapes are drawn as copies", () => {
  it("a box moved off-centre is the unit box", () => {
    const a = partsOf(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 3).translate(4, 5, 6), look()))!;
    const b = partsOf(new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1), look()))!;
    expect(a.geometry[0]).toBe(b.geometry[0]);
    expect(a.material[0]).toBe(b.material[0]);
    // Its copy sits where the box was moved to.
    expect([...a.local.slice(12, 15)]).toEqual([4, 5, 6]);
  });

  it("outlines of round parts of any size share one shape", () => {
    const edge = new THREE.LineBasicMaterial({ color: "#ffffff" });
    const one = partsOf(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.CylinderGeometry(1, 1, 2, 24), 28), edge))!;
    const two = partsOf(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.CylinderGeometry(0.3, 0.3, 5, 24), 28), edge))!;
    expect(one.geometry[0]).toBe(two.geometry[0]);
  });

  it("a cut-out that faces the camera is a copy the store turns", () => {
    const group = new THREE.Group();
    const person = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.1), look());
    person.userData.billboard = true;
    person.onBeforeRender = () => {};
    person.position.set(0, 1, 0);
    group.add(person, new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 1), look()));
    const parts = partsOf(group)!;
    expect(parts).not.toBeNull();
    expect([...parts.turn!]).toEqual([0, -1]);
    const store = new InstanceStore();
    store.put("p", parts, null, false, 10, 0, 0);
    store.face(new THREE.Vector3(20, 0, 0)); // The camera is along +x from it.
    store.sync();
    const mesh = store.object.children[0] as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    mesh.getMatrixAt(0, m);
    // The cut-out's flat face (its z axis) now points along +x, and it stands at the owner plus its pivot.
    const z = new THREE.Vector3().setFromMatrixColumn(m, 2).normalize();
    expect(z.x).toBeCloseTo(1);
    expect(new THREE.Vector3().setFromMatrixPosition(m).toArray()).toEqual([10, 1, 0]);
  });

  it("only what a self-moving shape really moves keeps an object of its own", () => {
    const group = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), look());
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial({ transparent: true }));
    group.add(body, lamp);
    const tick = (t: number) => ((lamp.material as THREE.MeshBasicMaterial).opacity = (t * 3) % 1 < 0.15 ? 1 : 0.1);
    const rest = stillParts(group, tick)!;
    expect(rest.count).toBe(1);
    expect(body.layers.mask).toBe(0);
    expect(lamp.layers.mask).not.toBe(0);
  });
});
