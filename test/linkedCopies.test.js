// The Android app's copies of linked files (FileCopies.java) go when nothing links to them any more, when one can't be
// opened, and when someone signs out or an account leaves the phone.
import { test } from "node:test";
import assert from "node:assert/strict";
const dropped = [], replies = new Map();
globalThis.notesApp = { android: true };
globalThis.Capacitor = { Plugins: { NotesFiles: {
  dropCopies: async (o) => { dropped.push(o.all ? "all" : o.uris.join()); },
  pick: async () => ({ items: [...replies.keys()].map((uri) => ({ uri, kept: "r", name: uri.split("/").pop() })) }),
  read: async ({ uri, offset = 0, length }) => { const b = replies.get(uri); return { copied: true, size: b.length, mtime: 1, base64: b.subarray(offset, offset + length).toString("base64") }; },
} } };
const { loadStore } = await import("./lib-store.js");
const S = await loadStore();
localStorage.setItem("notes:wipe", "1"); // (signed out before this start)
await import("../src/core/session.js");
const { linkFile, linkedBook, pickOnDevice } = await import("../src/core/linked.js");
await S.ensureNotebook();
const soon = () => new Promise((r) => setTimeout(r, 20)), said = async () => { await soon(); return dropped.splice(0); };
const link = (name, folder = null) => linkFile("device", { name, path: `content://app/${name}` }, { folder, root: "" });

test("signed out: every copy goes", async () => assert.deepEqual(await said(), ["all"]));
test("unlinked or deleted, alone or with its folder: its copy goes, the others stay", async () => {
  const a = await link("a.cbz"), b = await link("b.cbz"), f = S.saveFolder("Box"); await link("c.cbz", f);
  assert.deepEqual(await said(), []);
  await S.unlinkNote(a); assert.deepEqual(await said(), ["content://app/a.cbz"]);
  S.deleteNote(b); assert.deepEqual(await said(), ["content://app/b.cbz"]);
  await S.unlinkFolder(f); assert.deepEqual(await said(), ["content://app/c.cbz"]);
});
test("a book that can't be opened is read anew the next time, not from its copy", async () => {
  replies.set("content://app/half.cbz", Buffer.from("PK\x03\x04 broken off"));
  const id = await link("half.cbz");
  await assert.rejects(linkedBook(id)); assert.deepEqual(await said(), ["content://app/half.cbz"]);
  replies.set("content://app/half.cbz", Buffer.from("%PDF-1.7 whole"));
  assert.ok(await linkedBook(id));
});
test("a file looked into and not linked leaves no copy", async () => {
  replies.clear(); replies.set("content://app/thing", Buffer.from([0xff, 0xd8, 0, 0]));
  assert.deepEqual(await pickOnDevice(false), []); assert.deepEqual(await said(), ["content://app/thing"]);
});
test("an account taken off the phone: the copies go", async () => {
  const { accounts, removeAccount } = await import("../src/core/accounts.js");
  accounts.list.push({ id: "other", kind: "server", url: "http://x", name: "Other" });
  await said(); removeAccount("other"); assert.deepEqual(await said(), ["all"]);
});
