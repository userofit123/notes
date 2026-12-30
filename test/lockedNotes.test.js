// Notes locked with a password of their own (security audit M-2): their words are never written readable on the
// device, not even in the moment the page goes away. Failed on 0.1.22.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { kept, loadStore, idbDump, hidePage, settle } from "./lib-store.js";

const S = await loadStore();
const root = path.resolve(import.meta.dirname, "..");
const V = await import(new URL(`file://${path.join(root, "src/core/vault.js")}`).href);
await S.ensureNotebook();

test("M-2: a note with its own password isn't put in localStorage when the page hides, and is kept locked", async () => {
  const { lock, key } = await V.makeOwnLock("its own password");
  const f = S.saveFolder("Diary", undefined, { set: { lock: "own" }, lock });
  V.vault.own = new Map([[f, key]]);
  const id = S.newNote({ folder: f });
  S.editNote(id, { title: "Dear diary", body: "a secret only for me" });
  hidePage(); // at once, before the 250 ms write
  const inStorage = [...kept.values()].join("\n");
  assert.doesNotMatch(inStorage, /a secret only for me/, "readable in localStorage");
  await settle(400);
  const rec = Object.values(await idbDump())[0].notes.find((n) => n.id === id);
  assert.ok(rec, "kept on the device");
  assert.doesNotMatch(JSON.stringify(rec), /a secret only for me|Dear diary/, "readable in the database");
  assert.ok(rec.cipher, "kept locked");
});
