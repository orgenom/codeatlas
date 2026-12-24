// New shader programs, compiled while the last frame stays on screen.
//
// A new kind of material (a layout's first visit, say) needs a program the card compiles the first time it is
// drawn, and that draw waits for it. Where the browser can compile in the background
// (KHR_parallel_shader_compile), the frame is held until its programs are ready instead.
import * as THREE from "three";
import type { Stage } from "./stage";

export class CompileAside {
  /** Something may be drawn with a material the card has not seen (a new frame, a new look). */
  mayBeNew = false;
  compiling: Promise<void> | null = null;
  private readonly supported: boolean;

  constructor(private readonly stage: Stage) {
    this.supported = Boolean(stage.renderer.getContext().getExtension("KHR_parallel_shader_compile"));
  }

  /** True while new programs are being compiled in the background (see `mayBeNew`). Never longer than a second. */
  holds(): boolean {
    if (this.compiling) return true;
    if (!this.mayBeNew || !this.supported) return false;
    this.mayBeNew = false;
    // Only what is drawn with a material the renderer has never seen. A material made anew for a look the
    // card already has a program for is one of these too, so it is prepared here (the program is found in
    // the cache, cheaply), and the frame is held only if a program is really still compiling.
    const properties = this.stage.renderer.properties;
    const fresh: THREE.Object3D[] = [];
    this.stage.scene.traverseVisible((object) => {
      const material = (object as THREE.Mesh).material;
      if (!material) return;
      if ((Array.isArray(material) ? material : [material]).some((one) => !properties.has(one))) fresh.push(object);
    });
    if (!fresh.length) return false;
    // Each call gathers the scene's lights, so a great many fresh objects (a first visit) are done in one go.
    const prepared = new Set<THREE.Material>();
    const prepare = (root: THREE.Object3D) => {
      for (const material of this.stage.renderer.compile(root, this.stage.camera, this.stage.scene)) prepared.add(material);
    };
    if (fresh.length > 32) prepare(this.stage.scene);
    else for (const object of fresh) prepare(object);
    const waiting = () => [...prepared].some((material) => {
      const program = (properties.get(material) as { currentProgram?: { isReady(): boolean } }).currentProgram;
      return program !== undefined && !program.isReady();
    });
    if (!waiting()) return false;
    const began = performance.now();
    this.compiling = new Promise<void>((resolve) => {
      const check = () => {
        if (waiting() && performance.now() - began < 1000) return void setTimeout(check, 8);
        this.compiling = null;
        this.stage.invalidate();
        resolve();
      };
      setTimeout(check, 8);
    });
    return true;
  }
}
