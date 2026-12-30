// (R, decisions 1 and 8) making the Notes password encrypts nothing by itself: after the recovery code is saved, Notes
// asks "Encrypt all your notes now?", and "Not now" leaves the notes as they were. A new Notes password needs 4
// characters at least, with a strength hint. 0.1.25 encrypted every note at once and wanted 8 characters.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { loadStore, onServer, settle } from "./lib-store.js";

const S = await loadStore();
const src = (p) => import(new URL(`file://${path.join(path.resolve(import.meta.dirname, ".."), "src", p)}`).href);
const L = await src("core/locks.js"), A = await src("core/ask.js");
await S.ensureNotebook(); await S.syncNotebook();
const waitFor = async (t) => { for (let i = 0; i < 300 && !t(); i++) await settle(10); return t(); };

const n = S.newNote({}); S.editNote(n, { title: "Plain words", body: "still readable on the server" });
await S.syncNotebook();

test("a 4-letter Notes password is taken (3 is not), with a strength hint as it's typed", async () => {
  const made = L.setUpPassword();
  await waitFor(() => A.asking.open);
  assert.equal(A.asking.min, 4);
  A.asking.input = "abc"; A.asking.input2 = "abc"; await A.submit();
  assert.match(A.asking.error, /at least 4/);
  assert.ok(A.strength("abcd") <= 2 && A.strength("Long-and-Varied-9!") === 4 && A.strength("password") === 1);
  A.asking.input = "abcd"; A.asking.input2 = "abcd"; await A.submit();
  assert.ok(await waitFor(() => !!L.shown.code), "the recovery code is shown");
  // nothing is asked about encrypting until the code is saved
  assert.ok(!(A.asking.open && /Encrypt all/.test(A.asking.title)));
  L.codeSaved();
  assert.ok(await waitFor(() => A.asking.open && /Encrypt all your notes now\?/.test(A.asking.title)), "then Notes asks");
  assert.equal(A.asking.no, "Not now");
  A.answer(false);
  assert.equal(await made, true);
  await S.syncNotebook(); await S.syncNotebook();
  const onSrv = (await onServer()).notes.find((x) => x.id === n);
  assert.equal(S.notebook.settings.encrypt, false);
  assert.ok(!onSrv.enc, "Not now: the note stays as it was on the server");
});
