import { dropCopies } from "./fileCopies.js";
import { reactive } from "vue";
import { b64, unb64, subtle, fromPassword, keyFrom, newKeyBytes, seal, open, sealText, openText, random, recoveryCode, tidyCode, ITER } from "./crypto.js";

// The Notes password, and what it keeps: encryption, and locks.
//
// Encryption: the notes have a key of their own (32 random bytes). It's kept on the server only locked: once with the
// Notes password, once with a recovery code shown when the password is made. A note in an encrypted folder goes to
// the server locked with that key, so the server never has their words (what it still sees: SecuritySection.vue); this device keeps it readable, to
// open offline. The key, once unlocked, is kept on this device (unless it's turned off), so the password is asked
// once per device.
//
// Locks: Notes itself, a folder or a note can be locked. "app": opened with the Notes password (or a fingerprint, on
// Android), and locked again when Notes has been away a while (Settings: Lock after). "own": a password of its own,
// whose key locks the folder's or note's text everywhere, this device included; it's never kept, only asked.
//
// The vault's record (notebook.vault, on the server): { salt, iter, key (the notes' key, locked with the password),
// recovery (the same, locked with the recovery code), check (a known text locked with the notes' key), gen (raised at
// each new password), old (the notes' earlier keys, each locked with the current one: [{ gen, k }]) }.
export const vault = reactive({
  key: null,          // the notes' key, unlocked (a CryptoKey that can't be read back out)
  appLocked: false,   // Notes is locked: the lock screen shows over it
  open: new Set(),    // folders and notes locked with the Notes password that are unlocked now
  own: new Map(),     // folders and notes with a password of their own that are unlocked now: id → key ("rec:…": a password
                      // that something is still locked with, though its folder has another one now, or is gone)
  records: [],        // the records of earlier Notes passwords (notebook.past): their older keys open with the key here
  past: [],           // keys of an earlier Notes password, turned off since, given again for what is still locked with it
  bio: { can: false, on: false }, // Android: a fingerprint can unlock (can), and is set up on this device (on)
});
const CHECK = "notes-vault", OWN_CHECK = "notes-lock", OFF = "notes-off";
const opens = async (key, record) => (await openText(key, record.check).catch(() => null)) === CHECK;

