// (review of hard1) A note changed on two devices while one of them was offline and was closed and opened again before
// it got the server back (the usual phone case) makes one conflict copy, and then nothing more. hard1 at 918d360 made
// about eight more every round: after the conflict was settled, the device took its own unsent copy from before the
// restart back in, as if another tab had written it (S-2). Each device runs in a process of its own (conflict-device.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const C = await import(new URL(`file://${path.join(path.resolve(import.meta.dirname, ".."), "src/core/crypto.js")}`).href);
function scenario(steps, { encrypted }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-conflict-"));
  fs.mkdirSync(path.join(dir, "server"));
  fs.writeFileSync(path.join(dir, "opts.json"), JSON.stringify({ encrypted }));
  for (const step of steps) {
    const r = spawnSync(process.execPath, [path.join(import.meta.dirname, "conflict-device.mjs"), step, dir], { encoding: "utf8", timeout: 120_000 });
    assert.equal(r.status, 0, `${step}: ${r.stderr.slice(-1500)}`);
  }
  return dir;
}
async function words(dir, encrypted) {
  const me = path.join(dir, "server", "notebook", "me"), db = JSON.parse(fs.readFileSync(path.join(me, "index.json"), "utf8"));
  let key = null;
  if (encrypted) { const v = db.vault; key = await C.keyFrom(await C.open(await C.fromPassword("a shared password", v.salt, v.iter), C.unb64(v.key))); }
  const out = [];
  for (const [id, n] of Object.entries(db.notes)) {
    const body = fs.readFileSync(path.join(me, "n", id + ".md"), "utf8");
    const w = n.enc ? JSON.parse(await C.openText(key, body, id)) : { t: n.title, b: body };
    out.push({ ...w, copy: !!n.copyOf || /conflict copy|another device/.test(w.t) });
  }
  return out;
}
const setup = ["A-setup", "B-setup", "C-setup"];
const variants = {
  "closed and opened again once while offline": [...setup, "C-offline- edited on C", "B-online- edited on B", "C-offline", "C-back", "B-back", "C-back", "C-back"],
  "closed and opened again three times while offline, with more words each time": [...setup, "C-offline- edited on C", "B-online- edited on B", "C-offline- and again", "C-offline", "C-offline- and once more", "C-back", "B-back", "C-back", "C-back", "C-back"],
  "both devices offline, each closed and opened again": [...setup, "C-offline- edited on C", "B-offline- edited on B", "B-offline", "C-offline", "B-back", "C-back", "B-back", "C-back", "B-back", "C-back"],
};
for (const encrypted of [false, true]) for (const [name, steps] of Object.entries(variants)) {
  test(`${encrypted ? "an encrypted" : "a plain"} note, ${name}: one conflict copy, both edits kept`, async () => {
    const dir = scenario(steps, { encrypted });
    const all = (await words(dir, encrypted)).filter((n) => /^Shared note/.test(n.t));
    assert.equal(all.filter((n) => n.copy).length, 1, `exactly one copy: ${all.map((n) => n.t).join(" | ")}`);
    const joined = all.map((n) => n.b).join(" || ");
    assert.match(joined, / edited on B/); assert.match(joined, / edited on C/);
  });
}
for (const encrypted of [false, true]) test(`${encrypted ? "an encrypted" : "a plain"} note whose save's answer got lost, closed, and changed meanwhile by an app up to 0.1.27: nobody's words are lost`, async () => {
  const dir = scenario(["A-setup", "B-setup", "A-lost- typed on A", "B-old- a paragraph from B", "A-online- and more on A", "B-back", "A-back"], { encrypted });
  const joined = (await words(dir, encrypted)).map((n) => n.b).join(" || ");
  for (const w of [/ typed on A/, / a paragraph from B/, / and more on A/]) assert.match(joined, w);
});
