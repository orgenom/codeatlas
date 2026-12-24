// What the factory layout can be tuned by. Change it through the `knobs` registry (a plugin, the smart tuner).
export const FACTORY = {
  /** Something this many others use becomes a utility main with no belts to it. 0: never. */
  mains: 4,
};
export type Factory = typeof FACTORY;
