// The bodies of the sky: one for each kind of part (Chris's picks, round 16).
//
//   code             a star: a white-hot core and a halo in its colour
//   datastore        a ringed planet, lit from one side: it holds things, it does not shine
//   endpoint         a ring portal: a bright upright ring with light inside, a way in and out
//   outside service  a distant spiral galaxy: far away, not part of ours
//   person           a ring station with a lit core: someone, not something that shines
//   entry point      a star sending out rings of light, like a nova shell, one per run
//   hub              a black hole with a turning disc: everything is drawn to it
//   file, contract   a small grey moon: a thing that is used
//   closed area      a cluster of small stars, one per thing inside (up to SKY.clusterMax)
//   beacon           a part most of the map links to: a star with a corona and rays, its links not drawn
//
// Size and brightness come from `mag` (0 to 1), set by the skin from how big
// the part is: bigger parts are larger and brighter, so the eye finds them first.
// Light is drawn as cards (constellation/glow.ts); solid bodies as meshes in
// plain materials, so a scene of thousands is a few draw calls.
import * as THREE from "three";
import { group } from "../shapes/kit";
import { num, str, type NodeShape, type Params } from "../shapes/types";
import { mixHex } from "../style/themes";
import { canvasTexture, card, seeded, skyTime } from "./glow";
import { SKY } from "./knobs";

/** Side of the box a body of this brightness fits in. */
export const bodySize = (p: Params): number => 0.35 + 0.6 * Math.min(1, Math.max(0, num(p, "mag", 0.5)));

const plain = new Map<string, THREE.Material>();
/** One material per colour and use, shared by every body that asks, so they draw as copies. */
function lit(color: string, glow = 0, rough = 0.6): THREE.Material {
  const key = `lit|${color}|${glow}|${rough}`;
  let m = plain.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.05, ...(glow ? { emissive: color, emissiveIntensity: glow } : {}) });
    m.userData.shared = true;
    plain.set(key, m);
  }
  return m;
}
function flat(color: string, opacity = 1, additive = false): THREE.Material {
  const key = `flat|${color}|${opacity}|${additive}`;
  let m = plain.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color, transparent: opacity < 1 || additive, opacity, depthWrite: !(opacity < 1 || additive), side: THREE.DoubleSide, ...(additive ? { blending: THREE.AdditiveBlending } : {}) });
    m.userData.shared = true;
    plain.set(key, m);
  }
  return m;
}
function line(color: string, opacity: number): THREE.LineBasicMaterial {
  const key = `line|${color}|${opacity}`;
  let m = plain.get(key) as THREE.LineBasicMaterial | undefined;
  if (!m) {
    m = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending });
    m.userData.shared = true;
    plain.set(key, m);
  }
  return m;
}
const geometries = new Map<string, THREE.BufferGeometry>();
function geo(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geometries.get(key);
  if (!g) {
    g = make();
    g.userData.shared = true;
    geometries.set(key, g);
  }
  return g;
}
const sphere = () => geo("sphere", () => new THREE.SphereGeometry(1, 18, 12));
const place = <T extends THREE.Object3D>(o: T, x: number, y: number, z: number, s = 1): T => {
  o.position.set(x, y, z);
  o.scale.setScalar(s);
  return o;
};

const colorOf = (p: Params) => str(p, "color", "#fff1d6");
const phaseOf = (p: Params) => num(p, "phase", 0);
/** The body's light is dimmed with its opacity (a ghosted thing is faint). */
const dim = (p: Params) => Math.min(1, num(p, "opacity", 1));

function bodyShape(build: (p: Params, s: number, color: string) => THREE.Object3D): NodeShape {
  return {
    category: "node",
    bounds: (p) => {
      const s = bodySize(p);
      return [s, s, s];
    },
    build: (p) => build(p, bodySize(p), colorOf(p)),
  };
}

/** The solid middle every body has, so it can be pointed at and clicked. */
const core = (color: string, r: number) => place(new THREE.Mesh(sphere(), flat(mixHex(color, "#ffffff", 0.55))), 0, 0, 0, r);

export const star = bodyShape((p, s, color) => group(core(color, s * 0.2), card("halo", color, s * 2.6, 0, dim(p))));

