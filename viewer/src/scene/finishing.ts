// Finishing: how the scene is lit and how a drawn frame reaches the screen.
//
// Everything here follows the look knobs (scene/look.ts). With every knob at
// its today value the scene keeps today's two lights and is drawn straight to
// the screen, exactly as before. Otherwise it may add:
//
//   lights     a studio rig, or a soft room (image light) that metal mirrors
//   tone       a tone curve between light and screen colour
//   shadows    one shadow map, worked out only when the map changes (`bake`),
//              never while the camera moves, so moving costs nothing more
//   backdrop   a vignette behind the map, a mat under it
//   passes     after the scene is drawn (into its own target, then copied):
//              ambient occlusion and an outline, both read from the depth
//              the frame already has (no second drawing of the scene), glow on what is lit past white, and a
//              cheap smoothing pass
//
// The draw-call count a frame costs is the scene's own: no pass draws the
// scene again. Baking shadows draws it once more, when the map changes.
import * as THREE from "three";
import { exempt } from "./dataref";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { FXAAPass } from "three/addons/postprocessing/FXAAPass.js";
import { CopyShader } from "three/addons/shaders/CopyShader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { LOOK, plainDraw, type Look } from "./look";
import { room } from "../shapes/surfaces";
import { mixHex, type Theme } from "../style/themes";

