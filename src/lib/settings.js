// The settings of the notes, in layers: the account's (the defaults for everything), each folder's and subfolder's, and
// each note's. A folder or note that doesn't set one takes its parent's ("Same as …"); the closest layer that sets it wins.
// How things look, the view and the fingerprint are this device's own (core/theme.js, the view toggle, core/locks.js).
// server/notebook.js checks the same shapes (test/settings.test.js keeps the two alike).

import { ancestors } from "./folders.js";

// The account's defaults, as a new account starts.
export const ACCOUNT = { offline: true, type: "rich", sort: "edited", encrypt: true, lock: "none", autolock: 5, doneLast: true }; // (review) ticked items go to the bottom unless turned off
// What a folder or subfolder may set (absent: the same as its parent). lock: "none" (open), "app" (Notes' own lock:
// the Notes password or the fingerprint) or "own" (a password of its own).
export const FOLDER = { offline: [true, false], type: ["rich", "plain"], sort: ["edited", "created", "name"], encrypt: [true, false], lock: ["none", "app", "own"], color: [0, 1, 2, 3, 4, 5, 6, 7] };
// What a note may set.
export const NOTE = { offline: [true, false], lock: ["none", "app", "own"] };
const ACCOUNT_OK = { offline: [true, false], type: FOLDER.type, sort: FOLDER.sort, encrypt: [true, false], lock: ["none", "app"], autolock: [0, 1, 5, 15, 60] };

const pickFrom = (allowed, s) => Object.fromEntries(Object.entries(allowed).filter(([k, ok]) => s && Object.hasOwn(s, k) && ok.includes(s[k])).map(([k]) => [k, s[k]]));
export const cleanFolderSet = (s) => pickFrom(FOLDER, s);
export const cleanNoteSet = (s) => pickFrom(NOTE, s);
export const cleanAccount = (s) => ({ ...ACCOUNT, ...pickFrom(ACCOUNT_OK, s) });

// A folder and the folders it's in, nearest first (src/lib/folders.js).
export function chainOf(id, folders) {
  const byId = (x) => (x ? folders.find((f) => f.id === x && !f.gone) : null);
  const f = byId(id);
  return f ? [f, ...ancestors(folders, id).map(byId)].filter(Boolean) : [];
}
// (R) Every setting is the device's own (src/core/deviceSets.js); only these two stay with the notes on the server,
// because they say how the notes are kept there. The server never calls useLocal, so it reads what it stores.
export const SYNCED = ["encrypt", "lock"];
// (R, decision 18) dir: the order's direction, "down" (newest first, or A to Z: as before) or "up" (oldest first, Z to A)
export const DEVICE_KEYS = ["offline", "type", "sort", "dir", "color", "autolock", "template", "doneLast"];
export const DIRS = ["down", "up"];
// the two directions in words, for the order in use
export const dirLabels = (sort) => (sort === "name" ? { down: "A to Z", up: "Z to A" } : { down: "Newest first", up: "Oldest first" });
let localOf = null;
export const useLocal = (fn) => { localOf = fn; };
const layer = (kind, id, set) => (localOf ? { ...Object.fromEntries(Object.entries(set ?? {}).filter(([k]) => !DEVICE_KEYS.includes(k))), ...(localOf(kind, id) ?? {}) } : set ?? {});
export const ownSet = (kind, x) => layer(kind, x?.id, x?.set);
// The value in force for a key, and where it comes from: { value, from } (from: "note", a folder's name, or "account").
export function effective(key, { folder = null, folders = [], account = ACCOUNT, note = null } = {}) {
  const ns = note ? layer("note", note.id, note.set) : null;
  if (ns && Object.hasOwn(ns, key)) return { value: ns[key], from: "note" };
  for (const f of chainOf(folder, folders)) { const fs = layer("folder", f.id, f.set); if (Object.hasOwn(fs, key)) return { value: fs[key], from: f.name, folder: f.id }; }
  const acc = localOf ? { ...ACCOUNT, ...layer("account", null, account ?? ACCOUNT) } : account ?? ACCOUNT;
  return { value: acc[key] ?? ACCOUNT[key], from: "account" };
}
