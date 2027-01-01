// What a device sends when answers get lost, come twice or never come, when a note is written and deleted offline, and
// when two devices give a note another name: the store against the real server code.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { loadStore, onServer, serverNote, net, server, settle, idbDump } from "./lib-store.js";

const S = await loadStore();
const { call } = await import("../src/core/server.js");
await S.ensureNotebook();
await S.syncNotebook();
const real = globalThis.fetch;
// the next save reaches the server, and its answer is lost (meanwhile: what happens before the device hears nothing)
function loseNext(times = 1, meanwhile = () => {}) {
  globalThis.fetch = async (url, o) => { const r = await real(url, o); if (o?.method === "PUT" && String(url).includes("notebook/note") && times-- > 0) { await meanwhile(); if (times <= 0) globalThis.fetch = real; throw new TypeError("Failed to fetch"); } return r; };
}
const other = (note, base) => call("notebook/note", { method: "PUT", body: { note: { type: "plain", folder: null, at: Date.now(), ...note }, base, from: "other" } });
const sync = async () => { await S.syncNotebook(); await settle(60); await S.syncNotebook(); };
const live = () => S.notebook.notes.filter((n) => !n.gone);
const trash = async () => (await S.trashList());

test("a lost answer, and typing on: one note with the newest words", async () => {
  const id = S.addNote({ title: "Shopping", body: "milk" }); await sync();
  S.editNote(id, { body: "milk eggs" }); loseNext(); await S.syncNotebook();
  S.editNote(id, { body: "milk eggs bread" }); await sync();
  assert.deepEqual(live().map((n) => [n.title, n.body]), [["Shopping", "milk eggs bread"]]);
  assert.equal((await serverNote(id)).body, "milk eggs bread");
  // a brand-new note, and two answers lost in a row
  const b = S.addNote({ title: "New", body: "a" }); loseNext(); await S.syncNotebook();
  S.editNote(b, { body: "a b" }); loseNext(); await S.syncNotebook(); S.editNote(b, { body: "a b c" }); await sync();
  assert.equal(live().length, 2); assert.equal((await serverNote(b)).body, "a b c");
  // the names of its sends are kept with it, in case Notes is closed, and go once it's answered
  S.editNote(b, { body: "a b c d" }); loseNext(); await S.syncNotebook(); await settle(300);
  const kept = async () => Object.values(await idbDump())[0].notes.find((n) => n.id === b);
  assert.equal((await kept()).tried.length, 1);
  await sync(); await settle(300);
  assert.equal((await kept()).tried, undefined);
});

test("a lost answer, then another device's change: that one is still settled as a change of its own", async () => {
  const id = S.addNote({ title: "Both", body: "one" }); await sync();
  S.editNote(id, { body: "one two" }); loseNext(1, async () => { await settle(5); }); await S.syncNotebook();
  const there = await serverNote(id);
  await other({ id, title: "Both", body: "one two, and theirs" }, there.rev);
  await sync();
  assert.equal(S.noteById(id).body, "one two, and theirs", "nothing new was written here: theirs, and no copy");
  assert.equal(live().filter((n) => /conflict/.test(n.title)).length, 0);
  S.editNote(id, { body: "mine A" }); loseNext(); await S.syncNotebook();
  await other({ id, title: "Both", body: "theirs B" }, (await serverNote(id)).rev);
  S.editNote(id, { body: "mine A, more" }); await sync();
  const words = live().map((n) => n.body);
  assert.ok(words.includes("theirs B") && words.includes("mine A, more"), JSON.stringify(words));
});

test("a lost answer, then a save by an app up to 0.1.27 (no name): its words stay", async () => {
  const id = S.addNote({ title: "Old app", body: "one" }); await sync();
  S.editNote(id, { body: "one two" }); loseNext(); await S.syncNotebook();
  await other({ id, title: "Old app", body: "one two\n\na paragraph" }, (await serverNote(id)).rev);
  await sync();
  assert.equal(S.noteById(id).body, "one two\n\na paragraph"); assert.equal((await serverNote(id)).body, "one two\n\na paragraph");
  assert.equal(live().filter((n) => n.title.includes("Old app")).length, 1);
});

