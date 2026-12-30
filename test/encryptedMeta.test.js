// What encryption leaves readable on the server (security audit M-7) and what an unlocked device shows of deleted
// encrypted notes (common-sense audit CS-3). Failed on 0.1.22.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { data, loadStore, onServer, settle } from "./lib-store.js";

const S = await loadStore();
const src = (p) => import(new URL(`file://${path.join(path.resolve(import.meta.dirname, ".."), "src", p)}`).href);
const L = await src("core/locks.js"), A = await src("core/ask.js");
// (R, decision 1) after the recovery code, Notes asks "Encrypt all your notes now?": these tests say yes
const encryptAll = async (A, made) => { for (let i = 0; i < 400 && !(A.asking.open && /Encrypt all/.test(A.asking.title)); i++) { if (await Promise.race([made.then(() => true), new Promise((r) => setTimeout(() => r(false), 10))])) return made; } if (A.asking.open) A.answer(true); return made; };
await S.ensureNotebook();
await S.syncNotebook();
async function type(pw) { for (let i = 0; i < 50 && !A.asking.open; i++) await settle(10); A.asking.input = pw; A.asking.input2 = pw; await A.submit(); }
const waitFor = async (t) => { for (let i = 0; i < 100 && !t(); i++) await settle(10); return t(); };
const serverFiles = () => fs.readdirSync(path.join(data, "notebook", "me"), { recursive: true }).filter((f) => !fs.statSync(path.join(data, "notebook", "me", f)).isDirectory()).map((f) => fs.readFileSync(path.join(data, "notebook", "me", f), "utf8")).join("\n");

// before encryption: a folder, a note in it, and a note deleted from it
const lawyer = S.saveFolder("Divorce lawyer");
const kept = S.newNote({ folder: lawyer }); S.editNote(kept, { title: "Custody", body: "what the lawyer said" });
const binned = S.newNote({ folder: lawyer }); S.editNote(binned, { title: "Old draft", body: "a draft letter to the court" });
await S.syncNotebook();
S.deleteNote(binned);
await S.syncNotebook();
// then a Notes password (encryption on for every folder, the default)
const made = L.setUpPassword();
await type("a good password");
await waitFor(() => !!L.shown.code);
(L.codeSaved ?? (() => (L.shown.code = "")))();
await encryptAll(A, made);
await S.syncNotebook(); await S.syncNotebook(); await S.syncNotebook();

test("M-7: an encrypted folder's name isn't readable on the server, and still reads as itself here", async () => {
  const f = (await onServer()).folders.find((x) => x.id === lawyer);
  assert.notEqual(f.name, "Divorce lawyer");
  assert.doesNotMatch(serverFiles(), /Divorce lawyer/);
  assert.equal(S.notebook.folders.find((x) => x.id === lawyer).name, "Divorce lawyer");
});

test("M-7: a note deleted before encryption was turned on is encrypted where it waits, versions and all", async () => {
  assert.doesNotMatch(serverFiles(), /a draft letter to the court|Old draft/);
});

test("CS-3: on a device with the key, Recently deleted shows an encrypted note's name, first line and folder", async () => {
  const id = S.newNote({ folder: lawyer });
  S.editNote(id, { title: "Hearing notes", body: "deleted while encrypted" });
  await S.syncNotebook();
  S.deleteNote(id);
  await S.syncNotebook();
  for (const n0 of [binned, id]) {
    const item = (await S.trashList()).notes.find((n) => n.id === n0);
    assert.ok(item);
    assert.equal(item.title, n0 === id ? "Hearing notes" : "Old draft");
    assert.match(item.start, n0 === id ? /deleted while encrypted/ : /a draft letter/);
    assert.equal(item.folderName, "Divorce lawyer");
    assert.ok(!item.enc, "shown as an ordinary note, not 'Locked note'");
  }
  const peek = await S.trashNote({ id, kind: "note" });
  assert.match(peek.body, /deleted while encrypted/);
});

test("M-7: a folder deleted while encrypted keeps its name encrypted in Recently deleted too", async () => {
  const f = S.saveFolder("Medical");
  await S.syncNotebook();
  S.deleteFolder(f);
  await S.syncNotebook();
  assert.doesNotMatch(serverFiles(), /Medical/);
  assert.equal((await S.trashList()).folders.find((x) => x.id === f)?.name, "Medical");
});

test("M-7: a device from before 0.1.25 that sends an encrypted name back as it got it doesn't spoil it", async () => {
  const f = (await onServer()).folders.find((x) => x.id === lawyer);
  // what 0.1.22 sends when it moves the folder: the name as it read it, nothing about encryption
  await fetch("api/notebook/folder", { method: "PUT", body: JSON.stringify({ id: lawyer, name: f.name, parent: null, set: f.set }) });
  const after = (await onServer()).folders.find((x) => x.id === lawyer);
  assert.equal(after.enc, 1);
  assert.equal(after.name, f.name);
  await S.syncNotebook();
  assert.equal(S.notebook.folders.find((x) => x.id === lawyer).name, "Divorce lawyer");
});
