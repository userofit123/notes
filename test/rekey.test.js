// A new Notes password gives the notes a new key (security audit M-6), and nothing is lost on the way, even when Notes
// stops twice in the middle (a crash right after the new key reached the server, then another halfway through sending
// the notes again), and a second device that was offline, with an edit locked on it with the old key, comes back
// later. Each device runs in a process of its own (test/rekey-device.mjs), stopped and started again from its copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-rekey-"));
fs.mkdirSync(path.join(dir, "server"));
const run = (step) => {
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, "rekey-device.mjs"), step, dir], { encoding: "utf8", timeout: 120_000 });
  assert.equal(r.status, 0, `${step}: ${r.stderr.slice(-1500)}`);
};
const root = path.resolve(import.meta.dirname, "..");
const C = await import(new URL(`file://${path.join(root, "src/core/crypto.js")}`).href);
const me = path.join(dir, "server", "notebook", "me");
const index = () => JSON.parse(fs.readFileSync(path.join(me, "index.json"), "utf8"));
async function keyOf(password) {
  const v = index().vault;
  const raw = await C.open(await C.fromPassword(password, v.salt, v.iter), C.unb64(v.key));
  return { key: await C.keyFrom(raw), v };
}
const opens = async (key, s, ad) => { try { await C.openText(key, s, ad); return true; } catch { return false; } };

test("M-6: a new password, two crashes on the way, and a device that was offline: every note is there, readable, and on the server only with the new key", async () => {
  run("A-setup");
  run("A-versions");
  run("B-setup");
  const before = index().vault;
  run("A-change");
  const mid = index().vault;
  assert.equal(mid.gen, (before.gen ?? 0) + 1, "the new key reached the server before the first stop");
  assert.notEqual(mid.check, before.check, "a new key, not only a new password");
  assert.equal(mid.old?.length, 1, "the earlier key is kept, locked with the new one");
  run("A-resume1");
  run("A-resume2");
  run("B-back");
  const e = JSON.parse(fs.readFileSync(path.join(dir, "expected.json"), "utf8"));
  const { key, v } = await keyOf("second password two");
  const oldKey = await C.keyFrom(await C.open(key, C.unb64(v.old[0].k)));
  // the first password no longer opens anything
  await assert.rejects(keyOf("first password one"));
  const db = index();
  const live = Object.keys(db.notes);
  assert.deepEqual(live.sort(), e.notes.map((n) => n.id).sort(), "every note is there, and nothing more");
  for (const n of e.notes) {
    const body = fs.readFileSync(path.join(me, "n", n.id + ".md"), "utf8");
    assert.equal(db.notes[n.id].enc, 1, `${n.title} encrypted`);
    assert.ok(await opens(key, body, n.id), `${n.title}: on the server with the new key`);
    assert.ok(!(await opens(oldKey, body, n.id)), `${n.title}: not with the old one any more`);
    const { t, b } = JSON.parse(await C.openText(key, body, n.id));
    const want = n.title === "Note 2" ? "Words of note 2, changed offline on the second device." : n.body;
    assert.equal(t, n.title); assert.equal(b, want, `${n.title}: its words`);
  }
  for (const f of Object.values(db.folders).filter((x) => x.enc)) assert.ok(await opens(key, f.name), "a folder's name, with the new key");
  const t = fs.readFileSync(path.join(me, "t", e.gone + ".md"), "utf8");
  assert.ok(await opens(key, t, e.gone) && !(await opens(oldKey, t, e.gone)), "the note in Recently deleted, with the new key");
  const pic = new Uint8Array(fs.readFileSync(path.join(me, "p", JSON.parse(fs.readFileSync(path.join(me, "index.json"), "utf8")).pictures[e.picture].forms[0].file)));
  await C.open(key, pic); // (throws if not with the new key)
  await assert.rejects(C.open(oldKey, pic), "the picture, not with the old key");
  assert.ok(!Object.values(db.notes).some((n) => / \(conflict copy/.test(n.title ?? "")), "no conflict copies");
  // (review of hard1) versions: the two of each note kept, no more (sending a note again only for its key keeps none),
  // and each with the new key only, though Notes stopped twice on the way
  for (const title of ["Note 1", "Note 3"]) {
    const n = e.notes.find((x) => x.title === title), list = JSON.parse(fs.readFileSync(path.join(me, "v", n.id, "list.json"), "utf8"));
    assert.equal(list.length, 2, `${title}: its two versions, and no copy made by the new key`);
    for (const ver of list) {
      const body = fs.readFileSync(path.join(me, "v", n.id, `${ver.at}.md`), "utf8");
      assert.ok(await opens(key, body, n.id) && !(await opens(oldKey, body, n.id)), `${title}: a version with the new key only`);
    }
  }
});