test("a lost answer, then the note is deleted: it stays deleted", async () => {
  const id = S.addNote({ title: "Away", body: "x" }); await sync();
  S.editNote(id, { body: "x y" }); loseNext(); await S.syncNotebook();
  S.deleteNote(id); await sync();
  assert.ok(!S.noteById(id)); assert.ok((await trash()).notes.some((n) => n.id === id));
});

test("written and deleted offline: it waits in Recently deleted; a blank one doesn't", async () => {
  net.down = true;
  const f = S.saveFolder("Trip");
  const id = S.addNote({ title: "Plane", body: "written on a plane", folder: f }), blank = S.newNote();
  S.editNote(blank, { body: "x" }); S.editNote(blank, { body: "" });
  await S.syncNotebook(); S.deleteNote(id); S.deleteNote(blank); await S.syncNotebook();
  net.down = false; await sync();
  const t = (await trash()).notes;
  assert.ok(t.some((n) => n.id === id)); assert.ok(!t.some((n) => n.id === blank));
  assert.ok(!(await onServer()).notes.some((n) => n.id === id));
  await S.restoreTrash({ id, kind: "note" }); await sync();
  assert.equal(S.noteById(id).body, "written on a plane"); assert.equal(S.noteById(id).folder, f);
});

test("two devices rename a note: both names can be found", async () => {
  const id = S.addNote({ title: "Name", body: "words" }); await sync();
  const rev = (await serverNote(id)).rev;
  S.editNote(id, { title: "Title from B" });
  await other({ id, title: "Title from A", body: "words, and A's" }, rev);
  await sync();
  const n = S.noteById(id);
  assert.equal(n.body, "words, and A's"); assert.equal(n.title, "Title from B");
  const names = [n.title, ...(await S.versionList(n)).map((v) => v.title)];
  assert.ok(names.includes("Title from A") && names.includes("Title from B"), names.join());
  assert.ok(S.toasts.some((t) => JSON.stringify(t).includes("Title from A")), "and it's said");
});

test("a request that never gets an answer is given up, and what waited goes", async () => {
  const id = S.addNote({ title: "Stuck", body: "a" }); await sync();
  let swallowed = 0;
  globalThis.fetch = (url, o) => (o?.method === "PUT" && !swallowed++ ? new Promise((ok, no) => o.signal?.addEventListener("abort", () => no(o.signal.reason))) : real(url, o));
  mock.timers.enable({ apis: ["setTimeout"] });
  S.editNote(id, { body: "a b" });
  const round = S.syncNotebook();
  for (let i = 0; i < 60 && !swallowed; i++) { await new Promise((r) => setImmediate(r)); mock.timers.tick(1); }
  assert.equal(swallowed, 1);
  mock.timers.tick(50_000); mock.timers.reset();
  await Promise.race([round, settle(3000).then(() => assert.fail("still waiting"))]);
  assert.ok(S.notebook.away, "taken as the server being away");
  await sync(); globalThis.fetch = real;
  assert.equal((await serverNote(id)).body, "a b");
});

test("a note the server can't read is said, not shown as an empty one", async () => {
  const id = "00000000-0000-4000-8000-000000000123";
  await other({ id, title: "Lost", body: "words" }, 0);
  const route = server["POST /api/notebook/read"];
  server["POST /api/notebook/read"] = (q, r, u, send) => send(r, 200, { notes: [], unreadable: [id] });
  await S.syncNotebook();
  assert.ok(!S.noteById(id)); assert.equal(S.notebook.unread, 1); assert.equal(S.notebook.syncError, null, "the other notes sync");
  server["POST /api/notebook/read"] = route; await sync();
  assert.equal(S.noteById(id).body, "words"); assert.equal(S.notebook.unread, 0);
});

test("a file that stops on its way is given up too, one that still moves isn't", async () => {
  const { sendFile } = await import("../src/core/server.js"), was = globalThis.XMLHttpRequest;
  let x;
  globalThis.XMLHttpRequest = class { upload = {}; constructor() { x = this; } open(m) { this.method = m; } setRequestHeader() {} send() {} abort() { this.aborted = true; } };
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const moving = sendFile("files/write", new Blob(["x"]), { method: "PUT" });
    for (let i = 0; i < 10; i++) { mock.timers.tick(40_000); x.upload.onprogress({ lengthComputable: true, loaded: i, total: 10 }); }
    assert.ok(!x.aborted); assert.equal(x.method, "PUT");
    Object.assign(x, { status: 200, responseText: '{"ok":true}' }).onload();
    assert.deepEqual(await moving, { ok: true, status: 200, data: { ok: true } });
    const stuck = sendFile("notebook/picture", new Blob(["x"]));
    mock.timers.tick(50_000);
    await assert.rejects(stuck, { name: "TimeoutError" }); assert.ok(x.aborted);
  } finally { mock.timers.reset(); globalThis.XMLHttpRequest = was; }
});

