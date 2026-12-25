import test from "node:test";
import assert from "node:assert/strict";
import { SETTINGS } from "../server/notebook.js";
import { FOLDER, NOTE, cleanAccount, cleanFolderSet, effective } from "../src/lib/settings.js";

test("the server checks the same settings as the app", () => {
  assert.deepEqual(SETTINGS.folder, FOLDER);
  assert.deepEqual(SETTINGS.note, NOTE);
});

test("the closest layer that sets a setting wins: note, subfolder, folder, then the account", () => {
  const folders = [{ id: "w", name: "Work", set: { offline: false, sort: "name" } }, { id: "c", name: "Clients", parent: "w", set: { sort: "created" } }];
  const account = cleanAccount({ offline: true });
  assert.deepEqual(effective("offline", { folder: "c", folders, account }), { value: false, from: "Work", folder: "w" });
  assert.equal(effective("sort", { folder: "c", folders, account }).value, "created");
  assert.equal(effective("offline", { folder: null, folders, account }).from, "account");
  assert.deepEqual(effective("offline", { note: { set: { offline: true } }, folder: "c", folders, account }), { value: true, from: "note" });
  assert.deepEqual(cleanFolderSet({ color: 9, type: "plain", junk: 1 }), { type: "plain" });
});
