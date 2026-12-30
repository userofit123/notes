// Upgrading from 0.1.22 loses and changes nothing. A server's data and a device's own copy, exactly as 0.1.22 left them
// (test/fixtures/v0.1.22, made by make-v0.1.22.mjs with the 0.1.22 app: nested folders, a picture, a kept version,
// the Notes password and encryption, a folder with a password of its own, Recently deleted, Claude access on, and at
// the moment of the upgrade edits made offline and words typed as the app closed), opened by this version.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const FIX = path.join(import.meta.dirname, "fixtures", "v0.1.22");
const expected = JSON.parse(fs.readFileSync(path.join(FIX, "expected.json"), "utf8"));
const device = JSON.parse(fs.readFileSync(path.join(FIX, "device.json"), "utf8"));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-upgrade-"));
fs.cpSync(path.join(FIX, "server"), dir, { recursive: true });
process.env.NOTES_TEST_DATA = dir;
const L = await import("./lib-store.js");
const root = path.resolve(import.meta.dirname, "..");
const src = (p) => import(new URL(`file://${path.join(root, "src", p)}`).href);

// the device as 0.1.22 left it: localStorage, and its notes database
for (const [k, v] of Object.entries(device.localStorage)) L.kept.set(k, v);
const unblob = (v) => (v && typeof v === "object" ? ("__blob" in v ? new Blob([Buffer.from(v.__blob, "base64")], { type: v.type }) : Array.isArray(v) ? v.map(unblob) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unblob(x)]))) : v);
for (const [name, stores] of Object.entries(device.idb)) {
  await new Promise((ok, no) => {
    const r = indexedDB.open(name, 2);
    r.onupgradeneeded = () => { for (const s of Object.keys(stores)) r.result.createObjectStore(s, { keyPath: "id" }); };
    r.onsuccess = () => { const t = r.result.transaction(Object.keys(stores), "readwrite"); for (const [s, list] of Object.entries(stores)) for (const x of list) t.objectStore(s).put(unblob(x)); t.oncomplete = () => { r.result.close(); ok(); }; t.onerror = () => no(t.error); };
    r.onerror = () => no(r.error);
  });
}
const lastKey = Object.keys(device.localStorage).find((k) => k.startsWith("notes:notebook-last:"));

const S = await L.loadStore();
const Lk = await src("core/locks.js"), A = await src("core/ask.js");
async function type(pw) { for (let i = 0; i < 200 && !A.asking.open; i++) await L.settle(10); A.asking.input = pw; A.asking.input2 = pw; await A.submit(); }
await S.ensureNotebook();
// this device doesn't remember the key (it was never kept in the copy): the Notes password, as after any new start
const unlocking = Lk.needKey(); await type(expected.passwords.notes); await unlocking;
const diary = S.notebook.folders.find((f) => f.name === "Diary");
const opening = Lk.openLock({ value: "own", owner: diary.id, rec: diary.lock }, "Diary"); await type(expected.passwords.diary); await opening;
for (let i = 0; i < 3; i++) { await S.syncNotebook(); await L.settle(200); }

const pathOf = (id) => { const out = []; for (let f = S.notebook.folders.find((x) => x.id === id && !x.gone); f; f = S.notebook.folders.find((x) => x.id === f.parent && !x.gone)) out.unshift(f.name); return out.join("/"); };

test("every note is there, word for word, in its folder, pinned as it was, and nothing is added", () => {
  const live = S.liveNotes();
  assert.equal(live.length, expected.notes.length, live.map((n) => n.title).join(", "));
  for (const e of expected.notes) {
    const n = S.noteById(e.id);
    assert.ok(n, `“${e.title}” is there`);
    assert.equal(n.sealed ?? false, false, `“${e.title}” opens`);
    assert.equal(n.title, e.title); assert.equal(n.body, e.body, `the words of “${e.title}”`); assert.equal(n.type, e.type);
    assert.equal(pathOf(n.folder), e.folder, `“${e.title}” in ${e.folder || "All notes"}`);
    assert.equal(!!n.pinned, e.pinned);
  }
  assert.ok(!live.some((n) => /conflict copy|another device/i.test(n.title)), "no conflict copies");
});

test("the folders are the same tree", () => {
  const live = S.notebook.folders.filter((f) => !f.gone);
  assert.deepEqual(live.map((f) => pathOf(f.id)).sort(), expected.folders.map((f) => f.path).sort());
});

