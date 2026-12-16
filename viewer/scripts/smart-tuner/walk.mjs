// End-to-end walk of the smart tuner page: every setting, every situation it was drawn in, every option.
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Playwright is installed globally, as for scripts/smoke.mjs (NODE_PATH points at it).
const { chromium } = createRequire(import.meta.url)("playwright");
const url = process.argv[2] || "http://127.0.0.1:8770/";
const out = (process.env.OUT ?? tmpdir());
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1600, height: 950 } });
const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
p.on("requestfailed", (r) => errs.push("request failed " + r.url()));
p.on("response", (r) => r.status() >= 400 && errs.push(`${r.status()} ${r.url()}`));
const problems = [];
await p.goto(url); await p.waitForSelector(".group");
const M = await p.evaluate(() => fetch("manifest.json").then((r) => r.json()));
const rows = M.sections.flatMap((s) => s.rows).filter((r) => Object.keys(r.cells).length);
const order = await p.evaluate(() => [...document.querySelectorAll(".group")].map((g) => g.dataset.row));
const flat = rows.filter((r) => !order.includes(r.id)).map((r) => r.id);
const state = () => p.evaluate(() => ({ bl: document.getElementById("bl").textContent, load: document.getElementById("load").hidden, w: document.getElementById("base").width, h: document.getElementById("base").height, sit: document.getElementById("sit").value, sits: [...document.getElementById("sit").options].map((o) => o.value), opts: [...document.querySelectorAll("#opts button")].map((b) => b.textContent), on: document.querySelector("#opts button[aria-pressed=true]")?.textContent, row: document.querySelector(".group.on")?.dataset.row }));
async function settleView(label) {
  for (let k = 0; k < 60; k++) { const s = await state(); if (s.load && s.bl.includes(label)) return s; await p.waitForTimeout(25); }
  return state();
}
let cells = 0;
const t0 = Date.now();
async function walkRow(id) {
  const row = rows.find((r) => r.id === id);
  const ch = (s) => Math.max(0, ...row.cells[s].map((c) => c.diff ?? 0)); const sits = M.situations.filter((s) => row.cells[s.id]).map((s) => s.id).sort((a, b) => ch(b) - ch(a));
  let s0 = await state();
  if (s0.row !== id) problems.push(`${id}: side column marks ${s0.row}`);
  if (JSON.stringify(s0.sits) !== JSON.stringify(sits)) problems.push(`${id}: picker lists ${s0.sits.length}, row has ${sits.length}`);
  for (const sit of sits) {
    await p.selectOption("#sit", sit);
    const opts = row.options.length;
    const seen = new Set();
    for (let step = 0; step < opts; step++) {
      const i = await p.evaluate(() => [...document.querySelectorAll("#opts button")].findIndex((b) => b.getAttribute("aria-pressed") === "true"));
      seen.add(i);
      const lab = row.options[i].label ?? String(row.options[i].value);
      const want = row.cells[sit][i];
      const s = await settleView(lab);
      cells++;
      if (s.sit !== sit) problems.push(`${id} ${sit}: picker shows ${s.sit}`);
      if (!s.load) problems.push(`${id} ${sit} ${lab}: still loading`);
      if (!s.bl.includes(lab)) problems.push(`${id} ${sit} opt ${i}: label "${s.bl}" lacks "${lab}"`);
      if (want && (s.w !== want.full.w || s.h !== want.full.h)) problems.push(`${id} ${sit} ${lab}: canvas ${s.w}x${s.h}, picture ${want.full.w}x${want.full.h}`);
      await p.keyboard.press("ArrowRight");
    }
    if (seen.size !== opts) problems.push(`${id} ${sit}: arrows reached ${seen.size} of ${opts} options`);
  }
}
for (let n = 0; n < order.length; n++) {
  const before = problems.length; const t = Date.now(); await walkRow(order[n]); console.log(n, order[n], Date.now() - t, "ms", problems.slice(before, before + 3).join(" | "));
  await p.keyboard.press("ArrowDown");
}
for (const id of flat) { await p.click(`.flat button[data-go="${id}"]`); await walkRow(id); }
console.log(`walked ${rows.length} settings (${flat.length} flat), ${cells} pictures in ${Math.round((Date.now() - t0) / 1000)} s`);
// modes on a row with change
await p.click(`.group[data-row="${order[0]}"] h3 .hd`).catch(() => {});
await p.evaluate((id) => document.querySelector(`.group[data-row="${id}"] canvas[data-i="1"]`).click(), order[0]);
await p.waitForTimeout(400);
await p.keyboard.press("w"); await p.waitForTimeout(400);
const wipe = await p.evaluate(() => ({ over: !document.getElementById("over").hidden, seam: !document.getElementById("seam").hidden, br: !document.getElementById("br").hidden }));
if (!wipe.over || !wipe.seam) problems.push("wipe: overlay not shown " + JSON.stringify(wipe));
await p.screenshot({ path: `${out}/w-wipe.png` });
await p.keyboard.press("d"); await p.waitForTimeout(600);
const diff = await p.evaluate(() => ({ diff: !document.getElementById("diff").hidden, over: !document.getElementById("over").hidden }));
if (!diff.diff || diff.over) problems.push("difference: " + JSON.stringify(diff));
await p.screenshot({ path: `${out}/w-diff.png` });
await p.keyboard.press("d");
await p.keyboard.down(" "); await p.waitForTimeout(300);
const hold = await p.evaluate(() => document.getElementById("bl").textContent);
if (!hold.includes("holding")) problems.push("hold: " + hold);
await p.keyboard.up(" "); await p.waitForTimeout(300);
await p.keyboard.press("c"); await p.waitForTimeout(1500);
const cmp = await p.evaluate(() => ({ shown: !document.getElementById("cmp").hidden, canvases: document.querySelectorAll("#cmp canvas").length, blank: [...document.querySelectorAll("#cmp canvas")].filter((c) => c.width === 300 && c.height === 150).length }));
if (!cmp.shown || !cmp.canvases || cmp.blank) problems.push("compare: " + JSON.stringify(cmp));
await p.screenshot({ path: `${out}/w-cmp.png` });
// a compare picture opens that situation
await p.evaluate(() => document.querySelector("#cmp canvas[data-sit]")?.click()); await p.waitForTimeout(500);
const afterCmp = await state();
await p.keyboard.press("p"); await p.keyboard.press("ArrowRight"); await p.keyboard.press("p");
await p.click("#bBoard"); await p.waitForTimeout(800);
const board = await p.evaluate(() => document.querySelectorAll("#cmp canvas[data-board]").length);
if (board < 2) problems.push("board pins: " + board);
await p.screenshot({ path: `${out}/w-board.png` });
await p.keyboard.press("Escape");
await p.click("#bBoard");
await p.keyboard.press("Enter");
const picks = await p.inputValue("#picks");
if (!picks.trim()) problems.push("Enter did not pick");
await p.click("#bClear");
console.log("after compare click:", afterCmp.sit, afterCmp.bl);
// reload keeps the situation
await p.reload(); await p.waitForSelector(".group"); await p.waitForTimeout(500);
const re = await state();
console.log("after reload:", re.row, re.sit, re.bl);
await p.screenshot({ path: `${out}/w-start.png` });
const m = await b.newPage({ viewport: { width: 390, height: 844 } });
m.on("pageerror", (e) => errs.push("phone " + e.message));
await m.goto(url); await m.waitForSelector(".group"); await m.waitForTimeout(800); await m.screenshot({ path: `${out}/w-phone.png` });
console.log("problems:", problems.length); for (const x of problems.slice(0, 40)) console.log("  ", x);
console.log("errors:", errs.slice(0, 20));
await b.close();
