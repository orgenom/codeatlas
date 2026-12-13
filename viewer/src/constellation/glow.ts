// Light in the sky: halos, rings, gas and dust, drawn as flat cards that
// always face the camera.
//
// A card is a plain quad in a shared geometry, so the scene draws every card
// of one look as copies in one call (scene/instances.ts). The turning to face
// the camera happens in the vertex shader, from the copy's own matrix: nothing
// is turned on the CPU, however many stars there are.
//
// A card's matrix carries two numbers the shader reads: its x and y scale are
// its size, and its z scale (which a flat card has no use for) is its phase, so
// two pulsing stars built from different looks do not pulse together.
//
// Motion reads one shared clock (`skyTime`), set once a frame by the sky
// overlay (constellation/sky.ts) while the layout is in use.
import * as THREE from "three";

/** Seconds, for every moving card. The sky overlay sets it each frame. */
export const skyTime = { value: 0 };

/** The looks of light. `disc` is the one that does not face the camera: it lies as it was turned (a black hole's disc). */
export type Glow = "halo" | "pulse" | "nova" | "ring" | "gas" | "dust" | "spikes" | "disc";

const textures = new Map<string, THREE.Texture | null>();

/** A texture drawn on a canvas once. Null where there is no canvas (tests). */
export function canvasTexture(name: string, size: number, draw: (g: CanvasRenderingContext2D, s: number) => void): THREE.Texture | null {
  if (textures.has(name)) return textures.get(name)!;
  let made: THREE.Texture | null = null;
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const g = canvas.getContext("2d");
    if (g) {
      draw(g, size);
      made = new THREE.CanvasTexture(canvas);
      made.colorSpace = THREE.SRGBColorSpace;
    }
  }
  textures.set(name, made);
  return made;
}

