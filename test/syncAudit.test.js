// The functionality audit's sync findings (notes/audit2/functionality-parts/sync.md), each tried with the app's store
// against the real server code. Each of these failed on 0.1.22.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { server, data, loadStore, onServer, serverNote, net, settle, idbDump } from "./lib-store.js";

const S = await loadStore();
const root = path.resolve(import.meta.dirname, "..");
await S.ensureNotebook();
await S.syncNotebook();
const as = async (method, p, body) => new Promise((ok) => server[`${method} ${p}`](Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), { user: { id: "me" }, headers: { "content-type": "application/json" } }), {}, new URL("http://x" + p), (r, code, d) => ok({ code, data: d })));
const trash = async () => (await as("GET", "/api/notebook/trash")).data;

test("S-1: deleting a folder with 'Delete them too' deletes its notes (they don't come back)", async () => {
  const f = S.saveFolder("Folder F"), sub = S.saveFolder("Sub S", undefined, { parent: f });
  const a = S.newNote({ folder: f }); S.editNote(a, { title: "In F", body: "x" });
  const b = S.newNote({ folder: sub }); S.editNote(b, { title: "In S", body: "y" });
  await S.syncNotebook();
  // as the app does it: the notes, then the folders, deepest first
  S.deleteNote(a); S.deleteNote(b); S.deleteFolder(sub); S.deleteFolder(f);
  await S.syncNotebook(); await S.syncNotebook();
  const live = (await onServer()).notes.map((n) => n.id);
  assert.ok(!live.includes(a) && !live.includes(b), "the notes are deleted on the server");
  assert.ok(!S.noteById(a) && !S.noteById(b), "and here");
  const t = await trash();
  assert.ok([a, b].every((id) => t.notes.some((n) => n.id === id)), "in Recently deleted");
});

test("S-14: Unlink folder takes its linked notes out of Notes on every device (the files stay)", async () => {
  const link = { where: "server", root: "Docs", path: "Docs", name: "Docs" };
  const f = S.saveFolder("Docs", undefined, { link });
  const linked = ["config", "data"].map((t) => S.addNote({ title: t, body: "", type: "plain", folder: f, link: { where: "server", root: "Docs", path: `Docs/${t}.txt`, name: `${t}.txt` } }));
  const mine = S.newNote({ folder: f }); S.editNote(mine, { title: "My own", body: "kept" });
  await S.syncNotebook(); await S.syncNotebook();
  assert.ok(linked.every((id) => S.notebook.notes.some((n) => n.id === id)));
  await S.unlinkFolder(f);
  await S.syncNotebook(); await S.syncNotebook();
  const there = (await onServer()).notes.map((n) => n.id);
  assert.deepEqual(linked.filter((id) => there.includes(id)), [], "the linked notes are gone from the server");
  assert.deepEqual(linked.filter((id) => S.noteById(id)), [], "and from this device");
  assert.ok(there.includes(mine) && (await serverNote(mine)).folder === null, "my own note in it is kept, in All notes");
});

test("S-12: putting back a folder deleted with its subfolder brings the subfolder back inside it", async () => {
  const f = S.saveFolder("Parent P"), sub = S.saveFolder("Child C", undefined, { parent: f });
  await S.syncNotebook();
  S.deleteFolder(sub); S.deleteFolder(f);
  await S.syncNotebook();
  await S.restoreTrash({ id: f, kind: "folder" });
  await S.syncNotebook();
  const there = (await onServer()).folders;
  assert.equal(there.find((x) => x.id === sub)?.parent, f, "Child C is back inside Parent P");
});

test("S-15: a folder renamed offline while another device deleted it stays deleted, and this device learns it", async () => {
  const f = S.saveFolder("Race folder");
  await S.syncNotebook();
  net.down = true;
  S.saveFolder("Race renamed", f);
  await S.syncNotebook().catch(() => {});
  await as("POST", "/api/notebook/folder/delete", { id: f }); // the other device
  net.down = false;
  await S.syncNotebook(); await S.syncNotebook();
  assert.equal((await onServer()).folders.some((x) => x.id === f), false, "not back on the server");
  assert.equal(S.notebook.folders.some((x) => x.id === f && !x.gone), false, "gone here too");
  assert.equal((await trash()).folders.filter((x) => x.id === f).length, 1);
});

test("S-16: a note moved offline into a folder another device deleted ends up where the server has it", async () => {
  const d = S.saveFolder("Doomed");
  const n = S.newNote({}); S.editNote(n, { title: "Mover", body: "m" });
  await S.syncNotebook();
  net.down = true;
  S.editNote(n, { folder: d });
  await S.syncNotebook().catch(() => {});
  await as("POST", "/api/notebook/folder/delete", { id: d });
  net.down = false;
  await S.syncNotebook(); await S.syncNotebook();
  assert.equal((await serverNote(n)).folder, null);
  assert.equal(S.noteById(n).folder ?? null, null, "the same here");
});

