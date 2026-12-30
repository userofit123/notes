// (review of hard1) Version history keeps opening however many times the Notes password changes: a new key locks the
// notes' versions again (and those of notes in Recently deleted), so none needs one of the earlier keys, which the
// vault keeps only so many of (100). Failed on hard1 ac471af: versions kept the key they were made with.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadStore, settle, restartServer, data } from "./lib-store.js";

let shift = 0; const realNow = Date.now; Date.now = () => realNow() + shift;
restartServer(); // (its clock is this one: a version is kept a sitting later)
const S = await loadStore();
const src = (p) => import(new URL(`file://${path.join(path.resolve(import.meta.dirname, ".."), "src", p)}`).href);
const L = await src("core/locks.js"), A = await src("core/ask.js"), C = await src("core/crypto.js");
// (R, decision 1) after the recovery code, Notes asks "Encrypt all your notes now?": these tests say yes
const encryptAll = async (A, made) => { for (let i = 0; i < 400 && !(A.asking.open && /Encrypt all/.test(A.asking.title)); i++) { if (await Promise.race([made.then(() => true), new Promise((r) => setTimeout(() => r(false), 10))])) return made; } if (A.asking.open) A.answer(true); return made; };
async function type(pw) { for (let i = 0; i < 300 && !A.asking.open; i++) await settle(10); A.asking.input = pw; A.asking.input2 = pw; await A.submit(); }
const sync = async (n = 3) => { for (let i = 0; i < n; i++) { await S.syncNotebook(); await settle(150); } };
const codeDone = async () => { for (let i = 0; i < 300 && !L.shown.code; i++) await settle(10); (L.codeSaved ?? (() => (L.shown.code = "")))(); };
const me = path.join(data, "notebook", "me");
const index = () => JSON.parse(fs.readFileSync(path.join(me, "index.json"), "utf8"));
async function keyOf(password) { const v = index().vault; return C.keyFrom(await C.open(await C.fromPassword(password, v.salt, v.iter), C.unb64(v.key))); }
const opens = async (key, s, ad) => { try { return JSON.parse(await C.openText(key, s, ad)); } catch { return null; } };

test("after three password changes, every version (of a note and of a deleted one) opens with the newest key alone, and none was added", async () => {
  await S.ensureNotebook(); await sync(1);
  const made = L.setUpPassword(); await type("password number 0"); await codeDone(); await encryptAll(A, made); await sync();
  const keep = S.addNote({ title: "Plan", body: "first words" }), drop = S.addNote({ title: "Draft", body: "draft one" });
  await sync();
  for (const [a, b] of [["second words", "draft two"], ["third words", "draft three"]]) { shift += 20 * 60_000; S.editNote(keep, { body: a }); S.editNote(drop, { body: b }); await sync(); }
  S.deleteNote(drop); await sync();
  shift += 20 * 60_000; // (the change comes a sitting after the last edit)
  for (let i = 1; i <= 3; i++) {
    const c = L.changePassword(); await type(`password number ${i - 1}`); await type(`password number ${i}`); await codeDone(); await c;
    await sync(4);
  }
  const key = await keyOf("password number 3");
  const want = { [keep]: ["first words", "second words"], [drop]: ["draft one", "draft two"] };
  for (const id of [keep, drop]) {
    const list = JSON.parse(fs.readFileSync(path.join(me, "v", id, "list.json"), "utf8"));
    assert.equal(list.length, 2, "both versions kept, and no copy added by the new keys");
    const bodies = [];
    for (const v of list) { const got = await opens(key, fs.readFileSync(path.join(me, "v", id, `${v.at}.md`), "utf8"), id); assert.ok(got, "opens with the newest key, without any earlier one"); bodies.push(got.b); }
    assert.deepEqual(bodies.sort(), want[id]);
  }
});
