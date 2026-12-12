/**
 * A named lookup. Every extensible part of the viewer (shapes, surfaces,
 * layouts, scales, themes, panel sections, settings) is one of these, so the
 * core never switches on a name and a plugin adds things the same way core does.
 */
export class Registry<T> {
  private readonly items = new Map<string, T>();

  constructor(readonly what: string) {}

  /** Add or replace an item. `after` puts a new item straight after another, for lists where order shows. */
  register(name: string, item: T, options: { after?: string } = {}): this {
    if (options.after && this.items.has(options.after) && !this.items.has(name)) {
      const entries = [...this.items.entries()];
      const at = entries.findIndex(([key]) => key === options.after) + 1;
      entries.splice(at, 0, [name, item]);
      this.items.clear();
      for (const [key, value] of entries) this.items.set(key, value);
      return this;
    }
    this.items.set(name, item);
    return this;
  }

  /** Register so that the item comes right after another one in `entries()`. Order matters for panel sections. */
  registerAfter(after: string, name: string, item: T): this {
    if (!this.items.has(after)) return this.register(name, item);
    const entries = [...this.items.entries()].filter(([key]) => key !== name);
    this.items.clear();
    for (const [key, value] of entries) {
      this.items.set(key, value);
      if (key === after) this.items.set(name, item);
    }
    return this;
  }

  get(name: string | null | undefined): T | undefined {
    return name == null ? undefined : this.items.get(name);
  }

  /** Look a name up, falling back to another registered name. */
  getOr(name: string | null | undefined, fallback: string): T {
    const item = this.get(name) ?? this.items.get(fallback);
    if (item === undefined) throw new Error(`No ${this.what} named '${fallback}' is registered.`);
    return item;
  }

  has(name: string | null | undefined): boolean {
    return name != null && this.items.has(name);
  }

  names(): string[] {
    return [...this.items.keys()];
  }

  entries(): [string, T][] {
    return [...this.items.entries()];
  }
}