// ---- the notes' key, kept on this device (IndexedDB can keep a CryptoKey without anything being able to read it) ----
const KEYS = "notes-keys";
const idb = () => new Promise((ok, no) => { const r = indexedDB.open(KEYS, 1); r.onupgradeneeded = () => r.result.createObjectStore("k"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function keyStore(mode, fn) {
  const db = await idb();
  return new Promise((ok, no) => { const t = db.transaction("k", mode), r = fn(t.objectStore("k")); t.oncomplete = () => { db.close(); ok(r?.result); }; t.onerror = t.onabort = () => { db.close(); no(t.error); }; });
}
let slot = "here"; // which account's key (core/notebookDb.js names the database: one per account and person)
export const REMEMBER = "notes:remember-key";
let leaving = false; // (signing out: nothing is kept open on this device from here on, whatever that setting says)
export const remembers = () => !leaving && localStorage.getItem(REMEMBER) !== "0";
// The key's generation (the vault record's gen, raised when the password is changed or the recovery code used): a
// device that remembered the key of an older generation forgets it and asks for the password again (security audit
// M-6: a new password didn't sign the key out anywhere). Kept beside the key.
let keyGen = 0;
export async function loadKey(name) {
  slot = name;
  vault.key = null; keyGen = 0;
  left = []; leftKeys.clear();
  try { vault.key = (await keyStore("readonly", (s) => s.get(slot))) ?? null; keyGen = (await keyStore("readonly", (s) => s.get(slot + ":gen"))) ?? 0; left = (await keyStore("readonly", (s) => s.get(slot + ":left"))) ?? []; } catch { /* no database here */ }
  return vault.key;
}
const keepKey = (key, gen = keyGen) => { keyGen = gen; return remembers() ? keyStore("readwrite", (s) => { s.put(key, slot); s.put(gen, slot + ":gen"); }).catch(() => {}) : Promise.resolve(); };
export const forgetKey = () => keyStore("readwrite", (s) => { s.delete(slot); s.delete(slot + ":gen"); }).catch(() => {});
// Signing out (core/locks.js leave, core/session.js): what is still written here goes locked, then the key goes, and the
// fingerprint that gives it. Words not sent yet wait for the Notes password at the next sign-in. What stays is the keys of
// locks taken off (left, below), until the server has nothing under them: each waits under the lock there is now.
export function stopRemembering() { leaving = true; }
export async function forgetHere() {
  await forgetKey();
  if ((localStorage.getItem(BIO) ?? slot) === slot) await bioForget();
}
// The keys kept for accounts and people whose notes leave this device (fits: as in clearNotebooks). all: also those of locks
// taken off, when the account itself is gone.
export async function forgetKeys(fits, { all = false } = {}) {
  try {
    const mine = (k) => { const [, name, what] = /^(.*?)(:gen|:left)?$/.exec(String(k)); return fits(name) && (all || what !== ":left"); };
    const gone = (await keyStore("readonly", (s) => s.getAllKeys())).filter(mine);
    if (gone.length) await keyStore("readwrite", (s) => { for (const k of gone) s.delete(k); });
  } catch { /* no database here */ }
}
// The vault's record as the server has it now: the key this device remembers is of an older generation (the password
// was changed, or the recovery code used, on another device): it's forgotten here, and the password asked for again.
// (or it's another password altogether: the one before was turned off, and a new one made)
export async function checkGen(record) {
  if (!record || !vault.key || ((record.gen ?? 0) <= keyGen && (await opens(vault.key, record)))) return false;
  vault.key = null; lastRaw = null;
  await forgetKey();
  relockAll();
  dropCopies();
  return true;
}
export async function setRemember(on) {
  localStorage.setItem(REMEMBER, on ? "1" : "0");
  if (on && vault.key) await keepKey(vault.key); else if (!on) await forgetKey();
  // (encrypted notes are kept locked on this device while it doesn't remember the key: stores/notebook.js atRest)
  dispatchEvent(new CustomEvent("notes:remember"));
}

// ---- making, unlocking and changing it ----
async function wrap(raw, password, salt, iter) { return b64(await seal(await fromPassword(password, salt, iter), raw)); }
async function unwrap(wrapped, password, salt, iter) { return open(await fromPassword(password, salt, iter), unb64(wrapped)); }
// A new Notes password: a new key for the notes. Gives the vault's record (for the server) and the recovery code (shown once).
// Nothing is kept yet: the record goes to the server, and the key is kept here, only once the person has saved the
// recovery code (useVault; common-sense audit CS-1: closing Notes before that lost the code for good).
// past: the records of the ones turned off before. Its generation is above theirs, so a device (an app up to 0.1.27 too)
// that still has the key of one of them forgets it.
export async function createVault(password, past = []) {
  const raw = newKeyBytes(), salt = b64(random(16)), code = recoveryCode();
  const key = await keyFrom(raw);
  const record = { salt, iter: ITER, key: await wrap(raw, password, salt, ITER), recovery: await wrap(raw, tidyCode(code), salt, 200_000), check: await sealText(key, CHECK), at: Date.now(), gen: Math.max(-1, ...past.map((x) => x.gen ?? 0)) + 1 };
  return { record, code, key, raw };
}
// The new vault is in use (its record saved on the server): its key unlocks the notes here from now on.
export async function useVault({ key, raw }, gen = 0) { vault.key = key; lastRaw = raw; await keepKey(key, gen); }
// A new recovery code for the same key (the old one stops working), after the password was just given.
export async function newRecovery(record, code) {
  if (!lastRaw) throw new Error("Unlock first");
  return { ...record, recovery: await wrap(lastRaw, tidyCode(code), record.salt, 200_000), at: Date.now() };
}
export { recoveryCode };
let lastRaw = null; // the key's bytes, just after it was unlocked with the password: to set up a fingerprint then, or change the password
// The Notes password (or the recovery code, recovery: true) against the vault's record: true when it opens it.
export async function unlockVault(record, secret, { recovery = false } = {}) {
  try {
    const raw = recovery ? await unwrap(record.recovery, tidyCode(secret), record.salt, 200_000) : await unwrap(record.key, secret, record.salt, record.iter);
    const key = await keyFrom(raw);
    if ((await openText(key, record.check)) !== CHECK) return false;
    // (kept at the record's generation: kept at the one it had, the next look at the server would forget it again)
    vault.key = key; lastRaw = raw; await keepKey(key, record.gen ?? 0);
    return true;
  } catch { return false; }
}
// Only checks the password (to unlock Notes, or a folder locked with it): the record isn't changed.
export async function checkPassword(record, password) {
  try { const raw = await unwrap(record.key, password, record.salt, record.iter); lastRaw = raw; return (await openText(await keyFrom(raw), record.check)) === CHECK; } catch { return false; }
}
// A new password for the same key (after the old one, or the recovery code, was just given): a new record, same notes.
// The key's generation goes up: every other device that remembered it forgets it (checkGen).
export async function rewrap({ off: _off, ...record }, password) {
  if (!lastRaw) throw new Error("Unlock first");
  return { ...record, key: await wrap(lastRaw, password, record.salt, record.iter), at: Date.now(), gen: (record.gen ?? 0) + 1 };
}
// A new password with a new key for the notes (security audit M-6: someone who knew the old password, or kept a copy
// of the old record, gets nothing written from now on). The earlier keys stay in the record, locked with the new one,
// so whatever was written with them (on a device that's offline now, in a version, a picture) still opens; the notes
// are written again with the new key (stores/notebook.js rekeyNotes). The recovery code changes too: the old one opened
// the old key. Needs the key's bytes: the password (or the recovery code) was just given.
// (off: a new password takes back turning it off)
export async function newKey({ off: _off, ...record }, password, code) {
  if (!lastRaw) throw new Error("Unlock first");
  const raw = newKeyBytes(), key = await keyFrom(raw), was = await keyFrom(lastRaw);
  const old = [{ gen: record.gen ?? 0, k: b64(await seal(key, lastRaw)) }];
  for (const o of record.old ?? []) { try { old.push({ gen: o.gen, k: b64(await seal(key, await open(was, unb64(o.k)))) }); } catch { /* one that can't be opened stays out */ } }
  const next = { ...record, key: await wrap(raw, password, record.salt, record.iter), recovery: await wrap(raw, tidyCode(code), record.salt, 200_000),
    check: await sealText(key, CHECK), old: old.slice(0, 100), at: Date.now(), gen: (record.gen ?? 0) + 1 };
  return { record: next, key, raw };
}
// The notes' earlier keys (record.old), opened with the current one: [CryptoKey], newest first
const olds = new Map();
export async function oldKeys(record) {
  if (!vault.key || !record?.old?.length) return [];
  const tag = `${record.check}:${record.old.length}`, key = vault.key, had = olds.get(tag);
  if (had?.key === key) return had.keys;
  const keys = [];
  for (const o of record.old) { try { keys.push(await keyFrom(await open(key, unb64(o.k)))); } catch { /* not this key's */ } }
  olds.set(tag, { key, keys });
  return keys;
}
// Turning the Notes password off is said in its record by a text locked with the notes' key: only a device that has
// the password can say it. (not bound to the record, as servers and apps before N-20 wouldn't take it: a server can show it
// again later. That's why the other devices ask their person, stores/notebook.js askOff)
export const sealOff = (record) => sealText(vault.key, OFF);
export const isOff = async (record) => typeof record?.off === "string" && !!vault.key && (await openText(vault.key, record.off).catch(() => null)) === OFF;
// Text or a file locked with the notes' key: opened with the current key, or else an earlier one (old: true, so it's
// locked again with the current key). Throws when no key here opens it.
async function notesKeys(record) {
  const keys = vault.key ? [vault.key, ...(await oldKeys(record))] : [];
  for (const r of vault.records) keys.push(...(await oldKeys(r)));
  return [...keys, ...vault.past];
}
// Which of these records' passwords haven't been given yet
export async function pastShut(records) {
  const keys = await notesKeys(null), out = [];
  for (const r of records) if (!(await Promise.all(keys.map((k) => opens(k, r)))).some(Boolean)) out.push(r);
  return out;
}
// A Notes password that was turned off, for what is still locked with its key (record: as it was then)
export async function unlockPast(record, secret) {
  try {
    const key = await keyFrom(await unwrap(record.key, secret, record.salt, record.iter)), keys = [key];
    if ((await openText(key, record.check)) !== CHECK) return false;
    for (const o of record.old ?? []) { try { keys.push(await keyFrom(await open(key, unb64(o.k)))); } catch { /* not this key's */ } }
    vault.past = [...vault.past, ...keys];
    return true;
  } catch { return false; }
}
export async function openNotesText(record, s, ad = null) {
  const keys = await notesKeys(record);
  for (let i = 0; i < keys.length; i++) { try { return { text: await openText(keys[i], s, ad), old: i > 0 }; } catch { /* the next */ } }
  throw new Error("locked");
}
// A file (a picture), whichever lock it is under: tried with the notes' keys and every password of its own that is open
// now. key: the one that opened it. null: none does.
export const allKeys = async (record) => [...(await notesKeys(record)), ...ownKeys()];
export async function openAnyFile(record, blob, type = "image/webp") {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  for (const key of await allKeys(record)) { try { return { blob: new Blob([await open(key, bytes)], { type }), key }; } catch { /* the next */ } }
  return null;
}
// This device keeps the key at the record's new generation (after its own change of password)
export const keepGen = (gen) => (vault.key ? keepKey(vault.key, gen) : Promise.resolve());
export function lockKeyAway() { lastRaw = null; }

// ---- text and files, with the notes' key or a lock's own ----
export const sealWith = (key, text, ad = null) => sealText(key, text, ad);
export const openWith = (key, s, ad = null) => openText(key, s, ad);
export async function sealFile(key, blob) { return new Blob([await seal(key, new Uint8Array(await blob.arrayBuffer()))], { type: "application/octet-stream" }); }
export async function openFile(key, blob, type = "image/webp") { return new Blob([await open(key, new Uint8Array(await blob.arrayBuffer()))], { type }); }

// ---- a password of its own (a folder or a note): its record is { s: salt, i: rounds, c: check, o: its earlier keys, each
// locked with this one }, as base64 JSON ----
// With a new password the earlier keys go with it, so what is still locked with one (a version, a deleted note, a copy from
// a device that hadn't heard yet) opens with the new password too.
const ownInfo = new WeakMap(); // a lock's key → { raw (its bytes), rec, olds: [{ raw, key }] }
async function ownKey(password, salt, iter) {
  const base = await subtle().importKey("raw", new TextEncoder().encode(String(password).normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  const raw = new Uint8Array(await subtle().deriveBits({ name: "PBKDF2", salt: unb64(salt), iterations: iter, hash: "SHA-256" }, base, 256));
  return { raw, key: await keyFrom(raw) };
}
// was: the key of the password it had; max: the longest record the server keeps (one from before this holds 400 letters)
export async function makeOwnLock(password, was = null, max = 4000) {
  const salt = b64(random(16)), { raw, key } = await ownKey(password, salt, ITER), before = was && ownInfo.get(was);
  const olds = before ? [{ raw: before.raw, key: was }, ...before.olds] : [], c = await sealText(key, OWN_CHECK), o = [];
  const text = (list) => btoa(JSON.stringify({ s: salt, i: ITER, c, ...(list.length ? { o: list } : {}) }));
  for (const x of olds) { const next = [...o, b64(await seal(key, x.raw))]; if (text(next).length > max) break; o.push(next.at(-1)); }
  const lock = text(o);
  ownInfo.set(key, { raw, rec: lock, olds });
  return { lock, key };
}
export async function openOwnLock(lock, password) {
  try { const { s, i } = JSON.parse(atob(lock)); return await ownOf(lock, await ownKey(password, s, i)); } catch { return null; }
}
// This key as the one of this record, with the earlier ones that go with it (null: it isn't)
async function ownOf(lock, { raw, key }) {
  const { c, o = [] } = JSON.parse(atob(lock)), olds = [];
  if ((await openText(key, c)) !== OWN_CHECK) return null;
  for (const x of o) { try { const r = await open(key, unb64(x)); olds.push({ raw: r, key: await keyFrom(r) }); } catch { /* not this one's */ } }
  ownInfo.set(key, { raw, rec: lock, olds });
  return key;
}
// ---- the key of a password of its own that was taken off on this device ----
// The rule: the device that takes a lock off keeps its key until the server has nothing under it any more. The words change
// lock at once, and their pictures, books and versions follow: stopped between, those would be left under a password that's
// nobody's any more. (A new password of its own takes the earlier key with it, makeOwnLock.) The key waits under the lock
// there is now, or as it is when there's none: then nothing it opens is to stay locked.
let left = []; // [{ of (the folder or note), rec, tag (the lock there is now), k (the key's bytes, locked with that lock's key) }]
const leftKeys = new Map(); // salt → key, those open now
const saveLeft = () => keyStore("readwrite", (s) => (left.length ? s.put(left, slot + ":left") : s.delete(slot + ":left"))).catch(() => {});
export const leftLocks = () => [...left];
// key: of the lock taken off now (null: only those kept before get the new lock); now: the lock there is from now on, { tag, key }
export async function leaveLock(of, key, now) {
  const next = [];
  for (const k of new Set([key, ...left.filter((x) => x.of === of).map((x) => leftKeys.get(saltOf(x.rec)))].filter((x) => ownInfo.has(x)))) {
    const { raw, rec } = ownInfo.get(k);
    next.push({ of, rec, tag: now.tag, k: b64(now.key ? await seal(now.key, raw) : raw) });
    leftKeys.set(saltOf(rec), k);
  }
  if (!next.length) return;
  left = [...left.filter((x) => !next.some((y) => y.rec === x.rec)), ...next];
  await saveLeft();
}
export async function dropLeft(x) { left = left.filter((y) => y.rec !== x.rec); leftKeys.delete(saltOf(x.rec)); await saveLeft(); }
export async function openLeft(record) {
  for (const x of left) {
    if (leftKeys.has(saltOf(x.rec))) continue;
    for (const k of x.tag === "0" ? [null] : await allKeys(record)) {
      try { const raw = k ? await open(k, unb64(x.k)) : unb64(x.k), key = await ownOf(x.rec, { raw, key: await keyFrom(raw) }); if (key) { leftKeys.set(saltOf(x.rec), key); break; } } catch { /* the next */ }
    }
  }
}
// Does this key (or an earlier one that goes with it) open what is locked with this record's password, or this locked copy?
export async function opensFor(key, rec, { id = null, cipher = null } = {}) {
  let c = null;
  try { c = JSON.parse(atob(rec)).c; } catch { /* not a record */ }
  for (const k of [key, ...(ownInfo.get(key)?.olds ?? []).map((x) => x.key)]) {
    if (c && (await openText(k, c).catch(() => null)) === OWN_CHECK) return true;
    if (cipher && (await openText(k, cipher, id).catch(() => null)) !== null) return true;
  }
  return false;
}
const salts = new Map();
export function saltOf(rec) {
  if (!rec) return null;
  if (!salts.has(rec)) { let s = null; try { s = JSON.parse(atob(rec)).s ?? null; } catch { /* not a record */ } salts.set(rec, s); }
  return salts.get(rec);
}
export const recOf = (key) => ownInfo.get(key)?.rec ?? null;
// Every key of a password of its own that is open now, the earlier ones too
export const ownKeys = () => [...new Set([...vault.own.values(), ...leftKeys.values()].flatMap((k) => [k, ...(ownInfo.get(k)?.olds ?? []).map((x) => x.key)]))];
// The open key of this lock (lockOf in the store), or null: under its own name, or opened for something else that is locked
// with the very same password (a note, an earlier version or a deleted one it was asked for)
export function ownFor(l) {
  if (l?.value !== "own") return null;
  const key = vault.own.get(l.owner) ?? null, salt = saltOf(l.rec);
  if (key && (!salt || !recOf(key) || saltOf(recOf(key)) === salt)) return key;
  return (salt && [...vault.own.values()].find((k) => saltOf(recOf(k)) === salt)) || null;
}
// A folder's or note's lock is another one now (rec): a key open here for the one before stays open under its own name, and
// is never taken for the new one's.
export function ownMoved(id, rec) {
  const key = vault.own.get(id), was = key && recOf(key);
  if (!was || saltOf(was) === saltOf(rec)) return;
  const next = new Map(vault.own);
  next.delete(id); next.set("rec:" + saltOf(was), key);
  vault.own = next;
}

// ---- locking again ----
let away = 0;
export function relockAll() {
  dispatchEvent(new CustomEvent("notes:locking")); // (what was just typed is kept while its key is still here)
  vault.open = new Set();
  vault.own = new Map();
  vault.past = [];
  for (const x of left) if (x.tag !== "0") leftKeys.delete(saltOf(x.rec));
  lockKeyAway();
  dispatchEvent(new CustomEvent("notes:relock"));
}
// Notes locks itself when it's been out of sight this many minutes (0: as soon as it's out of sight).
export function watchAway(minutes, appLock) {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") { away = Date.now(); if (minutes() === 0) lockNow(appLock()); return; }
    if (away && Date.now() - away >= minutes() * 60_000) lockNow(appLock());
    away = 0;
  });
}
export function lockNow(appLock) { relockAll(); if (appLock) vault.appLocked = true; }

// ---- Android: a fingerprint (NotesBiometricPlugin keeps the key's bytes locked by the phone's own key store) ----
const BIO = "notes:fingerprint-for"; // whose key it gives (slot): the phone keeps one
const bioPlugin = () => (window.notesApp?.android ? window.Capacitor?.Plugins?.NotesBiometric ?? null : null);
export async function bioCheck() {
  const p = bioPlugin();
  if (!p) return (vault.bio = { can: false, on: false });
  try { const r = await p.status(); vault.bio = { can: !!r.can, on: !!r.on }; } catch { vault.bio = { can: false, on: false }; }
  return vault.bio;
}
// Set up after the password was just given (the key's bytes are known then).
export async function bioEnroll() {
  const p = bioPlugin();
  if (!p || !lastRaw) return false;
  try { await p.enroll({ secret: b64(lastRaw) }); localStorage.setItem(BIO, slot); vault.bio.on = true; return true; } catch { return false; }
}
export async function bioForget() { try { await bioPlugin()?.forget(); } catch {} vault.bio.on = false; }
// The fingerprint: unlocks (gives the notes' key) when the phone says it's the owner's.
export async function bioUnlock(record) {
  const p = bioPlugin();
  if (!p) return false;
  try {
    const { secret } = await p.unlock({ title: "Unlock Notes", subtitle: "Use your fingerprint" });
    const raw = unb64(secret), key = await keyFrom(raw);
    if ((await openText(key, record.check)) !== CHECK) return false;
    vault.key = key; lastRaw = raw; await keepKey(key, record.gen ?? 0);
    return true;
  } catch { return false; }
}
