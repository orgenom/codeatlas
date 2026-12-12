// Things sorted into a grid over the floor by where they are, so a question
// about what is near a point looks at the cells round it and not at everything.
// Used for level of detail: of a hundred thousand links, which few are near
// enough to the camera to be drawn in full.

export class FloorGrid<T> {
  private readonly cells = new Map<number, T[]>();
  /** Things that matter from so far away that they are always looked at. */
  private readonly wide: T[] = [];
  /** The furthest any thing in the cells matters from. */
  private reach = 0;
  size = 0;

  constructor(
    private readonly cell = 48,
    private readonly limit = 400,
  ) {}

  clear(): void {
    this.cells.clear();
    this.wide.length = 0;
    this.reach = 0;
    this.size = 0;
  }

  /** `reach` is how near to (x, z) a point must be for the thing to matter. */
  add(item: T, x: number, z: number, reach: number): void {
    this.size++;
    if (!(reach <= this.limit)) {
      this.wide.push(item);
      return;
    }
    if (reach > this.reach) this.reach = reach;
    const key = (Math.floor(x / this.cell) + 32768) * 65536 + (Math.floor(z / this.cell) + 32768);
    const list = this.cells.get(key);
    if (list) list.push(item);
    else this.cells.set(key, [item]);
  }

  /** Everything that may matter at (x, z): a superset, so the caller still measures. */
  near(x: number, z: number, visit: (item: T) => void): void {
    for (const item of this.wide) visit(item);
    const { cell, reach } = this;
    const hi = Math.floor((x + reach) / cell);
    const to = Math.floor((z + reach) / cell);
    for (let cx = Math.floor((x - reach) / cell); cx <= hi; cx++) {
      for (let cz = Math.floor((z - reach) / cell); cz <= to; cz++) {
        const list = this.cells.get((cx + 32768) * 65536 + (cz + 32768));
        if (list) for (const item of list) visit(item);
      }
    }
  }
}