/** A deterministic stream of numbers in [0, 1). */
export function seeded(seed: number): () => number {
  let s = Math.floor((seed % 1) * 2147483646) + 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const gasTexture = () =>
  canvasTexture("gas", 128, (g, s) => {
    const R = seeded(0.37);
    for (let k = 0; k < 26; k++) {
      const x = s / 2 + (R() - 0.5) * s * 0.45;
      const y = s / 2 + (R() - 0.5) * s * 0.45;
      const r = s * (0.12 + R() * 0.3);
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(255,255,255,${0.05 + R() * 0.07})`);
      gr.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = gr;
      g.fillRect(0, 0, s, s);
    }
    const m = g.createRadialGradient(s / 2, s / 2, s * 0.2, s / 2, s / 2, s / 2);
    m.addColorStop(0, "rgba(0,0,0,0)");
    m.addColorStop(1, "rgba(0,0,0,1)");
    g.globalCompositeOperation = "destination-out";
    g.fillStyle = m;
    g.fillRect(0, 0, s, s);
  });

const spikeTexture = () =>
  canvasTexture("spikes", 128, (g, s) => {
    for (const [dx, dy, w] of [[1, 0, 1], [0, 1, 1]] as const) {
      const gr = g.createLinearGradient(s / 2 - (dx * s) / 2, s / 2 - (dy * s) / 2, s / 2 + (dx * s) / 2, s / 2 + (dy * s) / 2);
      gr.addColorStop(0, "rgba(255,255,255,0)");
      gr.addColorStop(0.5, `rgba(255,255,255,${0.9 * w})`);
      gr.addColorStop(1, "rgba(255,255,255,0)");
      g.strokeStyle = gr;
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(s / 2 - (dx * s) / 2, s / 2 - (dy * s) / 2);
      g.lineTo(s / 2 + (dx * s) / 2, s / 2 + (dy * s) / 2);
      g.stroke();
    }
  });

// The shapes of light, worked out per pixel: d is the distance from the card's middle (0 to 1).
const SHAPES: Record<Glow, string> = {
  // A white-hot core and a soft halo in the colour.
  halo: `float c = smoothstep(0.22, 0.05, d); float h = exp(-d * d * 5.0) * 0.6; a = (c + h); col = mix(uColor, vec3(1.0), c * 0.75);`,
  // As halo, swelling and fading on a beat.
  pulse: `float k = 0.75 + 0.25 * sin(uTime * 2.6 + vPhase * 6.2832); float c = smoothstep(0.22, 0.05, d); float h = exp(-d * d * 5.0) * 0.6 * k; a = (c + h) * k; col = mix(uColor, vec3(1.0), c * 0.75);`,
  // A ring of light leaving the middle, once a run, like a nova shell.
  nova: `float f = fract(uTime / 2.6 + vPhase); float r = f * 0.92; float w = 0.05 + 0.05 * f; a = smoothstep(w, 0.0, abs(d - r)) * (1.0 - f) * (1.0 - f) * 0.9; col = mix(uColor, vec3(1.0), 0.4);`,
  // A soft ring: the light inside a portal.
  ring: `a = smoothstep(0.18, 0.0, abs(d - 0.72)) * 0.8 + exp(-d * d * 9.0) * 0.25; col = mix(uColor, vec3(1.0), 0.25);`,
  // Gas: the soft cloud texture.
  gas: `vec4 t = texture2D(uMap, vUv); a = t.a * (1.0 - smoothstep(0.7, 1.0, d)); col = uColor;`,
  // A speck of dust that brightens as a wave passes it toward the link's target.
  dust: `float f = fract(vPhase - uTime * 0.35); float k = 0.25 + 0.75 * pow(1.0 - f, 6.0); float c = exp(-d * d * 9.0); a = c * k; col = mix(uColor, vec3(1.0), 0.3);`,
  // A bright star's light spikes.
  spikes: `vec4 t = texture2D(uMap, vUv); a = t.a; col = mix(uColor, vec3(1.0), 0.4);`,
  // An accretion disc: its texture turned by the clock, lit in the colour.
  disc: `vec2 c = vUv - 0.5; float r = uTime * 0.8; c = mat2(cos(r), -sin(r), sin(r), cos(r)) * c; vec4 t = texture2D(uMap, c + 0.5); a = t.a; col = uColor * t.rgb;`,
};
/** Every look is one branch of one program: a program is compiled the first time it is drawn, and on a first switch to the sky that wait is what is felt. */
const KINDS = Object.keys(SHAPES) as Glow[];

const VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uFlat;
  varying vec2 vUv;
  varying float vPhase;
  void main() {
    vUv = uv;
    mat4 m = modelMatrix;
    #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
    #endif
    vPhase = length(m[2].xyz);
    if (uFlat > 0.5) {
      gl_Position = projectionMatrix * viewMatrix * m * vec4(position, 1.0);
      return;
    }
    vec4 middle = viewMatrix * m * vec4(0.0, 0.0, 0.0, 1.0);
    vec2 size = vec2(length(m[0].xyz), length(m[1].xyz));
    middle.xy += position.xy * size;
    gl_Position = projectionMatrix * middle;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  uniform int uKind;
  uniform sampler2D uMap;
  varying vec2 vUv;
  varying float vPhase;
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    if (d > 1.0) discard;
    float a = 0.0;
    vec3 col = uColor;
    ${KINDS.map((k, i) => `${i ? "else " : ""}if (uKind == ${i}) { ${SHAPES[k]} }`).join("\n    ")}
    a *= uOpacity;
    if (a < 0.003) discard;
    gl_FragColor = vec4(col * a, 1.0);
  }
`;

const materials = new Map<string, THREE.ShaderMaterial>();

/**
 * The material for one look of light in one colour. Made once and shared, so
 * every card of that look is one draw call. Additive: light adds to light.
 */
export function glowMaterial(shape: Glow, color: string, opacity = 1, texture: THREE.Texture | null = null): THREE.ShaderMaterial {
  const key = `${shape}|${color}|${opacity.toFixed(2)}|${texture?.id ?? ""}`;
  let material = materials.get(key);
  if (!material) {
    const map = texture ?? (shape === "gas" ? gasTexture() : shape === "spikes" ? spikeTexture() : null);
    material = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(color) },
        uOpacity: { value: opacity },
        uTime: skyTime,
        uMap: { value: map },
        uKind: { value: KINDS.indexOf(shape) },
        uFlat: { value: shape === "disc" ? 1 : 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    material.userData.shared = true;
    materials.set(key, material);
  }
  return material;
}

/** The one quad every card is a copy of. */
const QUAD = new THREE.PlaneGeometry(1, 1);
QUAD.userData.shared = true;

/**
 * A card of light: `size` across, facing the camera, with a phase in [0, 1)
 * for looks that move. Decoration, so it is never what a click lands on, and it
 * is put away when its owner turns to glass.
 */
export function card(shape: Glow, color: string, size: number, phase = 0, opacity = 1): THREE.Mesh {
  const mesh = new THREE.Mesh(QUAD, glowMaterial(shape, color, opacity));
  // The z scale carries the phase. It must not be 0, or the matrix cannot be taken apart.
  mesh.scale.set(size, size, 0.001 + (((phase % 1) + 1) % 1) * 0.998);
  mesh.userData.decoration = true;
  return mesh;
}

/** One card of a batch: where it stands, how big it is, its phase. */
export interface Speck {
  x: number;
  y: number;
  z: number;
  size: number;
  phase?: number;
}

const speckMatrix = new THREE.Matrix4();
const speckAt = new THREE.Vector3();
const speckScale = new THREE.Vector3();
const NO_TURN = new THREE.Quaternion();

/**
 * Many cards of one look as one instanced mesh, for a galaxy's dust or a
 * cluster's stars. Thousands of separate cards cost a scene object each to make
 * and to flatten; a batch is one, and is flattened into the same copies.
 */
export function specks(shape: Glow, color: string, opacity: number, list: Speck[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(QUAD, glowMaterial(shape, color, opacity), Math.max(1, list.length));
  list.forEach((s, i) => {
    const phase = 0.001 + ((((s.phase ?? 0) % 1) + 1) % 1) * 0.998;
    mesh.setMatrixAt(i, speckMatrix.compose(speckAt.set(s.x, s.y, s.z), NO_TURN, speckScale.set(s.size, s.size, phase)));
  });
  mesh.count = list.length;
  mesh.userData.decoration = true;
  return mesh;
}
