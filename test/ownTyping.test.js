// One's own typing in an encrypted note is never taken for another device's change, and words written before a note was
// locked and deleted reach Recently deleted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadStore, serverNote, settle, net } from "./lib-store.js";

const S = await loadStore();
const { call } = await import("../src/core/server.js");
const Lk = await import("../src/core/locks.js"), A = await import("../src/core/ask.js"), V = await import("../src/core/vault.js");
await S.ensureNotebook(); await S.syncNotebook();
const made = Lk.setUpPassword();
for (let i = 0; i < 300 && !A.asking.open; i++) await settle(10);
A.asking.input = A.asking.input2 = "a shared password"; await A.submit();
for (let i = 0; i < 300 && !Lk.shown.code; i++) await settle(10);
(Lk.codeSaved ?? (() => (Lk.shown.code = "")))();
for (let i = 0; i < 300 && !A.asking.open; i++) await settle(10);
if (A.asking.open) A.answer(true);
await made;
S.saveSettings({ encrypt: true });
const sync = async () => { await S.syncNotebook(); await settle(60); await S.syncNotebook(); };
await sync();
const real = globalThis.fetch;
const loseNext = () => { globalThis.fetch = async (url, o) => { const r = await real(url, o); if (o?.method === "PUT" && String(url).includes("notebook/note")) { globalThis.fetch = real; throw new TypeError("Failed to fetch"); } return r; }; };
const openIt = async (cipher, id) => JSON.parse(await V.openWith(V.vault.key, cipher, id));
async function other(id, body, more = {}) {
  const n = await serverNote(id), { t } = await openIt(n.body, id);
  await call("notebook/note", { method: "PUT", body: { note: { ...n, body: await V.sealWith(V.vault.key, JSON.stringify({ t, b: body }), id) }, base: n.rev, from: "other", ...more } });
}
const copies = () => S.notebook.notes.filter((n) => /conflict/.test(n.title)).length;

for (const [name, more] of [["an app of today", { send: "theirs01" }], ["an app up to 0.1.27", {}]])
  test(`an encrypted note: a lost answer, then ${name} adds a paragraph: it's there, and no copy of one's own typing`, async () => {
    const id = S.addNote({ title: "Secret", body: "one" }); await sync();
    assert.equal((await serverNote(id)).enc, 1);
    S.editNote(id, { body: "one two" }); loseNext(); await S.syncNotebook();
    await other(id, "one two, and theirs", more); await sync();
    assert.equal(S.noteById(id).body, "one two, and theirs"); assert.equal(copies(), 0);
    assert.equal((await openIt((await serverNote(id)).body, id)).b, "one two, and theirs");
  });

test("edited offline, locked, then deleted: its newest words reach Recently deleted once the password is given", async () => {
  const id = S.addNote({ title: "Offline", body: "sent" }); await sync();
  net.down = true;
  S.editNote(id, { body: "sent, and newest" }); await settle(300);
  // as it is after a start on a device that doesn't remember the password: its words are locked in it
  const n = S.noteById(id), key = V.vault.key, was = { t: n.title, b: n.body, base: JSON.parse(JSON.stringify(n.base)) };
  Object.assign(n, { title: "", body: "", base: null, sealed: true, rest: await V.sealWith(key, JSON.stringify(was)) });
  V.vault.key = null;
  S.deleteNote(id); net.down = false; await sync();
  assert.ok(await serverNote(id), "not deleted there before its words can go");
  assert.ok((await S.trashList()).notes.some((x) => x.id === id), "and it's in Recently deleted here");
  V.vault.key = key; await S.unsealAll(); await sync();
  assert.equal(await serverNote(id), null);
  assert.equal((await S.trashNote({ id, kind: "note" })).body, "sent, and newest");
});
