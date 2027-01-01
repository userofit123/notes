// Notes set to open locked is locked before its database is read, so what's typed meanwhile is never taken for a note.
import { test } from "node:test";
import assert from "node:assert/strict";
import { kept, loadStore } from "./lib-store.js";

kept.set("notes:notebook-settings:notes-notebook:here:local", JSON.stringify({ settings: { lock: "app" }, vault: { check: "x" } }));
const S = await loadStore();
const { vault } = await import("../src/core/vault.js");

test("locked from the first moment, and still once the notes are read", async () => {
  assert.equal(vault.appLocked, true);
  assert.equal(S.mayAsk(), true);
  await S.ensureNotebook();
  assert.equal(vault.appLocked, true);
});

test("encrypted notes without their key here count as asking; without a Notes password nothing does", () => {
  vault.appLocked = false;
  assert.equal(S.mayAsk(), true);
  S.notebook.vault = null;
  assert.equal(S.mayAsk(), false);
});
test("a Notes password without Lock Notes: before the notes are read it isn't known yet, and then it is", () => {
  const key = "notes:notebook-settings:notes-notebook:here:local";
  kept.set(key, JSON.stringify({ settings: { lock: "none" }, vault: { check: "x" } }));
  Object.assign(S.notebook, { loaded: false, vault: { check: "x" } }); vault.appLocked = false;
  assert.deepEqual([S.mayAsk(), S.maySoon()], [false, true]); // held on the page only
  S.notebook.loaded = true;
  assert.deepEqual([S.mayAsk(), S.maySoon()], [true, false]); // no key here: dropped
  vault.key = {};
  assert.deepEqual([S.mayAsk(), S.maySoon()], [false, false]); // the key is here: kept
  vault.key = null; S.notebook.loaded = false;
  kept.set(key, JSON.stringify({ settings: { lock: "app" }, vault: { check: "x" } }));
  assert.deepEqual([S.mayAsk(), S.maySoon()], [true, false]);
});