/** An outline drawn where depth jumps: the silhouette of every shape against what is behind it. */
const OutlineShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    resolution: { value: new THREE.Vector2(1, 1) },
    cameraNear: { value: 0.1 },
    cameraFar: { value: 1000 },
    ink: { value: new THREE.Color(0x05070b) },
    strength: { value: 0.85 },
    thickness: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    #include <packing>
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform vec2 resolution;
    uniform float cameraNear;
    uniform float cameraFar;
    uniform vec3 ink;
    uniform float strength;
    uniform float thickness;
    varying vec2 vUv;
    float depthAt(vec2 uv) {
      float z = texture2D(tDepth, uv).x;
      return perspectiveDepthToViewZ(z, cameraNear, cameraFar);
    }
    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec2 px = thickness / resolution;
      float d = depthAt(vUv);
      float l = depthAt(vUv - vec2(px.x, 0.0));
      float r = depthAt(vUv + vec2(px.x, 0.0));
      float u = depthAt(vUv + vec2(0.0, px.y));
      float b = depthAt(vUv - vec2(0.0, px.y));
      // A jump in depth relative to how far away it is: the same weight of line near and far.
      float jump = max(max(abs(l - d), abs(r - d)), max(abs(u - d), abs(b - d))) / max(1e-3, -d);
      float edge = smoothstep(0.012, 0.04, jump);
      gl_FragColor = vec4(mix(base.rgb, ink, edge * strength), base.a);
    }`,
};

interface Rig {
  lights: THREE.Light[];
  /** The light that casts shadows, when shadows are on. */
  caster: THREE.DirectionalLight;
}

export class Finishing {
  private rig: Rig | null = null;
  private readonly rigGroup = new THREE.Group();
  private composer: EffectComposer | null = null;
  private target: THREE.WebGLRenderTarget | null = null;
  private passes: { render: ShaderPass; ao: GTAOPass | null; outline: ShaderPass | null; bloom: UnrealBloomPass | null; fxaa: FXAAPass | null } | null = null;
  private signature = "";
  private size = { w: 1, h: 1, ratio: 1 };
  private envMap: THREE.Texture | null = null;
  private vignette: THREE.Texture | null = null;
  private mat: THREE.Mesh | null = null;
  private blobs: THREE.InstancedMesh | null = null;
  private blobTexture: THREE.Texture | null = null;
  private bakeDue = true;
  private theme: Theme | null = null;
  private mode: "space" | "ground" = "ground";
  /** Where the map lies, for the shadow camera and the mat. Set by the scene when the map changes. */
  bounds = new THREE.Box3(new THREE.Vector3(-10, 0, -10), new THREE.Vector3(10, 1, 10));
  /** The height of the floor the map lies on, in ground mode. */
  floor = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    readonly scene: THREE.Scene,
    readonly camera: THREE.PerspectiveCamera,
  ) {
    this.rigGroup.name = "look-lights";
    scene.add(this.rigGroup);
    // The room is made once per renderer (a texture made on one GPU context cannot be read on another): metal
    // mirrors it whatever the light knob says.
    this.envMap = Finishing.roomFor(renderer);
    room.map = this.envMap;
  }

  private static rooms = new WeakMap<THREE.WebGLRenderer, THREE.Texture | null>();
  static roomFor(renderer: THREE.WebGLRenderer): THREE.Texture | null {
    if (Finishing.rooms.has(renderer)) return Finishing.rooms.get(renderer)!;
    let map: THREE.Texture | null = null;
    if (typeof document !== "undefined") {
      try {
        const pmrem = new THREE.PMREMGenerator(renderer);
        map = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        pmrem.dispose();
      } catch {
        map = null;
      }
    }
    Finishing.rooms.set(renderer, map);
    return map;
  }

  /** The look changed, or the theme: set lights, tone, background, shadows and passes again. */
  apply(theme: Theme, mode: "space" | "ground"): void {
    this.theme = theme;
    this.mode = mode;
    room.map = this.envMap;
    const look = LOOK;
    this.buildRig(look);
    const r = this.renderer;
    r.toneMapping = { none: THREE.NoToneMapping, neutral: THREE.NeutralToneMapping, filmic: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping }[look.tone];
    r.toneMappingExposure = look.tone === "filmic" ? 1.05 : look.tone === "agx" ? 1.25 : 1;
    this.scene.environment = look.light === "room" ? this.envMap : null;
    // The pick on the shape library page (light C): a sky at 0.75, a key at 1.4 and the room. On a whole map
    // the room at full strength washed boards and chips pale, so plastic takes half of it; metal mirrors all of it.
    this.scene.environmentIntensity = 0.5;
    // Shadows: one map, re-worked only when the map changes.
    const shadows = look.shadow === "soft" || look.shadow === "sun";
    r.shadowMap.enabled = shadows;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    this.backdrop(theme, look);
    this.bakeDue = true;
    // Programs depend on shadows and tone: every material must be compiled again.
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(m)) m.forEach((x) => (x.needsUpdate = true));
      else if (m) m.needsUpdate = true;
    });
    this.buildPasses(look);
  }

  private buildRig(look: Look): void {
    for (const light of this.rig?.lights ?? []) {
      this.rigGroup.remove(light);
      if (light instanceof THREE.DirectionalLight) light.shadow.map?.dispose();
      light.dispose();
    }
    const lights: THREE.Light[] = [];
    let caster: THREE.DirectionalLight;
    if (look.light === "studio") {
      lights.push(new THREE.HemisphereLight(0xffffff, 0x2a3550, 0.55));
      caster = new THREE.DirectionalLight(0xfff3e4, 2.1);
      caster.position.set(8, 14, 6);
      const fill = new THREE.DirectionalLight(0xcfe0ff, 0.65);
      fill.position.set(-10, 6, 4);
      const rim = new THREE.DirectionalLight(0xffffff, 0.9);
      rim.position.set(-4, 8, -12);
      lights.push(caster, fill, rim);
    } else if (look.light === "room") {
      lights.push(new THREE.HemisphereLight(0xffffff, 0x334466, 0.75));
      caster = new THREE.DirectionalLight(0xffffff, 1.4);
      caster.position.set(6, 14, 8);
      lights.push(caster);
    } else {
      lights.push(new THREE.HemisphereLight(0xffffff, 0x334466, 1.15));
      caster = new THREE.DirectionalLight(0xffffff, 1.5);
      caster.position.set(6, 12, 8);
      lights.push(caster);
    }
    if (look.shadow === "soft" || look.shadow === "sun") {
      // A little of the key stays where it was and casts nothing; the rest casts. The default view looks from the
      // front right, so a light from there would hide every shadow behind its part: the casting half comes from the
      // left. `soft`: from high up, blurred wide, a dark rim round the foot of each part. `sun`: lower, crisper,
      // tall parts throw a shadow across their neighbours.
      // A shadow only reads where the light it takes away is most of the light there: the sky fill drops and the
      // casting light carries most of the key.
      const soft = look.shadow === "soft";
      const top = new THREE.DirectionalLight(caster.color, caster.intensity * 1.25);
      top.position.copy(soft ? new THREE.Vector3(-5, 13, 3.5) : new THREE.Vector3(-9, 11, 5));
      caster.intensity *= 0.2;
      for (const light of lights) if (light instanceof THREE.HemisphereLight) light.intensity *= 0.45;
      lights.push(top);
      caster = top;
      caster.castShadow = true;
      caster.shadow.mapSize.set(soft ? 2048 : 4096, soft ? 2048 : 4096);
      caster.shadow.radius = soft ? 5 : 2;
      caster.shadow.blurSamples = 16;
      caster.shadow.intensity = soft ? 1 : 0.9;
      this.rigGroup.add(caster.target);
    }
    for (const light of lights) this.rigGroup.add(light);
    this.rig = { lights, caster };
    this.placeCaster();
  }

  /** Aim the shadow camera at the whole map. */
  private placeCaster(): void {
    const caster = this.rig?.caster;
    if (!caster?.castShadow) return;
    const centre = this.bounds.getCenter(new THREE.Vector3());
    const size = this.bounds.getSize(new THREE.Vector3());
    const reach = Math.max(4, Math.hypot(size.x, size.z) * 0.55 + size.y);
    const direction = (caster.userData.direction ??= caster.position.clone().normalize()) as THREE.Vector3;
    caster.target.position.copy(centre);
    caster.position.copy(centre).addScaledVector(direction, reach * 2);
    const cam = caster.shadow.camera as THREE.OrthographicCamera;
    cam.left = cam.bottom = -reach;
    cam.right = cam.top = reach;
    cam.near = 0.1;
    cam.far = reach * 4;
    cam.updateProjectionMatrix();
    // A light from straight above barely needs any bias; a slanted one on a big map needs more.
    caster.shadow.bias = -0.00002 * Math.max(1, reach / 20);
  }

  private backdrop(theme: Theme, look: Look): void {
    this.vignette?.dispose();
    this.vignette = null;
    if (this.mat) {
      this.scene.remove(this.mat);
      this.mat.geometry.dispose();
      (this.mat.material as THREE.Material).dispose();
      this.mat = null;
    }
    if (look.backdrop === "today" || typeof document === "undefined") {
      this.scene.background = new THREE.Color(theme.background);
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const g = canvas.getContext("2d")!;
    const inner = mixHex(theme.background, theme.tokens.ink ?? "#ffffff", theme.dark ? 0.07 : 0.03);
    const outer = mixHex(theme.background, "#000000", theme.dark ? 0.35 : 0.08);
    const gradient = g.createRadialGradient(256, 230, 20, 256, 256, 400);
    gradient.addColorStop(0, inner);
    gradient.addColorStop(0.55, theme.background);
    gradient.addColorStop(1, outer);
    g.fillStyle = gradient;
    g.fillRect(0, 0, 512, 512);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    this.vignette = texture;
    this.scene.background = texture;
    if (look.backdrop === "bench" && this.mode === "ground") {
      const material = new THREE.MeshStandardMaterial({ color: mixHex(theme.background, theme.tokens.ink ?? "#ffffff", theme.dark ? 0.06 : 0.02), roughness: 0.95, metalness: 0 });
      this.mat = new THREE.Mesh(new THREE.CircleGeometry(1, 96).rotateX(-Math.PI / 2), material);
      this.mat.name = "look-mat";
      exempt(this.mat, "shading");
      this.mat.receiveShadow = true;
      this.mat.raycast = () => {};
      this.mat.renderOrder = -1;
      this.scene.add(this.mat);
      this.placeMat();
    }
  }

  private placeMat(): void {
    if (!this.mat) return;
    const centre = this.bounds.getCenter(new THREE.Vector3());
    const size = this.bounds.getSize(new THREE.Vector3());
    this.mat.position.set(centre.x, this.bounds.min.y - 0.02, centre.z);
    this.mat.scale.setScalar(Math.max(size.x, size.z) * 1.4 + 20);
  }

  private buildPasses(look: Look): void {
    const signature = [look.ao, look.edges, look.glow, look.aa, look.tone].join("|");
    if (plainDraw(look)) {
      this.disposePasses();
      this.signature = signature;
      return;
    }
    if (signature === this.signature && this.composer) return;
    this.disposePasses();
    this.signature = signature;
    const { w, h, ratio } = this.size;
    // The scene is drawn once into its own target, which keeps the frame's depth. The passes read that depth but
    // never draw into the target that holds it (WebGL refuses to read and write one buffer at once).
    // Passes that read depth need it unsmoothed: a multisampled depth buffer does not resolve into a texture on
    // every GPU (it reads as empty, and AO and outlines vanish). Those looks smooth by drawing more pixels instead.
    const readsDepth = look.ao === "on" || look.edges === "outline";
    const depthTexture = new THREE.DepthTexture(w * ratio, h * ratio);
    // The target holds screen colour, exactly what the canvas would get: three treats it like the screen (tone
    // curve and sRGB written by every material, see-through plates blended in screen colour). A linear target
    // would blend plates in linear light and shift them warmer and stronger than the map draws without passes.
    this.target = new THREE.WebGLRenderTarget(w * ratio, h * ratio, { type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace, samples: readsDepth ? 0 : 4, depthTexture });
    (this.target as unknown as { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    const composer = new EffectComposer(this.renderer);
    composer.setPixelRatio(ratio);
    composer.setSize(w, h);
    const render = new ShaderPass(CopyShader, "scene");
    render.uniforms.tDiffuse!.value = this.target.texture;
    composer.addPass(render);
    let ao: GTAOPass | null = null;
    if (look.ao === "on") {
      // Depth from the scene pass: normals are worked out from it, so the scene is not drawn a second time.
      ao = new GTAOPass(this.scene, this.camera, w * ratio, h * ratio, { depthTexture: this.target.depthTexture! });
      ao.blendIntensity = 0.85;
      ao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.4, thickness: 1.2, scale: 1, samples: 12 });
      ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
      composer.addPass(ao);
    }
    let outline: ShaderPass | null = null;
    if (look.edges === "outline") {
      outline = new ShaderPass(OutlineShader);
      outline.uniforms.tDepth!.value = this.target.depthTexture;
      composer.addPass(outline);
    }
    let bloom: UnrealBloomPass | null = null;
    if (look.glow === "lights") {
      // Screen colour tops out at white: only what is lit to near white (picked, live, alerts) passes the threshold.
      bloom = new UnrealBloomPass(new THREE.Vector2(w * ratio, h * ratio), 0.35, 0.3, 0.8);
      composer.addPass(bloom);
    }
    // The frame is already screen colour: the last pass only copies it out.
    composer.addPass(new ShaderPass(CopyShader));
    let fxaa: FXAAPass | null = null;
    if (look.aa === "fast") {
      fxaa = new FXAAPass();
      composer.addPass(fxaa);
    }
    this.composer = composer;
    this.passes = { render, ao, outline, bloom, fxaa };
  }

  private disposePasses(): void {
    this.composer?.dispose();
    this.passes?.ao?.dispose();
    this.passes?.bloom?.dispose();
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    this.composer = null;
    this.passes = null;
    this.target = null;
  }

  setSize(w: number, h: number, ratio: number): void {
    this.size = { w, h, ratio };
    if (!this.composer || !this.passes) return;
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
    this.target?.setSize(w * ratio, h * ratio);
    this.passes.ao?.setSize(w * ratio, h * ratio);
    this.passes.outline?.uniforms.resolution!.value.set(w * ratio, h * ratio);
  }

  /** True when something besides shadows needs to know where the map lies (the mat under it, contact shadows). */
  get wantsBounds(): boolean {
    return this.mat !== null || LOOK.shadow === "contact";
  }

  /** True when the look puts a soft shadow under every part: the scene hands over their footprints (`contacts`). */
  get wantsFootprints(): boolean {
    return LOOK.shadow === "contact";
  }

  /**
   * `shadow: contact`: one soft dark blob under each part, all drawn in one call. A footprint is the part's
   * centre on the ground, its width and depth, and the height of its foot.
   */
  contacts(footprints: { x: number; z: number; w: number; d: number; y: number }[]): void {
    if (LOOK.shadow !== "contact" || typeof document === "undefined") {
      if (this.blobs) {
        this.scene.remove(this.blobs);
        this.blobs.dispose();
        this.blobs = null;
      }
      return;
    }
    if (!this.blobs || this.blobs.instanceMatrix.count < footprints.length) {
      if (this.blobs) {
        this.scene.remove(this.blobs);
        this.blobs.dispose();
      }
      const material = new THREE.MeshBasicMaterial({ map: this.blob(), transparent: true, opacity: this.theme?.dark === false ? 0.45 : 0.75, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
      this.blobs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), material, Math.max(64, Math.ceil(footprints.length * 1.25)));
      this.blobs.name = "look-contact-shadows";
      exempt(this.blobs, "shading");
      this.blobs.raycast = () => {};
      this.blobs.frustumCulled = false;
      this.blobs.renderOrder = 1;
      this.scene.add(this.blobs);
    }
    const m = new THREE.Matrix4();
    // A little larger than the part and nudged away from the key light, which comes from the front right.
    footprints.forEach((f, i) => {
      m.makeScale(f.w * 1.5 + 0.2, 1, f.d * 1.5 + 0.2).setPosition(f.x - 0.06, f.y + 0.004, f.z - 0.08);
      this.blobs!.setMatrixAt(i, m);
    });
    this.blobs.count = footprints.length;
    this.blobs.instanceMatrix.needsUpdate = true;
  }

  private blob(): THREE.Texture {
    if (this.blobTexture) return this.blobTexture;
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    const grad = g.createRadialGradient(64, 64, 10, 64, 64, 64);
    grad.addColorStop(0, "rgba(0,0,0,0.8)");
    grad.addColorStop(0.55, "rgba(0,0,0,0.45)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    this.blobTexture = new THREE.CanvasTexture(c);
    return this.blobTexture;
  }

  /** The map changed (parts moved, came or went): work the shadows out again on the next frame. */
  changed(bounds?: THREE.Box3): void {
    if (bounds && !bounds.isEmpty()) {
      const moved = !bounds.equals(this.bounds);
      this.bounds.copy(bounds);
      if (moved) {
        this.placeCaster();
        this.placeMat();
      }
    }
    this.bakeDue = true;
  }

  /** Mark what casts and takes a shadow, then let the renderer draw the shadow map once. */
  private bake(): void {
    if (!this.renderer.shadowMap.enabled) return;
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const m = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material;
      const solid = !m.transparent || m.opacity >= 0.6;
      // Lifted cards, prints and the picker's own things take no part: they are flat or not lit.
      const lit = m.type === "MeshStandardMaterial" || m.type === "MeshPhysicalMaterial" || m.type === "MeshLambertMaterial";
      mesh.castShadow = solid && lit && mesh !== this.mat;
      mesh.receiveShadow = lit;
    });
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Draw a frame. */
  draw(): void {
    const { camera } = this;
    if (this.bakeDue && this.renderer.shadowMap.enabled) {
      this.bakeDue = false;
      this.bake();
    }
    if (!this.composer || !this.passes) {
      this.renderer.render(this.scene, camera);
      return;
    }
    const { outline } = this.passes;
    if (outline) {
      outline.uniforms.cameraNear!.value = camera.near;
      outline.uniforms.cameraFar!.value = camera.far;
      outline.uniforms.resolution!.value.set(this.size.w * this.size.ratio, this.size.h * this.size.ratio);
      outline.uniforms.ink!.value.set(this.theme?.dark === false ? "#1b2230" : "#020306");
    }
    const r = this.renderer;
    r.setRenderTarget(this.target);
    r.clear();
    r.render(this.scene, camera);
    r.setRenderTarget(null);
    this.composer.render();
  }

  /** How many more pixels than the screen's the look asks for (`aa: super`). */
  static supersample(look: Look = LOOK): number {
    return look.aa === "super" ? 1.5 : 1;
  }
}
