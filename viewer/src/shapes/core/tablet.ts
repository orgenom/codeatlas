// A written agreement or a produced file. `pages` fans out one sheet per file
// in the artifact (or per version), so the count reads from the side. The
// front sheet carries ruled lines, saying "written", not code.
import * as THREE from "three";
import { at, group, halo, nodeFinish, part } from "../kit";
import { num, str, type NodeShape, type Params } from "../types";
import { mixHex } from "../../style/themes";

const THICK = 0.06;
/** How far each sheet behind is offset, sideways and back. */
const STEP = 0.08;
const MAX_PAGES = 8;

const pages = (p: Params): number => Math.max(1, Math.min(MAX_PAGES, Math.round(num(p, "pages", 1))));

export const tablet: NodeShape = {
  category: "node",
  bounds: (p) => {
    const n = pages(p);
    return [num(p, "width", 1) + STEP * (n - 1), num(p, "height", 1.4), THICK + STEP * (n - 1)];
  },
  build(p, ctx) {
    const w = num(p, "width", 1);
    const h = num(p, "height", 1.4);
    const n = pages(p);
    const color = str(p, "color", "#888888");
    const front = nodeFinish(p, ctx);
    const slab = new THREE.BoxGeometry(w, h, THICK);
    // The stack is centred in its bounds: the front sheet sits front-left.
    const x0 = -(STEP * (n - 1)) / 2;
    const z0 = (STEP * (n - 1)) / 2;
    const out = group();
    for (let i = n - 1; i >= 1; i--) {
      // Sheets further back fade toward the background, so the front one leads.
      const back = ctx.finish(str(p, "surface", "solid"), mixHex(color, ctx.theme.background, (0.25 * i) / n), num(p, "opacity", 1));
      out.add(at(part(slab, back), x0 + STEP * i, 0, z0 - STEP * i));
    }
    const sheet = at(part(slab, front), x0, 0, z0);
    out.add(sheet, at(halo(slab, p) ?? new THREE.Group(), x0, 0, z0));
    if (front.edge) {
      const lines = Math.max(2, Math.min(7, Math.round(h / 0.28)));
      const points: THREE.Vector3[] = [];
      for (let i = 1; i <= lines; i++) {
        const y = h / 2 - (h * i) / (lines + 1);
        const right = i === lines ? w * 0.05 : w * 0.32; // The last line is short, like a paragraph.
        points.push(new THREE.Vector3(-w * 0.32, y, 0), new THREE.Vector3(right, y, 0));
      }
      sheet.add(at(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), front.edge), 0, 0, THICK / 2 + 0.004));
    }
    return out;
  },
};
