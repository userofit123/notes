// A new note nothing was written in is only on the page: whatever makes the notes be kept again, it's neither written to
// this device nor sent, so opening Notes on a blank note any number of times leaves no empty notes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadStore, onServer, idbDump, settle } from "./lib-store.js";

const S = await loadStore();
await S.ensureNotebook();
await S.syncNotebook();
const here = async (id) => Object.values(await idbDump())[0].notes.find((n) => n.id === id);

test("a blank note isn't kept or sent when settings, a lock or a folder change around it; what's written in it is", async () => {
  const id = S.newNote({});
  S.saveSettings({ offline: false }); S.saveSettings({ offline: true }); // every note is kept again, its other way
  S.relocked(() => true);
  S.saveFolder("Work");
  await S.syncNotebook(); await settle(400);
  assert.equal(await here(id), undefined, "not on the device");
  assert.equal((await onServer()).notes.length, 0, "not on the server");
  assert.ok(S.noteById(id), "still open on the page");
  S.editNote(id, { body: "Milk" });
  await settle(400); await S.syncNotebook();
  assert.equal((await here(id))?.body, "Milk");
  assert.equal((await onServer()).notes.length, 1);
});

test("a blank note that's left is gone", () => {
  const id = S.newNote({});
  S.dropEmpty(id);
  assert.equal(S.noteById(id), undefined);
});

test("a note that only looks empty here stays when it's left: locked, its words not on this device, or linked", () => {
  const add = (title) => S.noteById(S.addNote({ title, body: "Private words", type: "rich" }).id ?? S.notebook.notes.at(-1).id);
  const looks = { sealed: true, thin: true, link: { root: "Docs", path: "a.md" } };
  for (const [key, value] of Object.entries(looks)) {
    const n = add(key);
    Object.assign(n, { title: "", body: "", [key]: value });
    assert.equal(S.wordless(n), false, key);
    S.dropEmpty(n.id);
    assert.ok(S.noteById(n.id), `${key}: still there`);
  }
  const n = add("plain");
  Object.assign(n, { title: "", body: "" });
  S.dropEmpty(n.id);
  assert.equal(S.noteById(n.id), undefined, "a note really emptied goes, as before");
});