export const planet = bodyShape((p, s, color) => {
  const r = s * 0.36;
  const ring = new THREE.Mesh(geo("planet-ring", () => new THREE.RingGeometry(1.45, 2.2, 48)), flat(mixHex(color, "#ffffff", 0.3), 0.55));
  ring.scale.setScalar(r);
  ring.rotation.set(-Math.PI / 2 + 0.45, 0.3, 0);
  return group(place(new THREE.Mesh(sphere(), lit(color, 0.25)), 0, 0, 0, r), ring, card("halo", color, s * 1.6, 0, 0.45 * dim(p)));
});

export const portal = bodyShape((p, s, color) => {
  const r = s * 0.42;
  const torus = new THREE.Mesh(geo("portal", () => new THREE.TorusGeometry(1, 0.1, 8, 40)), flat(mixHex(color, "#ffffff", 0.3)));
  torus.scale.setScalar(r);
  return group(torus, core(color, s * 0.1), card("ring", color, r * 2.9, 0, dim(p)), card("halo", color, s * 1.2, 0, 0.6 * dim(p)));
});

const spiralTexture = () =>
  canvasTexture("spiral", 128, (g, s) => {
    const R = seeded(0.71);
    for (let k = 0; k < 900; k++) {
      const arm = k % 2;
      const t = R() * 3.2;
      const rr = (t / 3.2) * s * 0.46;
      const a = arm * Math.PI + t * 1.6 + (R() - 0.5) * 0.5;
      g.fillStyle = `rgba(255,255,255,${0.15 + R() * 0.35})`;
      g.fillRect(s / 2 + Math.cos(a) * rr, s / 2 + Math.sin(a) * rr * 0.9, 1.4, 1.4);
    }
    const c = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s * 0.16);
    c.addColorStop(0, "rgba(255,250,235,1)");
    c.addColorStop(1, "rgba(255,250,235,0)");
    g.fillStyle = c;
    g.fillRect(0, 0, s, s);
  });
const spirals = new Map<string, THREE.Material>();
export const farGalaxy = bodyShape((p, s, color) => {
  const tint = mixHex(color, "#ffffff", 0.35);
  let m = spirals.get(tint);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ map: spiralTexture(), color: tint, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    m.userData.shared = true;
    spirals.set(tint, m);
  }
  const disc = new THREE.Mesh(geo("plane", () => new THREE.PlaneGeometry(1, 1)), m);
  disc.scale.setScalar(s * 2.2);
  disc.rotation.set(-Math.PI / 2 + 0.6, 0, 0.8);
  disc.userData.decoration = true;
  return group(core(color, s * 0.08), disc);
});

export const station = bodyShape((p, s, color) => {
  const r = s * 0.42;
  const metal = lit("#c9d6e6", 0, 0.4);
  const ring = new THREE.Mesh(geo("station-ring", () => new THREE.TorusGeometry(1, 0.16, 8, 28)), metal);
  ring.scale.setScalar(r);
  ring.rotation.x = Math.PI / 2 - 0.35;
  const spoke = new THREE.Mesh(geo("unit-box", () => new THREE.BoxGeometry(1, 1, 1)), metal);
  spoke.scale.set(r * 2, r * 0.08, r * 0.08);
  spoke.rotation.x = -0.35;
  return group(ring, spoke, place(new THREE.Mesh(sphere(), lit(color, 0.6)), 0, 0, 0, r * 0.32), card("halo", color, s * 0.9, 0, 0.5 * dim(p)));
});

export const nova = bodyShape((p, s, color) => group(core(color, s * 0.2), card("halo", color, s * 2.4, 0, dim(p)), card("nova", color, s * 4.2, phaseOf(p), dim(p))));

const discTexture = () =>
  canvasTexture("accretion", 128, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, s * 0.2, s / 2, s / 2, s / 2);
    r.addColorStop(0, "rgba(255,255,255,0)");
    r.addColorStop(0.08, "rgba(255,250,235,1)");
    r.addColorStop(0.35, "rgba(255,190,110,.75)");
    r.addColorStop(0.7, "rgba(255,120,60,.25)");
    r.addColorStop(1, "rgba(255,90,40,0)");
    g.fillStyle = r;
    g.fillRect(0, 0, s, s);
    const R = seeded(0.53);
    g.globalCompositeOperation = "destination-out";
    for (let k = 0; k < 40; k++) {
      const a = R() * 6.28;
      g.strokeStyle = `rgba(0,0,0,${R() * 0.35})`;
      g.lineWidth = 1 + R() * 2;
      g.beginPath();
      g.arc(s / 2, s / 2, s * (0.25 + R() * 0.22), a, a + 0.6 + R());
      g.stroke();
    }
  });