test("S-2: an edit made offline in another tab that was then closed isn't written over, and goes to the server", async () => {
  // (Web Locks, as browsers have it: the other tab's lock is gone because the tab was closed)
  globalThis.navigator.locks ??= { request: async (name, fn) => (typeof fn === "function" ? fn() : undefined), query: async () => ({ held: [] }) };
  const id = S.newNote({}); S.editNote(id, { title: "Shared", body: "base words" });
  await S.syncNotebook();
  await settle(400);
  // the other tab, offline, edits the note and is closed: its copy stays in the database, unsent
  const dbName = Object.keys(await idbDump())[0];
  const rec = Object.values(await idbDump())[0].notes.find((n) => n.id === id);
  await new Promise((ok) => { const r = indexedDB.open(dbName); r.onsuccess = () => { const t = r.result.transaction("notes", "readwrite"); t.objectStore("notes").put({ ...rec, body: "the other tab's words", at: Date.now() + 1000, dirty: true, tab: "another-tab", base: { ...(rec.base ?? {}), title: "Shared", body: "base words", sameBody: undefined } }); t.oncomplete = () => { r.result.close(); ok(); }; }; });
  // another device renames a folder: this tab writes what it has again
  const f = S.saveFolder("Trigger"); await S.syncNotebook();
  await as("PUT", "/api/notebook/folder", { id: f, name: "Trigger 2", set: { offline: false } });
  await S.syncNotebook(); await settle(300);
  const kept = Object.values(await idbDump())[0].notes.find((n) => n.id === id);
  assert.equal(kept.body, "the other tab's words", "the other tab's edit is still on this device");
  // the connection is back
  dispatchEvent(new Event("online"));
  await settle(300); await S.syncNotebook(); await S.syncNotebook();
  assert.equal((await serverNote(id)).body, "the other tab's words", "and it reached the server");
  assert.equal(S.noteById(id).body, "the other tab's words");
});

test("S-11: links between notes still lead somewhere after a backup is put back", async () => {
  const B = await import(new URL(`file://${path.join(root, "src/core/backup.js")}`).href);
  const target = S.newNote({}); S.editNote(target, { title: "Target", body: "here" });
  const from = S.newNote({}); S.editNote(from, { title: "Linker", body: `see [the other](#note=${target})` });
  await S.syncNotebook();
  const b = JSON.parse((await B.makeBackup({ unlock: async () => false })).data);
  for (const n of b.notes) if (n.id === target || n.id === from) n.title += " (restored)"; // so they come back as new notes
  b.notes = b.notes.filter((n) => n.id === target || n.id === from);
  await B.putBack(b);
  const newTarget = S.liveNotes().find((n) => n.title === "Target (restored)"), newFrom = S.liveNotes().find((n) => n.title === "Linker (restored)");
  assert.match(newFrom.body, new RegExp(`#note=${newTarget.id}`));
});

test("S-9: turning encryption on also locks the pictures already on the server", async () => {
  const L = await import(new URL(`file://${path.join(root, "src/core/locks.js")}`).href);
  const A = await import(new URL(`file://${path.join(root, "src/core/ask.js")}`).href);
// (R, decision 1) after the recovery code, Notes asks "Encrypt all your notes now?": these tests say yes
const encryptAll = async (A, made) => { for (let i = 0; i < 400 && !(A.asking.open && /Encrypt all/.test(A.asking.title)); i++) { if (await Promise.race([made.then(() => true), new Promise((r) => setTimeout(() => r(false), 10))])) return made; } if (A.asking.open) A.answer(true); return made; };
  // a note with a picture, written by another device (this one never had the picture)
  const pid = "11111111-2222-4333-8444-555555555555", nid = crypto.randomUUID();
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a3bc0000000049454e44ae426082", "hex");
  await new Promise((ok) => server["POST /api/notebook/picture"](Object.assign(Readable.from([png]), { user: { id: "me" }, headers: {} }), {}, new URL(`http://x/api/notebook/picture?id=${pid}`), () => ok()));
  await as("PUT", "/api/notebook/note", { note: { id: nid, title: "With a picture", body: `![p](note-image:${pid})` }, base: 0 });
  await S.syncNotebook();
  const made = L.setUpPassword();
  for (let i = 0; i < 50 && !A.asking.open; i++) await settle(10);
  A.asking.input = A.asking.input2 = "a good password"; await A.submit();
  for (let i = 0; i < 100 && !L.shown.code; i++) await settle(10);
  (L.codeSaved ?? (() => (L.shown.code = "")))(); await encryptAll(A, made);
  await S.syncNotebook(); await S.syncNotebook(); await S.syncNotebook();
  const me = path.join(data, "notebook", "me"), { forms } = JSON.parse(fs.readFileSync(path.join(me, "index.json"), "utf8")).pictures[pid], file = fs.readFileSync(path.join(me, "p", forms[0].file));
  assert.equal(forms.length, 1, "and the readable one is gone");
  assert.notEqual(file.subarray(0, 4).toString("hex"), "89504e47", "the picture on the server is locked now");
});
