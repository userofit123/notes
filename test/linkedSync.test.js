// A linked note's words are its file's: the server never has them, and an empty text from there, or from this device's
// own copy, never takes the place of what's open, nor goes into the file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadStore, serverNote, settle } from "./lib-store.js";

const S = await loadStore();
const { call, deviceId } = await import("../src/core/server.js");
const L = await import("../src/core/linked.js");
const V = await import("../src/core/vault.js");
await S.ensureNotebook(); await S.syncNotebook();
const WORDS = "# Diary\n\nA long file the person wrote.\n";
const disk = new Map();
let held = null; // (a file that takes its time to be read)
globalThis.notesApp = { files: {
  read: async (p) => (await held, { bytes: new TextEncoder().encode(disk.get(p).text), mtime: disk.get(p).mtime }),
  write: async (p, b, mtime) => { const f = disk.get(p); if (mtime && mtime !== f.mtime) return { ok: false, error: "changed" }; disk.set(p, { text: new TextDecoder().decode(b), mtime: f.mtime + 1 }); return { ok: true, mtime: f.mtime + 1 }; },
} };
const real = globalThis.fetch;
const loseNext = () => { globalThis.fetch = async (url, o) => { const r = await real(url, o); if (o?.method === "PUT" && String(url).includes("notebook/note")) { globalThis.fetch = real; throw new TypeError("Failed to fetch"); } return r; }; };
const sync = async () => { await S.syncNotebook(); await settle(60); await S.syncNotebook(); };
const other = async (id, more) => { const { rev, sends, pictures, ...n } = await serverNote(id); await call("notebook/note", { method: "PUT", body: { note: { ...n, ...more }, base: rev, from: "other" } }); };
let k = 0;
async function open(more = {}) {
  const name = `f${++k}.md`; disk.set("/" + name, { text: WORDS, mtime: 10 });
  const id = S.addNote({ title: name, body: "", type: "plain", folder: null, ...more, link: { where: "device", root: "", path: "/" + name, device: deviceId, name, mtime: 10 } });
  await sync(); assert.ok(await L.openLinked(id, { again: true }), L.linked.why[id]); assert.match(S.noteById(id).body, /A long file/);
  return { id, file: () => disk.get("/" + name).text };
}
// the next letter, typed after what the page shows
async function letter(id) { S.editNote(id, { body: S.noteById(id).body + "z" }); await L.saveLinked(id); }
const whole = (f) => { assert.match(f.file(), /A long file the person wrote\./); assert.match(f.file(), /z\s*$/); };
const noCopies = () => assert.ok(!S.notebook.notes.some((n) => /conflict/.test(n.title)));