const discs = new Map<string, THREE.ShaderMaterial>();
/** The accretion disc turns: its texture is turned in the shader by the sky's clock, so it stays a copy. */
function discMaterial(color: string): THREE.ShaderMaterial {
  let m = discs.get(color);
  if (!m) {
    m = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: discTexture() }, uColor: { value: new THREE.Color(mixHex(color, "#ffd9a8", 0.6)) }, uTime: skyTime },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; vec4 p = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          p = instanceMatrix * p;
        #endif
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * p; }`,
      fragmentShader: `uniform sampler2D uMap; uniform vec3 uColor; uniform float uTime; varying vec2 vUv;
        void main() { vec2 c = vUv - 0.5; float a = uTime * 0.8; c = mat2(cos(a), -sin(a), sin(a), cos(a)) * c; vec4 t = texture2D(uMap, c + 0.5); gl_FragColor = vec4(uColor * t.rgb * t.a, 1.0); }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    m.userData.shared = true;
    discs.set(color, m);
  }
  return m;
}

export const blackHole = bodyShape((p, s, color) => {
  const r = s * 0.2;
  const disc = new THREE.Mesh(geo("plane", () => new THREE.PlaneGeometry(1, 1)), discMaterial(color));
  disc.scale.setScalar(r * 9);
  disc.rotation.x = -Math.PI / 2 + 0.32;
  disc.userData.decoration = true;
  return group(place(new THREE.Mesh(sphere(), flat("#000000")), 0, 0, 0, r), disc, card("ring", "#ffe2b8", r * 3.2, 0, 0.9 * dim(p)));
});

// Wrapped in a group: the node template sets the root's scale, which would undo the sphere's own.
export const moon = bodyShape((p, s) => group(place(new THREE.Mesh(sphere(), lit("#b9c0cc", 0, 0.95)), 0, 0, 0, s * 0.32)));

/** A closed area: a ball of small stars, one per thing inside, so a big closed area looks big and full. */
export const cluster: NodeShape = {
  category: "node",
  bounds: (p) => {
    const s = clusterSize(p);
    return [s, s * 0.75, s];
  },
  build(p) {
    const color = colorOf(p);
    const count = Math.max(1, Math.min(SKY.clusterMax, Math.round(num(p, "count", 1))));
    const s = clusterSize(p);
    const R = seeded(num(p, "seed", 0.5));
    const out = group(core(color, Math.min(0.25, s * 0.08)), card("halo", color, s * 1.6, 0, 0.3 * dim(p)));
    const g = () => (R() + R() + R() - 1.5) / 1.5;
    const tints = [color, mixHex(color, "#ffffff", 0.2), mixHex(color, "#ffffff", 0.4)];
    for (let k = 0; k < count; k++) {
      // Three tints, not a random one each: a card's colour is its material, and each material is a draw.
      const c = card("halo", tints[Math.floor(R() * 3)]!, 0.16 + R() * 0.22, 0, 0.9 * dim(p));
      c.position.set((g() * s) / 2, (g() * s * 0.6) / 2, (g() * s) / 2);
      out.add(c);
    }
    return out;
  },
};
/** A cluster is as wide as the square root of what it holds: 30 things are about twice the size of 8. */
export const clusterSize = (p: Params): number => 0.8 + 0.4 * Math.sqrt(Math.min(120, Math.max(1, num(p, "count", 1))));

/** A beacon: a part a large share of the map links to. Its links are not drawn; its corona and rays say how many use it. */
export const beacon = bodyShape((p, s, color) => {
  const users = Math.max(0, num(p, "users", 0));
  const corona = s * (1.4 + 0.35 * Math.sqrt(users));
  const out = group(core(color, s * 0.22), card("halo", color, s * 2.8, 0, dim(p)), card("halo", color, corona * 2.2, 0, 0.35 * dim(p)), card("spikes", color, corona * 1.6, 0, 0.45 * dim(p)));
  const count = Math.min(24, 4 + Math.round(users / 2));
  const points: number[] = [];
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2;
    const l = corona * (0.5 + 0.4 * ((Math.sin(k * 12.9898) * 43758.5453) % 1 + 1) % 1);
    points.push(Math.cos(a) * s * 0.3, 0, Math.sin(a) * s * 0.3, Math.cos(a) * l, 0, Math.sin(a) * l);
  }
  const rays = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(points, 3)), line(color, 0.18));
  rays.userData.decoration = true;
  out.add(rays);
  return out;
});