test("a long note over a slow connection that still moves isn't given up, one that stops is", async () => {
  const was = globalThis.XMLHttpRequest, wasFetch = globalThis.fetch;
  let x, body;
  globalThis.fetch = (u, o) => new Promise((ok, no) => o.signal.addEventListener("abort", () => no(o.signal.reason)));
  globalThis.XMLHttpRequest = class { upload = {}; constructor() { x = this; } open() {} setRequestHeader(k, v) { (this.h ??= {})[k] = v; } send(b) { body = b; } abort() { this.aborted = true; } };
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const long = { words: "a".repeat(300_000) };
    const moving = call("notebook/note", { method: "PUT", body: long });
    moving.catch(() => {});
    for (let i = 0; i < 10; i++) { mock.timers.tick(40_000); x?.upload.onprogress({ lengthComputable: true, loaded: i, total: 10 }); }
    assert.ok(x && !x.aborted, "400 seconds, and still on its way");
    assert.deepEqual(JSON.parse(await body.text()), long); assert.equal(x.h["content-type"], "application/json");
    Object.assign(x, { status: 200, responseText: '{"rev":1}' }).onload();
    assert.deepEqual(await moving, { rev: 1 });
    const stuck = call("notebook/note", { method: "PUT", body: long });
    mock.timers.tick(110_000);
    await assert.rejects(stuck, { name: "TimeoutError" });
  } finally { mock.timers.reset(); globalThis.XMLHttpRequest = was; globalThis.fetch = wasFetch; }
});

test("a deleted note the server has no room for waits in this device's Recently deleted, and can come back", async () => {
  net.down = true;
  const long = "word ".repeat(210_000), id = S.addNote({ title: "Long", body: long }), b = S.addNote({ title: "Long too", body: long });
  S.deleteNote(id); S.deleteNote(b); net.down = false; await sync();
  const mine = async () => (await trash()).notes.filter((n) => n.id === id || n.id === b).map((n) => n.id).sort();
  assert.deepEqual(await mine(), [id, b].sort());
  assert.equal((await S.trashNote({ id, kind: "note" })).body, long);
  assert.ok(!live().some((n) => n.id === id));
  await S.restoreTrash({ id, kind: "note" });
  assert.equal(S.noteById(id).body, long);
  S.editNote(id, { body: "short" }); await sync();
  assert.equal((await serverNote(id)).body, "short");
  await S.forgetTrash({ id: b, kind: "note" }); await sync();
  assert.deepEqual(await mine(), []);
  assert.ok(!S.notebook.notes.some((n) => n.id === b));
  // one the server has in a shorter form: the long one waits here, and once it's forgotten the note is gone there too
  S.editNote(id, { body: long }); S.deleteNote(id); await sync();
  assert.equal((await S.trashNote({ id, kind: "note" })).body, long);
  await S.forgetTrash("all"); await sync();
  assert.deepEqual(await mine(), []);
  assert.ok(!(await onServer()).notes.some((n) => n.id === id));
});

test("a note sent to a folder deleted on another device isn't left in it, also when reading it again fails once", async () => {
  const f = S.saveFolder("Plans"); await sync();
  await call("notebook/folder/delete", { method: "POST", body: { id: f, from: "other" } });
  const id = S.addNote({ title: "Kept", body: "words", folder: f });
  globalThis.fetch = async (url, o) => { if (String(url).includes("notebook/read")) { globalThis.fetch = real; throw new TypeError("Failed to fetch"); } return real(url, o); };
  await S.syncNotebook(); globalThis.fetch = real; await sync();
  assert.equal(S.noteById(id).body, "words"); assert.equal(S.noteById(id).folder ?? null, null);
});

