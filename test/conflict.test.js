// CS-2: the same note changed on two devices. The device that saved first keeps what is in front of it; the late one
// (offline while the other saved) keeps its words as a copy named for where and when they were written, and both
// devices are told. On 0.1.22 the first device's open note silently changed to the other's words, and its own were
// moved to a copy called "(from another device)", although it wrote them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { server, loadStore, net, onServer, serverNote } from "./lib-store.js";

const S = await loadStore();
await S.ensureNotebook();
await S.syncNotebook();
// the other device: straight to the server (its own copy of the note, version 1)
const other = (note, base) => new Promise((ok) => server["PUT /api/notebook/note"](Object.assign(Readable.from([JSON.stringify({ note, base, from: "other-page" })]), { user: { id: "me" }, headers: { "content-type": "application/json" } }), {}, new URL("http://x/"), (r, code, data) => ok({ code, data })));

test("CS-2: the words that reached the server first keep the note; the late device's are a copy named for it; both devices are told", async () => {
  const id = S.newNote({});
  S.editNote(id, { title: "Bread", body: "flour" });
  await S.syncNotebook();
  // this device goes offline and adds a line; meanwhile the other device saves its own line first
  net.down = true;
  S.editNote(id, { body: "flour\nsalt (written here, offline)" });
  await S.syncNotebook().catch(() => {});
  const r = await other({ id, title: "Bread", body: "flour\nyeast (from the other device)", by: { edited: "Linux computer" } }, 1);
  assert.equal(r.code, 200);
  net.down = false;
  await S.syncNotebook(); await S.syncNotebook();
  // the note keeps the first-saved words, on the server and here
  assert.match((await serverNote(id)).body, /yeast/);
  assert.match(S.noteById(id).body, /yeast/);
  // this device's words are a copy beside it, named for this device and the time
  const copy = S.notebook.notes.find((n) => n.copyOf === id);
  assert.ok(copy, "a copy");
  assert.match(copy.body, /salt \(written here, offline\)/);
  assert.match(copy.title, /^Bread \(conflict copy, .+, \d{1,2}[:.]\d{2}/);
  assert.doesNotMatch(copy.title, /from another device/);
  assert.ok(S.toasts.some((t) => /also changed on another device/.test(t.title)), "told here");
  // the server knows which note it's a copy of, so the other device can say so too
  const there = (await onServer()).notes.map((n) => n.id);
  assert.ok(there.includes(copy.id));
  assert.equal((await serverNote(copy.id)).copyOf, id);
});

test("CS-2: the device that saved first is told when the other device's copy arrives, and its open note stays as it was", async () => {
  const id = S.newNote({});
  S.editNote(id, { title: "Soup", body: "leeks" });
  await S.syncNotebook();
  // the other device made a conflict copy of it (as the test above does from the other side)
  const copyId = crypto.randomUUID();
  assert.equal((await other({ id: copyId, title: "Soup (conflict copy, Android phone, 23:04)", body: "leeks and potatoes", copyOf: id }, 0)).code, 200);
  await S.syncNotebook();
  assert.equal(S.noteById(id).body, "leeks", "the note in front of this device is unchanged");
  assert.ok(S.toasts.some((t) => /changed on another device/.test(t.title) && /Soup \(conflict copy/.test(t.message)), JSON.stringify(S.toasts.map((t) => t.message)));
});
