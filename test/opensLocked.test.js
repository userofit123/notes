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
