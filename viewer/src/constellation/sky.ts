// The sky behind a constellation map, and the clock its light runs on.
//
//   Milky Way  a tilted band of faint stars and two-tone gas far behind the
//              map. It rides with the camera, so turning shows it slide past
//              but flying never reaches it: it reads as infinitely far away.
//   clock      sets `skyTime` every drawn frame, so pulsing stars, novae and
//              black hole discs move. While the layout is in use the overlay
//              is `active`, which keeps the scene drawing. On a browser that
//              paints in software (graphics acceleration off) every frame is
//              expensive, so there the sky holds still: the map stays smooth
//              to turn and nothing is lost but the twinkle.
//
// It is an overlay (SceneView.addOverlay), so it adds no node and nothing to
// click; it is shown only while `showing()` says the constellation layout is
// the one on screen.
import * as THREE from "three";
import { exempt } from "../scene/dataref";
import type { SceneOverlay } from "../scene/SceneView";
import { glowMaterial, seeded, skyTime } from "./glow";
import "./sky.css";

export interface SkyStage {
  addOverlay(overlay: SceneOverlay): () => void;
  graphics(): { software: boolean };
}

/** Star sizes in pixels: a few tiers, each one draw. */
const TIERS = [1.2, 1.8, 2.6];
const BAND = ["#cfdcff", "#fff1d8", "#ffd0b0"];
const GAS = ["#3a4f8f", "#5a3f6f"];

function milkyWay(): THREE.Group {
  const R = seeded(0.731);
  const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(1.05, 0.4, 0.25));
  const tiers = TIERS.map(() => ({ at: [] as number[], color: [] as number[] }));
  const c = new THREE.Color();
  const add = (v: THREE.Vector3, hex: string, light: number) => {
    const tier = tiers[Math.min(TIERS.length - 1, Math.floor(R() * R() * TIERS.length * 1.6))]!;
    tier.at.push(v.x, v.y, v.z);
    // Additive, so a dimmer colour is a fainter star.
    c.set(hex).multiplyScalar(light);
    tier.color.push(c.r, c.g, c.b);
  };
  // The band: thick in the middle, thinning to its edges.
  for (let i = 0; i < 7000; i++) {
    const a = R() * Math.PI * 2;
    const w = (R() + R() + R() - 1.5) * 0.16;
    const v = new THREE.Vector3(Math.cos(a), w, Math.sin(a)).normalize().applyQuaternion(tilt).multiplyScalar(300 + R() * 250);
    const warm = R();
    add(v, BAND[warm < 0.6 ? 0 : warm < 0.85 ? 1 : 2]!, 0.2 + R() * 0.4);
  }
  // Scattered stars all round, so the rest of the sky is not empty.
  for (let i = 0; i < 1200; i++) {
    const v = new THREE.Vector3(R() * 2 - 1, R() * 2 - 1, R() * 2 - 1).normalize().multiplyScalar(320 + R() * 300);
    add(v, R() < 0.7 ? "#dfe8ff" : "#ffe9c9", 0.3 + R() * 0.6);
  }
  const out = new THREE.Group();
  tiers.forEach((tier, k) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(tier.at, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(tier.color, 3));
    const points = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({ size: TIERS[k]!, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
    );
    points.frustumCulled = false;
    points.raycast = () => {}; // Never what the pointer is on.
    out.add(points);
  });
  // Gas along the band: a few big cards in two colours, one draw each.
  const matrix = new THREE.Matrix4();
  for (const [k, color] of GAS.entries()) {
    const n = 20;
    const gas = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), glowMaterial("gas", color, 0.5), n);
    for (let i = 0; i < n; i++) {
      const a = ((i * 2 + k) / (n * 2)) * Math.PI * 2 + R() * 0.1;
      const v = new THREE.Vector3(Math.cos(a), (R() - 0.5) * 0.12, Math.sin(a)).normalize().applyQuaternion(tilt).multiplyScalar(500);
      const s = 140 + R() * 120;
      gas.setMatrixAt(i, matrix.compose(v, new THREE.Quaternion(), new THREE.Vector3(s, s, 0.5)));
    }
    gas.frustumCulled = false;
    gas.raycast = () => {};
    out.add(gas);
  }
  return out;
}

/** Mounts the sky. `showing` says whether the constellation layout is on screen. Returns its removal. */
export function mountSky(stage: SkyStage, showing: () => boolean): () => void {
  const object = exempt(new THREE.Group(), "backdrop");
  let band: THREE.Group | null = null;
  // A software painter redraws the whole page for every twinkle: there the sky holds still.
  const still = stage.graphics().software;
  let on = false;
  const overlay: SceneOverlay = {
    object,
    get active() {
      return on && !still;
    },
    place(t, _anchors, camera) {
      const was = on;
      on = showing();
      object.visible = on;
      // Names in star chart type (sky.css) while the sky is up.
      if (on !== was && typeof document !== "undefined") {
        const layer = document.querySelector(".pin-layer");
        layer?.classList.toggle("is-sky", on);
        // A chart names its areas first; its stars take what room is left.
        layer?.classList.toggle("areas-first", on);
      }
      if (!on) return;
      // Usually made already, while the page was idle.
      if (!band) object.add((band = milkyWay()));
      skyTime.value = t;
      object.position.copy(camera);
    },
    dispose() {
      object.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        if (m.material && !(m.material as THREE.Material).userData?.shared) (m.material as THREE.Material).dispose();
      });
    },
  };
  // Made while the page is idle, so the first switch to the sky does not wait for it.
  const idle = (globalThis as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (idle) idle(() => band ?? object.add((band = milkyWay())), { timeout: 5000 });
  return stage.addOverlay(overlay);
}
