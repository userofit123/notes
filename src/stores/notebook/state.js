// The notes, folders and settings as the page has them, and the small things every other part reads.
import { computed, reactive } from "vue";
import { dev, withoutDevice } from "../../core/deviceSets.js";
import { ACCOUNT, cleanAccount } from "../../lib/settings.js";
import { vault } from "../../core/vault.js";
import { logError } from "../../core/errorLog.js";

// (a write to this device's database that failed: not a reason to stop, but kept in Settings > About > Problems, BP-8)
export const noted = (what) => (e) => logError(what, e);

// The notes (stores/notes.js is the pop-ups). Every change is kept on this device first, then
// sent to the server a moment later. Without a connection it waits here and goes out by itself when the server is back;
// on a phone's own account there is no server and this device's copy is the only one.
// A note: { id, title, body (Markdown), type "rich" | "plain", folder, pinned, at, created } and, for the sending:
// rev (the server's version this copy started from, 0: not there yet), base (that version), dirty, gone (deleted here).
// state: "saving", "saved", "here" (kept on this device, not on the server yet) or "failed" (kept nowhere but on screen).
// settings: the account's (src/lib/settings.js), sent like a note. A folder: { id, name, parent (the folder a subfolder is
// in), set (its own settings) }. A note's own settings: set. thin: a note not kept on this device (its folder's
// "Keep offline" is off): its text is read from the server when it's opened, and isn't kept here.
// All notes' settings as this device uses them: its own (core/deviceSets.js) over encryption and the lock, which
// come with the notes from the server.
export const accountNow = computed(() => ({ ...ACCOUNT, ...withoutDevice(notebook.settings), ...dev.account }));
export const notebook = reactive({ loaded: false, firstPull: false, notes: [], folders: [], state: "saved", away: 0, syncError: null, unread: 0, caps: [], settings: cleanAccount({}), settingsDirty: false, vault: null, off: false, unsure: false, lowered: [], waiting: [], past: [], prefs: null });
// (off: the Notes password is being turned off, as this device was told to or agreed to: core/vault.js isOff. unsure: the
// server says it was turned off, and lowered: that encryption is off for all notes or a folder ({ id, name }); this device
// wasn't told by its own person yet: askOff)
export const setPast = (list) => { notebook.past = list; vault.records = list; };
export const UNSENT = "notes:notebook-unsent";
export const FIELDS = ["title", "body", "type", "folder", "pinned", "set", "lock", "link"];
export const plain = (n) => JSON.parse(JSON.stringify(n));
export const copyOf = (n) => Object.fromEntries(FIELDS.map((k) => [k, k === "set" ? { ...(n.set ?? {}) } : n[k] ?? null]));
export const sameVal = (a, b) => (a && typeof a === "object") || (b && typeof b === "object") ? JSON.stringify(a ?? {}) === JSON.stringify(b ?? {}) : (a ?? null) === (b ?? null);
export const differs = (n, sent) => FIELDS.some((k) => !sameVal(n[k], sent[k]));
export const page = crypto.randomUUID(); // this page, so it knows its own changes when the server announces them
// (held while this page is open: another page of Notes on this device can tell that this one is gone, S-2)
export const TAB_LOCK = "notes-page-";
globalThis.navigator?.locks?.request(TAB_LOCK + page, () => new Promise(() => {})).catch(() => {});
export const noteById = (id) => notebook.notes.find((n) => n.id === id && !n.gone);
// localStorage can be full (it's small, and Safari's smaller still): a mark that doesn't fit must never stop the note
// itself from being kept (best-practice audit BP-1). Says whether it was written.
export function mark(key, value) {
  try { localStorage.setItem(key, value); if (localStorage.getItem(key) !== value) throw Object.assign(new Error(`"${key}" didn't fit`), { name: "QuotaExceededError" }); return true; }
  catch (e) { logError("localStorage is full", e); return false; }
}
export const sameNote = (a, b) => FIELDS.every((k) => sameVal(a[k], b[k]));