// something else answers in the server's place and says all is well: a Wi-Fi sign-in page, a login service, an empty {}
async function elsewhere(text, fn) {
  const was = globalThis.XMLHttpRequest;
  globalThis.fetch = async () => new Response(text, { status: 200, headers: { "content-type": text.startsWith("<") ? "text/html" : "application/json" } });
  globalThis.XMLHttpRequest = class { upload = {}; open() {} setRequestHeader() {} abort() {} send() { setTimeout(() => Object.assign(this, { status: 200, responseText: text }).onload(), 1); } };
  try { await fn(); } finally { globalThis.fetch = real; globalThis.XMLHttpRequest = was; }
}
for (const text of ["<!DOCTYPE html><p>Sign in to the Wi-Fi</p>", "{}", "null", '{"login":"needed"}']) test(`an answer that isn't Notes' own never counts as saved: ${text.slice(0, 20)}`, async () => {
  const long = "word ".repeat(5_000), ids = [S.addNote({ title: "S", body: "short" }), S.addNote({ title: "L", body: long })], gone = S.addNote({ title: "G", body: "goes" });
  await sync();
  const fresh = [];
  await elsewhere(text, async () => {
    S.editNote(ids[0], { body: "short, and new" }); S.editNote(ids[1], { body: long + "and new" });
    fresh.push(S.addNote({ title: "FS", body: "fresh" }), S.addNote({ title: "FL", body: long + "fresh" }));
    await S.syncNotebook();
    for (const id of [...ids, ...fresh]) assert.ok(S.noteById(id).dirty, `${S.noteById(id).title} still waits to be sent`);
    assert.match(S.notebook.syncError, /other than your Notes server/, "and it's said");
    for (const body of ["x", "x".repeat(30_000)]) for (const [p, method] of [["notebook/note", "PUT"], ["notebook/picture?id=1", "POST"], ["notebook/book?id=1", "POST"], ["notebook/settings", "PUT"], ["notebook/vault", "PUT"], ["notebook/folder", "PUT"], ["notebook/delete", "POST"], ["notebook/trash/empty", "POST"], ["notebook/trash/restore", "POST"], ["notebook/trash/seal", "POST"], ["notebook/version/seal", "POST"], ["files/write?root=a", "PUT"]])
      await assert.rejects(call(p, { method, body: { body } }), /other than your Notes server/, `${p}, ${body.length}`);
    S.deleteNote(gone); S.saveSettings({ sort: "name", encrypt: false }); await S.syncNotebook();
    assert.ok(S.notebook.notes.some((n) => n.id === gone), "its deletion still waits");
  });
  await sync();
  assert.equal((await serverNote(ids[0])).body, "short, and new"); assert.equal((await serverNote(ids[1])).body, long + "and new");
  assert.equal(S.noteById(ids[1]).body, long + "and new");
  assert.equal((await serverNote(fresh[0])).body, "fresh"); assert.equal((await serverNote(fresh[1])).body, long + "fresh");
  assert.equal(await serverNote(gone), null);
});
test("a long note answered by a page in the server's place keeps its new words", async () => {
  const long = "word ".repeat(5_000), id = S.addNote({ title: "Long one", body: long }); await sync();
  await elsewhere("<html>Sign in</html>", async () => { S.editNote(id, { body: long + "new" }); await S.syncNotebook(); });
  await sync();
  assert.equal(S.noteById(id).body, long + "new"); assert.equal((await serverNote(id)).body, long + "new");
});
test("a book or picture isn't taken as sent, nor read, from a page in the server's place", async () => {
  const pic = await S.addPicture(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])], "p.png", { type: "image/png" }));
  const id = S.addNote({ title: "P", body: `![](${pic})` });
  await elsewhere("<html>", async () => {
    await S.syncNotebook();
    assert.equal(Object.values(await idbDump())[0].pictures.find((p) => pic.endsWith(p.id)).sent, false);
    assert.equal(await S.pictureBlob("00000000-0000-4000-8000-000000000777"), null);
    const { urlReader } = await import("../src/core/rangeFile.js");
    await assert.rejects(urlReader("http://x/b")(0, 4));
  });
  await sync(); assert.equal(Object.values(await idbDump())[0].pictures.find((p) => pic.endsWith(p.id)).sent, true); assert.ok((await serverNote(id)).body);
});