test("edits made offline before the upgrade, and the words typed as the app closed, reach the server", async () => {
  const { openText } = await src("core/crypto.js"), { vault } = await src("core/vault.js");
  for (const id of expected.unsent) {
    const e = expected.notes.find((n) => n.id === id), there = await L.serverNote(id);
    assert.ok(there, `“${e.title}” is on the server`);
    assert.equal(S.noteById(id).dirty, false, `“${e.title}” is sent`);
    const words = there.enc ? JSON.parse(await openText(vault.key, there.body, id)) : { t: there.title, b: there.body };
    assert.equal(words.b, e.body, `the server has the last words of “${e.title}”`);
  }
  assert.equal(L.kept.get(lastKey) ?? null, null, "the words kept beside the database are taken in");
});

test("encryption stays on: the server holds no readable words of encrypted notes, and the diary keeps its own password", async () => {
  const server = await L.onServer();
  for (const e of expected.notes.filter((n) => n.folder !== "Not encrypted")) {
    const there = await L.serverNote(e.id);
    assert.ok(there.enc >= 1, `“${e.title}” encrypted on the server`);
    assert.ok(!there.body.includes(e.body.slice(0, 20)), `no words of “${e.title}” there`);
  }
  assert.equal((await L.serverNote(expected.notes.find((n) => n.lock === "own").id)).enc, 2);
  assert.equal((await L.serverNote(expected.notes.find((n) => n.folder === "Not encrypted").id)).enc ?? 0, 0, "a folder set not to encrypt stays as it was");
  assert.ok(server.vault, "the Notes password is still there");
});

test("the picture, the kept version and Recently deleted are all still there", async () => {
  const blob = await S.pictureBlob(expected.picture.id);
  assert.ok(blob, "the picture");
  assert.equal(crypto.createHash("sha256").update(Buffer.from(await blob.arrayBuffer())).digest("hex"), expected.picture.sha256);
  const v = await (await fetch(`api/notebook/versions?id=${expected.versionOf}`)).json();
  assert.equal(v.versions.length, 1, "the version of the meeting notes");
  const t = await S.trashList();
  for (const id of expected.trash.notes) assert.ok(t.notes.some((n) => n.id === id), "the deleted note");
  for (const id of expected.trash.folders) assert.ok(t.folders.some((f) => f.id === id), "the deleted folder");
});

test("(review of hard1) the readable versions of notes in a folder locked with the Notes password, set not to encrypt, are kept, encrypted", async () => {
  const me = path.join(dir, "notebook", "me");
  const { live, gone } = expected.readableVersions;
  const want = { [live]: ["Water: paid.", "Water: paid. Power: due."], [gone]: ["Gas: due.", "Gas: paid."] };
  for (const id of [live, gone]) {
    const list = JSON.parse(fs.readFileSync(path.join(me, "v", id, "list.json"), "utf8"));
    assert.equal(list.length, 2, `${id === live ? "the note" : "the deleted note"} keeps both versions`);
    for (const v of list) {
      assert.equal(v.enc, 1, "encrypted");
      const raw = fs.readFileSync(path.join(me, "v", id, `${v.at}.md`), "utf8");
      assert.ok(!/Water|Gas|Bill/.test(raw) && !v.title, "nothing readable left on the server");
    }
  }
  const n = S.noteById(live);
  assert.equal((await L.serverNote(live)).enc, 1, "the note itself is encrypted on the server now (M-4)");
  const bodies = [];
  for (const v of await S.versionList(n)) bodies.push((await S.versionOf(n, v.at)).body);
  assert.deepEqual(bodies.sort(), want[live].sort(), "and they open, word for word");
  const t = JSON.parse(fs.readFileSync(path.join(me, "index.json"), "utf8")).trash.notes[gone];
  assert.equal(t.enc, 1, "the deleted note is encrypted where it waits (M-7)");
});

test("the server's files: still readable, a spare copy of the index, nothing readable by other users, Claude access gone", async (t) => {
  const me = path.join(dir, "notebook", "me");
  JSON.parse(fs.readFileSync(path.join(me, "index.json"), "utf8"));
  assert.ok(fs.existsSync(path.join(me, "index.json.bak")), "a spare copy of the index");
  assert.ok(fs.existsSync(path.join(dir, "claude.json")), "(0.1.22 left Claude access's key)");
  // the real server, started on these files
  const { startServer } = await import("./lib-server.js");
  const srv = await startServer(t, { AUTH: "off" }, { data: dir });
  assert.equal(fs.existsSync(path.join(dir, "claude.json")), false, "Claude access's key is removed");
  assert.equal((await srv.ask("GET", "/api/claude")).status, 404);
  const list = (await srv.ask("GET", "/api/notebook")).json;
  assert.equal(list.notes.length, expected.notes.length, "every note, from the server itself");
  assert.equal((fs.statSync(me).mode & 0o077), 0, "the notes' folder is the server's own");
});
