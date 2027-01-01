// Two windows of Notes on a device without a server: each has its own copy of the notes, and neither writes over what
// the other one wrote.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { idbDump, loadStore, settle } from "./lib-store.js";

globalThis.notesApp = { desktop: true };
const root = path.resolve(import.meta.dirname, "..");
// (a second copy of the source is a second window: the same database, a page of its own)
const second = fs.mkdtempSync(path.join(os.tmpdir(), "notes-window-"));
for (const d of ["src", "server"]) fs.cpSync(path.join(root, d), path.join(second, d), { recursive: true });
fs.copyFileSync(path.join(root, "package.json"), path.join(second, "package.json"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(second, "node_modules"));
test.after(() => fs.rmSync(second, { recursive: true, force: true }));
const A = await loadStore(), B = await loadStore(second);
await A.ensureNotebook(); await B.ensureNotebook();
const kept = async () => Object.values(await idbDump())[0].notes.map((n) => n.body).sort();
const note = async (body) => { const id = A.newNote({ type: "plain" }); A.editNote(id, { title: "A page", body }); await settle(400); return id; };

test("what one window writes shows in the other, which goes on from there", async () => {
  const id = await note("one");
  assert.equal(B.noteById(id)?.body, "one");
  A.editNote(id, { body: "one two" }); await settle(400);
  B.editNote(id, { body: B.noteById(id).body + " three" }); await settle(400);
  assert.equal(A.noteById(id).body, "one two three");
  assert.deepEqual(await kept(), ["one two three"]);
});
test("written in both at the same time: both are kept", async () => {
  const id = await note("start");
  A.editNote(id, { body: "start, from the first window" });
  B.editNote(id, { body: "start, from the second window" });
  await settle(900);
  const all = await kept();
  assert.ok(all.includes("start, from the first window") && all.includes("start, from the second window"), JSON.stringify(all));
  assert.deepEqual(A.liveNotes().map((n) => n.body).sort(), B.liveNotes().map((n) => n.body).sort());
});
test("moved in one window while it's written in the other: both changes hold", async () => {
  const f = A.saveFolder("Place"), id = await note("words");
  A.editNote(id, { folder: f }, { touch: false }); B.editNote(id, { body: "words and more" });
  await settle(900);
  for (const S of [A, B]) assert.deepEqual([S.noteById(id).folder, S.noteById(id).body], [f, "words and more"]);
});
