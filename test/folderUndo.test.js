import test from "node:test";
import assert from "node:assert/strict";
import { canTakeFolders } from "../src/lib/folders.js";

test("a folder can't be emptied into one where its folders wouldn't fit", () => {
  const deep = Array.from({ length: 8 }, (_, i) => ({ id: "l" + (i + 1), parent: i ? "l" + i : null }));
  const all = [...deep, { id: "x", parent: null }, { id: "y", parent: "x" }];
  assert.equal(canTakeFolders(all, "x", "l8"), false);
  assert.equal(canTakeFolders(all, "x", "l7"), true);
  assert.equal(canTakeFolders(all, "y", "l8"), true, "no folders in it");
});

// Flatten's Undo, after the removal reached the server
const { loadStore, onServer, serverNote, settle } = await import("./lib-store.js");
const S = await loadStore();
await S.ensureNotebook(); await S.syncNotebook();
const sync = async () => { await S.syncNotebook(); await settle(60); await S.syncNotebook(); };

for (const sent of [true, false]) {
  test(`a folder removed and put back is the same folder again (removal ${sent ? "already sent" : "not yet sent"})`, async () => {
    const outer = S.saveFolder("Outer"), inner = S.saveFolder("Inner", undefined, { parent: outer });
    const id = S.addNote({ title: "n", body: "words", folder: outer });
    await sync();
    const copy = JSON.parse(JSON.stringify(S.notebook.folders.find((f) => f.id === outer)));
    S.saveFolder(null, inner, { parent: null }); S.editNote(id, { folder: null }); S.deleteFolder(outer);
    if (sent) await sync();
    await S.reviveFolder(copy);
    S.saveFolder(null, inner, { parent: outer }); S.editNote(id, { folder: outer });
    await sync(); await sync();
    const there = await onServer();
    assert.equal(there.folders.find((f) => f.id === outer)?.name, "Outer");
    assert.equal(there.folders.find((f) => f.id === inner).parent, outer);
    assert.equal((await serverNote(id)).folder, outer);
    assert.ok(S.notebook.folders.some((f) => f.id === outer && !f.gone));
    assert.deepEqual(S.notebook.notes.filter((n) => !n.gone && n.folder === outer).map((n) => n.id), [id], "no copy made");
  });
}
