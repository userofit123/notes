import test from "node:test";
import assert from "node:assert/strict";
// A deleted folder comes back whole: with a server, "Restore notes" brings back its folders too; without one, a
// folder from Recently deleted keeps its lock
const { loadStore, onServer, serverNote, settle } = await import("./lib-store.js");
const S = await loadStore();
await S.ensureNotebook(); await S.syncNotebook();
const sync = async () => { await S.syncNotebook(); await settle(60); await S.syncNotebook(); };
const live = (id) => S.notebook.folders.find((f) => f.id === id && !f.gone);

for (const sent of [true, false]) {
  test(`notes deleted with their folder come back in their folders (deletion ${sent ? "already sent" : "not yet sent"})`, async () => {
    const outer = S.saveFolder("Outer"), inner = S.saveFolder("Inner", undefined, { parent: outer });
    const a = S.addNote({ title: "a", body: "words", folder: outer }), b = S.addNote({ title: "b", body: "more", folder: inner });
    await sync();
    const dirs = JSON.parse(JSON.stringify([live(outer), live(inner)])), was = [a, b].map((id) => ({ ...S.noteById(id) }));
    for (const id of [a, b]) S.deleteNote(id);
    S.deleteFolder(inner); S.deleteFolder(outer);
    if (sent) await sync();
    assert.equal(await S.reviveDeleted(dirs, was), true);
    await sync(); await sync();
    const there = await onServer();
    assert.equal(there.folders.find((f) => f.id === inner)?.parent, outer);
    assert.equal((await serverNote(a)).folder, outer);
    assert.equal((await serverNote(b)).folder, inner);
    assert.equal(S.noteById(b).folder, inner);
  });
}

test("a folder that can't be put back: none inside it is, and the notes still come back", async () => {
  const outer = S.saveFolder("Up"), inner = S.saveFolder("Down", undefined, { parent: outer });
  const a = S.addNote({ title: "c", body: "words", folder: inner });
  await sync();
  const dirs = JSON.parse(JSON.stringify([live(outer), live(inner)])), was = [{ ...S.noteById(a) }];
  S.deleteNote(a); S.deleteFolder(inner); S.deleteFolder(outer);
  await sync();
  const real = globalThis.fetch;
  globalThis.fetch = (url, o) => (String(url).includes("trash/restore") && String(o?.body).includes(outer) ? Promise.reject(new TypeError("Failed to fetch")) : real(url, o));
  try { assert.equal(await S.reviveDeleted(dirs, was), false); } finally { globalThis.fetch = real; }
  assert.deepEqual([live(outer), live(inner)], [undefined, undefined]);
  assert.ok(S.noteById(a));
});

test("without a server, a folder back from Recently deleted is locked as before", async () => {
  window.notesApp = { desktop: true };
  try {
    const rec = { v: 1, mark: "what the password is checked against" };
    const link = { where: "device", root: "", path: "/papers", device: "d", name: "papers", mtime: 0 };
    const id = S.saveFolder("Private", undefined, { set: { lock: "own", encrypt: true }, lock: rec, link, order: 3 });
    S.deleteFolder(id);
    assert.ok(!live(id));
    await S.restoreTrash({ id, kind: "folder" });
    const back = live(id);
    assert.deepEqual([back.name, back.set.lock, back.lock], ["Private", "own", rec]);
    assert.deepEqual([back.set.encrypt, back.order, back.link], [true, 3, link], "its encryption, its place in the list and the folder it's linked to");
  } finally { delete window.notesApp; }
});
