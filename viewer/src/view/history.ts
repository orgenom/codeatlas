// Back and forward through the views a reader has been in, like a browser.
// A view is whatever the caller snapshots: what is open, selected, filtered,
// and where the camera stood. Changes that come in a burst count as one step.
export class History<T> {
  private stack: T[] = [];
  private at = -1;
  private lastPush = 0;

  constructor(
    private readonly same: (a: T, b: T) => boolean,
    private readonly limit = 80,
  ) {}

  /** Record where the reader is now. `now` is a clock in milliseconds. */
  push(view: T, now: number): void {
    const current = this.stack[this.at];
    if (current && this.same(current, view)) return;
    // A burst of changes (a slider, a flow starting) replaces the last entry instead of adding one.
    if (current && now - this.lastPush < 350 && this.at === this.stack.length - 1 && this.at > 0) {
      this.stack[this.at] = view;
    } else {
      this.stack = [...this.stack.slice(0, this.at + 1), view].slice(-this.limit);
      this.at = this.stack.length - 1;
    }
    this.lastPush = now;
  }

  get canBack(): boolean {
    return this.at > 0;
  }

  get canForward(): boolean {
    return this.at < this.stack.length - 1;
  }

  back(): T | null {
    return this.canBack ? this.stack[--this.at]! : null;
  }

  forward(): T | null {
    return this.canForward ? this.stack[++this.at]! : null;
  }
}