test("a lost answer on a linked note, then a change: the file's words stay", async () => {
  const f = await open();
  S.editNote(f.id, { pinned: true }); loseNext(); await S.syncNotebook();
  S.editNote(f.id, { title: "New name" }); await sync();
  await letter(f.id); whole(f); noCopies();
  assert.equal((await serverNote(f.id)).title, "New name");
});
test("two devices change a linked note: both changes and the file's words stay", async () => {
  const f = await open();
  S.editNote(f.id, { title: "Sent while open" }); await sync();
  await other(f.id, { title: "Theirs" }); S.editNote(f.id, { pinned: true }); await sync();
  assert.equal(S.noteById(f.id).title, "Theirs"); assert.equal((await serverNote(f.id)).pinned, true);
  await letter(f.id); whole(f); noCopies();
});
test("an edit another window left, taken in: the file's words stay", async () => {
  const f = await open(), n = S.noteById(f.id);
  await settle(300);
  const { name } = (await indexedDB.databases()).find((d) => d.name.startsWith("notes-notebook:"));
  const db = await new Promise((ok) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); });
  const { body, ...rest } = JSON.parse(JSON.stringify(n));
  await new Promise((ok) => { const t = db.transaction("notes", "readwrite"); t.objectStore("notes").put({ ...rest, body: "", thin: true, title: "Left", dirty: true, tab: "another", at: n.at + 5000 }); t.oncomplete = ok; });
  db.close();
  await other(f.id, { title: "From the server" }); await sync(); await settle(300); await sync();
  assert.equal(S.noteById(f.id).title, "Left", "taken in");
  await letter(f.id); whole(f);
});
test("deleted on another device and put back while it's open: nothing goes into the file before it's read again", async () => {
  const f = await open(), { rev } = await serverNote(f.id);
  await call("notebook/delete", { method: "POST", body: { id: f.id, base: rev, from: "other" } }); await sync(); assert.ok(!S.noteById(f.id));
  await call("notebook/trash/restore", { method: "POST", body: { id: f.id, kind: "note", from: "other" } });
  let go; held = new Promise((r) => (go = r)); await S.syncNotebook();
  S.editNote(f.id, { body: "z" }); await L.saveLinked(f.id); assert.match(f.file(), /A long file/);
  go(); held = null; await settle(200); await letter(f.id); whole(f);
});
test("an earlier version of a linked note put back: its name, not an empty text", async () => {
  const f = await open();
  S.restoreVersion(S.noteById(f.id), { title: "Before", body: "", type: "plain" });
  assert.equal(S.noteById(f.id).title, "Before");
  await letter(f.id); whole(f); await sync();
});
test("locked again with its password while a letter is on its way to the file: the file gets it", async () => {
  const { lock, key } = await V.makeOwnLock("its own password");
  const folder = S.saveFolder("Shut", undefined, { set: { lock: "own" }, lock }); V.vault.own = new Map([[folder, key]]);
  const f = await open({ folder });
  await settle(300); S.noteById(f.id).enc = 2;
  S.editNote(f.id, { body: S.noteById(f.id).body + "z" });
  dispatchEvent(new CustomEvent("notes:relock")); await L.saveLinked(f.id);
  whole(f);
});
test("a file that was never read is never written", async () => {
  disk.set("/never.md", { text: WORDS, mtime: 3 });
  const id = S.addNote({ title: "never", body: "", type: "plain", folder: null, link: { where: "device", root: "", path: "/never.md", device: deviceId, name: "never.md", mtime: 3 } });
  S.editNote(id, { body: "z" }); await L.saveLinked(id);
  assert.equal(disk.get("/never.md").text, WORDS);
});
test("two notes linked to the same file: each saves to it, and neither goes over the other", async () => {
  const a = await open(), n = S.noteById(a.id), b = S.addNote({ title: "Twin", body: "", type: "plain", folder: null, link: { ...n.link } });
  n.thin = true; // (the first one isn't open)
  assert.ok(await L.openLinked(b, { again: true })); await letter(b); whole(a); assert.equal(L.linked.state[b], "saved");
  assert.ok(await L.openLinked(a.id, { again: true })); await letter(a.id); assert.match(a.file(), /zz\s*$/);
  S.editNote(b, { body: "over it" }); await L.saveLinked(b);
  assert.equal(L.linked.state[b], "changed"); assert.match(a.file(), /zz\s*$/);
});
test("opened again after a save that was refused: what was typed stays, in a note beside it", async () => {
  const f = await open(), n = S.noteById(f.id), file = disk.get(n.link.path), copies = () => S.notebook.notes.filter((x) => x.title === `${n.title} (not saved to the file)`);
  disk.set(n.link.path, { text: "changed elsewhere\n", mtime: file.mtime + 5 });
  await letter(f.id); assert.equal(L.linked.state[f.id], "changed");
  assert.ok(await L.openLinked(f.id, { again: true }));
  assert.match(n.body, /changed elsewhere/); assert.equal(copies().length, 1); assert.match(copies()[0].body, /A long file[^]*z\s*$/); assert.ok(!copies()[0].link);
  // nothing typed since, or all of it saved: no copy
  await L.openLinked(f.id, { again: true }); await letter(f.id); assert.equal(L.linked.state[f.id], "saved"); await L.openLinked(f.id, { again: true });
  assert.equal(copies().length, 1);
  await sync(); assert.match((await serverNote(copies()[0].id)).body, /A long file/);
});
test("a page in the server's place is never taken for a linked file", async () => {
  const id = S.addNote({ title: "srv", body: "", type: "plain", folder: null, link: { where: "server", root: "Docs", path: "a.md", device: "", name: "a.md", mtime: 3 } });
  globalThis.fetch = async (u, o) => (String(u).includes("files/read") ? new Response("<html>Sign in</html>", { status: 200, headers: { "content-type": "text/html" } }) : real(u, o));
  try { assert.equal(await L.openLinked(id, { again: true }), false); } finally { globalThis.fetch = real; }
  assert.equal(S.noteById(id).body, "");
});
