/**
 * Work that can wait until the map has been drawn.
 *
 * A click changes the map and, with it, every surface around the map: the details
 * panel, a grid, a list. Doing all of it before the next frame made each click
 * stand still for the sum of them (measured: 50 to 80 ms on a desktop, ten frames
 * of a fast screen). The map is what the eye is on, so it goes first. What is
 * handed to `later` runs once that frame is on the screen, one job after another,
 * giving the screen a frame back whenever a few milliseconds have gone.
 *
 * A job is named. Asking again under the same name replaces the job still waiting,
 * so five changes in a row fill a panel once.
 */
const jobs = new Map<string, () => void>();
let waiting = false;
/** How long jobs may run on end before the screen gets a frame. */
const SLICE_MS = 4;

const canWait = typeof requestAnimationFrame === "function";

function wait(): void {
  if (waiting) return;
  waiting = true;
  // A frame callback runs before the frame is painted. A task queued from inside it runs after.
  requestAnimationFrame(() => setTimeout(run, 0));
}

function run(): void {
  waiting = false;
  const began = performance.now();
  for (const [name, job] of jobs) {
    jobs.delete(name);
    try {
      job();
    } catch (error) {
      console.error(`later: "${name}" failed`, error);
    }
    if (jobs.size && performance.now() - began > SLICE_MS) return wait();
  }
}

/** Do this after the next frame is drawn. With no screen (tests) it is done at once. */
export function later(name: string, job: () => void): void {
  if (!canWait) return job();
  jobs.delete(name);
  jobs.set(name, job);
  wait();
}

/** Forget a waiting job: it was done another way, or is no longer wanted. */
export function notLater(name: string): void {
  jobs.delete(name);
}

/** Do everything that is waiting, now. For code that must read what a job builds, and for tests. */
export function settleLater(): void {
  for (const [name, job] of [...jobs]) {
    jobs.delete(name);
    job();
  }
}

/** Whether anything is still waiting. */
export function laterPending(): boolean {
  return jobs.size > 0;
}
