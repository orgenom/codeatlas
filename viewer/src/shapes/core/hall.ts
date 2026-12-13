// A closed container on the factory floor: a glass hall over a low model of
// what is inside.
//
// A `block` cut into floors says how many things a container holds and
// nothing else, so every closed container looks alike. The hall shows the
// things themselves: one small block per child, in the child's own colour and
// as big as its share of the container, in reading order (`mini`, packed by
// the factory skin). The gauge a block shows with solid and clear floors
// (`fill`) is a bar along the hall's front edge, lit up to the level.
import * as THREE from "three";
import { at, group, halo, part } from "../kit";
import { unpackMini } from "../mini";
import { num, str, type NodeShape } from "../types";
import { mixHex } from "../../style/themes";

export const hall: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "width", 1), num(p, "height", 1), num(p, "depth", 1)],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const color = str(p, "color", "#888888");
    const opacity = num(p, "opacity", 1);
    const floor = -h / 2;
    const slab = Math.min(0.05, h * 0.1);
    const out = group(
      halo(new THREE.BoxGeometry(w, h, d), p),
      at(part(new THREE.BoxGeometry(w, slab, d), ctx.finish("solid", mixHex(color, "#05080c", 0.7), opacity), false), 0, floor + slab / 2, 0),
    );
    const room = h - slab - Math.min(0.08, h * 0.15);
    for (const item of unpackMini(str(p, "mini", ""))) {
      const tall = Math.max(0.04, Math.min(room, item.h));
      out.add(at(part(new THREE.BoxGeometry(item.w, tall, item.d), ctx.finish("solid", item.color, opacity, 0.3), false), item.x, floor + slab + tall / 2, item.z));
    }
    // The hall: glass walls and roof in the container's colour, outlined.
    out.add(part(new THREE.BoxGeometry(w, h, d), ctx.finish(str(p, "surface", "solid"), mixHex(color, "#ffffff", 0.3), opacity * 0.14, num(p, "emphasis", 0))));
    // The gauge, when the atlas binds one: a bar along the front edge, lit up to the level.
    const fill = Math.min(1, Math.max(0, num(p, "fill", 1)));
    if (fill < 1) {
      const t = ctx.theme.tokens;
      const lit = fill > 0.7 ? (t.good ?? "#4fd18b") : fill > 0.4 ? (t.warn ?? "#ffc857") : (t.bad ?? "#ff6b6b");
      const bar = Math.min(0.06, h * 0.2);
      if (fill > 0.01) out.add(at(part(new THREE.BoxGeometry(w * fill, bar, bar), ctx.finish("solid", lit, opacity, 0.8), false), -w / 2 + (w * fill) / 2, floor + bar / 2, d / 2 + bar / 2));
      out.add(at(part(new THREE.BoxGeometry(w * (1 - fill), bar, bar), ctx.finish("solid", mixHex(color, "#05080c", 0.6), opacity), false), w / 2 - (w * (1 - fill)) / 2, floor + bar / 2, d / 2 + bar / 2));
    }
    return out;
  },
};
