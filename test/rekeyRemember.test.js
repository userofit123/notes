// (review of hard1) A device that remembers the notes' key ("Remember on this device") was offline with changes when the
// Notes password was changed on another device. Back online, it found its copy on the server couldn't be opened and
// stopped at the first note, every round, without reading anything: the new password was never asked for, and what it
// wrote stayed on it only. Now it finds out the key changed, forgets the old one, asks, and then sends it all with the
// new key. (test/rekey.test.js has the same with a device that doesn't remember the key.)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-rekey-remember-"));
fs.mkdirSync(path.join(dir, "server"));
const run = (step) => {
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, "rekey-device.mjs"), step, dir], { encoding: "utf8", timeout: 120_000 });
  assert.equal(r.status, 0, `${step}: ${r.stderr.slice(-1500)}`);
};
const C = await import(new URL(`file://${path.join(path.resolve(import.meta.dirname, ".."), "src/core/crypto.js")}`).href);
const me = path.join(dir, "server", "notebook", "me");
const index = () => JSON.parse(fs.readFileSync(path.join(me, "index.json"), "utf8"));
const got = () => JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8"));
async function keyOf(password) {
  const v = index().vault;
  return C.keyFrom(await C.open(await C.fromPassword(password, v.salt, v.iter), C.unb64(v.key)));
}
const opens = async (key, s, ad) => { try { return JSON.parse(await C.openText(key, s, ad)); } catch { return null; } };

test("a device that remembers the key, offline with changes during a password change elsewhere, asks for the new one and then sends what it wrote", async () => {
  run("A-setup");
  run("B-remember-setup");
  run("B-remember-offline");
  assert.equal(got().remembered, true, "the second device remembers the key");
  run("A-change-whole");
  run("B-remember-back");
  const o = got();
  assert.equal(o.forgot, true, "it found the key changed and forgot the old one");
  assert.equal(o.told, true, "it said the password was changed on another device");
  assert.ok(o.bannerBefore > 0, "the encrypted notes wait for the new password");
  const e = JSON.parse(fs.readFileSync(path.join(dir, "expected.json"), "utf8"));
  const key = await keyOf("second password two");
  const db = index();
  const two = e.notes.find((n) => n.title === "Note 2");
  const t2 = await opens(key, fs.readFileSync(path.join(me, "n", two.id + ".md"), "utf8"), two.id);
  assert.equal(t2?.b, "Words of note 2, changed offline on the second device.", "the edit made offline reached the server, with the new key");
  assert.ok(Object.hasOwn(db.notes, o.newOnB), "the note written offline reached the server");
  const tb = await opens(key, fs.readFileSync(path.join(me, "n", o.newOnB + ".md"), "utf8"), o.newOnB);
  assert.equal(tb?.t, "Written on B", "and opens with the new key");
  for (const n of e.notes) if (n.title !== "Note 2") assert.equal((await opens(key, fs.readFileSync(path.join(me, "n", n.id + ".md"), "utf8"), n.id))?.b, n.body, `${n.title} unchanged`);
  assert.equal(Object.values(db.notes).filter((n) => n.copyOf).length, 0, "no conflict copies");
  assert.equal(o.state, "saved", "nothing left waiting on the device");
});
