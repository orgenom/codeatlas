import type * as THREE from "three";

/**
 * Keeps every shader program the renderer has built.
 *
 * three.js counts the materials using a program and deletes the program when the
 * last of them is disposed. The viewer builds and disposes materials all the time
 * (a level opens, a part goes to glass, a link is drawn again), so the same dozen
 * or so programs were deleted and compiled again on every such change. A compile
 * blocks the page: measured at 5 to 45 ms each on a desktop card, in the middle
 * of a click.
 *
 * Counting each program once more than its materials do means it is never
 * deleted, so each is compiled once a visit. There are only as many programs as
 * there are kinds of material (about 15 on a full map), not one per material.
 */
export class ProgramKeeper {
  private readonly kept = new WeakSet<object>();

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /** Call after anything was drawn: programs first used in it are held on to. */
  keep(): void {
    const programs = this.renderer.info.programs;
    if (!programs) return;
    for (const program of programs) {
      if (this.kept.has(program)) continue;
      this.kept.add(program);
      program.usedTimes++;
    }
  }

  /** How many programs exist, for the frame counter and for tests. */
  get count(): number {
    return this.renderer.info.programs?.length ?? 0;
  }
}
