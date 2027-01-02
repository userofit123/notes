// The Notes password and its recovery code (common-sense audit CS-1, security audit M-6). Failed on 0.1.22.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { loadStore, onServer, settle } from "./lib-store.js";

const S = await loadStore();
const src = (p) => import(new URL(`file://${path.join(path.resolve(import.meta.dirname, ".."), "src", p)}`).href);
const L = await src("core/locks.js"), V = await src("core/vault.js"), A = await src("core/ask.js");
// (R, decision 1) after the recovery code, Notes asks "Encrypt all your notes now?": these tests say yes
const encryptAll = async (A, made) => { for (let i = 0; i < 400 && !(A.asking.open && /Encrypt all/.test(A.asking.title)); i++) { if (await Promise.race([made.then(() => true), new Promise((r) => setTimeout(() => r(false), 10))])) return made; } if (A.asking.open) A.answer(true); return made; };
await S.ensureNotebook();
await S.syncNotebook();
const PW = "a good password";
// types into the password window that's open now and presses its button
async function type(pw) { for (let i = 0; i < 50 && !A.asking.open; i++) await settle(10); A.asking.input = pw; A.asking.input2 = pw; await A.submit(); }
const waitFor = async (t) => { for (let i = 0; i < 100 && !t(); i++) await settle(10); return t(); };
let firstCode = "";
const saved = () => (L.codeSaved ? L.codeSaved() : (L.shown.code = ""));

test("CS-1: nothing is kept until the recovery code is saved, so closing Notes before Done loses nothing", async () => {
  const made = L.setUpPassword();
  await type(PW);
  assert.ok(await waitFor(() => !!L.shown.code), "the code is shown");
  // Notes closed here (a crash, a reload): no password exists yet, anywhere
  assert.equal((await onServer()).vault, null, "the server has no password yet");
  assert.equal(S.notebook.vault, null);
  const code = (firstCode = L.shown.code);
  saved();
  assert.equal(await encryptAll(A, made), true);
  const rec = (await onServer()).vault;
  assert.ok(rec, "saved once Done is pressed");
  assert.equal(await V.unlockVault(rec, code, { recovery: true }), true, "and the code shown opens it");
});

test("CS-1: a new recovery code can be made while unlocked; the old one stops working", async () => {
  const before = (await onServer()).vault;
  const going = L.newRecoveryCode();
  await type(PW);
  assert.ok(await waitFor(() => !!L.shown.code));
  const code = L.shown.code;
  saved();
  await going;
  const rec = (await onServer()).vault;
  assert.notEqual(rec.recovery, before.recovery);
  assert.equal(await V.unlockVault(rec, code, { recovery: true }), true, "the new code works");
  assert.equal(await V.unlockVault(rec, firstCode, { recovery: true }), false, "the old one doesn't");
});

test("M-6: a new password on another device makes this device forget the key it remembered", async () => {
  assert.ok(V.vault.key, "this device has the key");
  await S.syncNotebook(); // (none still on its way, that was asked before the change)
  const rec = (await onServer()).vault;
  // the other device: a new password, a new generation of the key
  await fetch("api/notebook/vault", { method: "PUT", body: JSON.stringify({ vault: { ...rec, gen: (rec.gen ?? 0) + 1 }, old: rec.check }) });
  await S.syncNotebook();
  assert.equal(V.vault.key, null, "forgotten here: the new password is asked for");
  // given again here, it's kept: the next look at the server doesn't forget it again
  const u = L.needKey(); await type(PW); await u;
  assert.ok(V.vault.key, "unlocked");
  await S.syncNotebook(); await S.syncNotebook();
  assert.ok(V.vault.key, "still unlocked after the next syncs");
});

test("L-12: text bound to a note opens only as that note (another note's in its place doesn't), and older text still opens", async () => {
  const C = await src("core/crypto.js");
  const key = await C.keyFrom(C.newKeyBytes());
  const te = new TextEncoder();
  // bound text, as the next release writes it
  const bound = "n2:" + C.b64(await C.seal(key, te.encode("words of note A"), "notes:note-a"));
  assert.equal(await C.openText(key, bound, "note-a"), "words of note A");
  await assert.rejects(C.openText(key, bound, "note-b"), "put in another note's place, it doesn't open");
  // text from before stays readable
  assert.equal(await C.openText(key, C.b64(await C.seal(key, te.encode("old words")))), "old words");
});
