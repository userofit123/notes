// Locks and encryption on the device and the server (security audit M-4, M-5). Failed on 0.1.22.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { loadStore, serverNote, idbDump, settle } from "./lib-store.js";

const S = await loadStore();
const src = (p) => import(new URL(`file://${path.join(path.resolve(import.meta.dirname, ".."), "src", p)}`).href);
const L = await src("core/locks.js"), V = await src("core/vault.js"), A = await src("core/ask.js");
// (R, decision 1) after the recovery code, Notes asks "Encrypt all your notes now?": these tests say yes
const encryptAll = async (A, made) => { for (let i = 0; i < 400 && !(A.asking.open && /Encrypt all/.test(A.asking.title)); i++) { if (await Promise.race([made.then(() => true), new Promise((r) => setTimeout(() => r(false), 10))])) return made; } if (A.asking.open) A.answer(true); return made; };
await S.ensureNotebook();
await S.syncNotebook();
async function type(pw) { for (let i = 0; i < 50 && !A.asking.open; i++) await settle(10); A.asking.input = pw; A.asking.input2 = pw; await A.submit(); }
const waitFor = async (t) => { for (let i = 0; i < 100 && !t(); i++) await settle(10); return t(); };
const record = async (id) => Object.values(await idbDump()).flatMap((d) => d.notes).find((n) => n.id === id);

// a Notes password, and a folder that isn't set to encrypt (Encrypt: off)
const made = L.setUpPassword();
await type("a good password");
await waitFor(() => !!L.shown.code);
(L.codeSaved ?? (() => (L.shown.code = "")))();
await encryptAll(A, made);
const plainFolder = S.saveFolder("Open folder", undefined, { set: { encrypt: false } });
await S.syncNotebook();

test("M-4: a folder locked with the Notes password goes to the server encrypted, even with Encrypt off", async () => {
  const f = S.saveFolder("Health", undefined, { set: { encrypt: false, lock: "app" } });
  const id = S.newNote({ folder: f });
  S.editNote(id, { title: "Blood test", body: "results: private" });
  await S.syncNotebook(); await S.syncNotebook();
  const there = await serverNote(id);
  assert.equal(there.enc, 1, "encrypted on the server");
  assert.doesNotMatch(JSON.stringify(there), /Blood test|results: private/);
  // a note in a folder that isn't locked stays as it is (Encrypt off)
  const open = S.newNote({ folder: plainFolder });
  S.editNote(open, { title: "Groceries", body: "milk" });
  await S.syncNotebook();
  assert.equal((await serverNote(open)).body, "milk");
});

test("M-4: a folder locked before 0.1.25 (its notes on the server as they were) is encrypted there once the key is here", async () => {
  const f = S.saveFolder("Old lock", undefined, { set: { encrypt: false } });
  const id = S.newNote({ folder: f });
  S.editNote(id, { title: "Diary", body: "kept plain by 0.1.22" });
  await S.syncNotebook();
  assert.equal((await serverNote(id)).body, "kept plain by 0.1.22");
  // the lock as 0.1.22 set it, from another device: only the folder's setting changes on the server
  await fetch("api/notebook/folder", { method: "PUT", body: JSON.stringify({ id: f, name: "Old lock", set: { encrypt: false, lock: "app" } }) });
  await S.syncNotebook(); await S.syncNotebook();
  const there = await serverNote(id);
  assert.equal(there.enc, 1);
  assert.doesNotMatch(JSON.stringify(there), /kept plain/);
  assert.equal(S.noteById(id).body, "kept plain by 0.1.22", "and still readable here");
});

test("M-5: with Remember on this device off, encrypted notes are kept locked on the device too", async () => {
  const id = S.newNote({});
  S.editNote(id, { title: "Bank", body: "account notes" });
  await S.syncNotebook();
  await settle(300);
  assert.match(JSON.stringify(await record(id)), /account notes/, "(remembered: kept readable, as before)");
  await V.setRemember(false);
  await settle(300);
  const rec = await record(id);
  assert.doesNotMatch(JSON.stringify(rec), /account notes|Bank/, "readable on the device");
  assert.equal(S.noteById(id).body, "account notes", "still open on the page while the key is here");
  // pictures of a locked record are remembered, so they aren't let go of while it's locked
  assert.ok(Array.isArray(rec.pics));
  await V.setRemember(true);
  await settle(300);
  assert.match(JSON.stringify(await record(id)), /account notes/, "remembered again: readable again");
});

test("M-5: after a restart without the key, those notes wait locked, nothing is lost or sent empty, and the password opens them", async () => {
  await V.setRemember(false);
  const id = S.newNote({});
  S.editNote(id, { title: "Taxes", body: "the words before the restart" });
  await settle(400); // kept here (locked), not sent yet: the restart comes first
  // a restart: a second copy of the store reads the same database, and the page has no key now
  V.vault.key = null;
  const root = path.resolve(import.meta.dirname, "..");
  const S2 = await import(new URL(`file://${path.join(root, "src/stores/notebook.js")}`).href + "?restart");
  await S2.ensureNotebook();
  const n = S2.notebook.notes.find((x) => x.id === id);
  assert.ok(n?.sealed, "locked until the password is given");
  assert.equal(n.title, "");
  await S2.syncNotebook();
  assert.equal(await serverNote(id), null, "not sent empty meanwhile");
  // the password: the words come back, and go to the server encrypted
  const vaultRec = S2.notebook.vault;
  assert.equal(await V.unlockVault(vaultRec, "a good password"), true);
  await S2.unsealAll();
  assert.equal(S2.noteById(id).body, "the words before the restart");
  await S2.syncNotebook();
  const there = await serverNote(id);
  assert.equal(there?.enc, 1);
  await V.setRemember(true);
});
