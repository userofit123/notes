// The only copy of the notes (a phone or computer with no server) is kept for good: the browser is asked not to clear
// it when space runs low (best-practice audit BP-4). Failed on 0.1.22.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadStore } from "./lib-store.js";

let asked = 0;
globalThis.navigator.storage = { persist: async () => { asked++; return true; }, persisted: async () => false };
globalThis.window.notesApp = { android: true }; // the Android app with its own account: no server
const S = await loadStore();
await S.ensureNotebook();

test("BP-4: with no server, Notes asks for its storage to be kept", () => {
  assert.equal(asked, 1);
});
