// What changed on the server comes here (the second half of a round: sync.js).
import { toRaw } from "vue";
import { dev, takeOver, tookOver } from "../../core/deviceSets.js";
import { call } from "../../core/server.js";
import { cleanAccount, effective } from "../../lib/settings.js";
import { checkGen, ownMoved, isOff } from "../../core/vault.js";
import { toast } from "../notes.js";
import { logError } from "../../core/errorLog.js";
import { notebook, plain, page, setPast, noted, copyOf } from "./state.js";
import { vaultSaves, rekeep, keepSettings } from "./settings.js";
import { folderName, LOCKED_FOLDER, allow, encOf, inUse, isAllowed, checkOff, relocked, covered, lockOf, staying, fromServer, unsealed, tagOf, holds, hold, encryptLeftOvers, openLeftOvers, askedOff, settleLeft, setPulled } from "./locked.js";
import { keep, db, handIn, keptAs, keepAll } from "./keep.js";
import { unwritten } from "./edit.js";
import { keepFolder } from "./folders.js";
import { markRekey, sealVersions, resumeRekey } from "./relock.js";
import { giveNeeds } from "./files.js";
import { later, setAgain } from "./sync.js";
import { swapped, saySwapped } from "./push.js";
import { blocked, waitsBare, waitsFor } from "./waits.js";
import { askOff, opening, setVaultThere, setChangedSaid, setOpening } from "./off.js";

export const folderBase = (f) => ({ name: f.name, parent: f.parent ?? null, set: { ...(f.set ?? {}) }, lock: f.lock ?? null, link: f.link ?? null, order: f.order ?? null, enc: f.enc ? 1 : 0 });
// A folder as the server gives it, as it's kept here (old: its name was locked with an earlier key)
export const folderAsHere = async (f) => ({ ...(await folderName(f)), parent: f.parent ?? null, set: f.set ?? {}, lock: f.lock ?? null, link: f.link ?? null, order: f.order ?? null, enc: f.enc ? 1 : 0, recs: f.recs ?? [] });
// A folder changed here whose name this device can't read yet waits for the Notes password (push). Its name as the server has it
// now is taken all the same: once that can be read (the password was turned off on another device), no password will come any
// more, and the folder, with every note in it, would wait here for good. What was changed here stays, a new name too.
async function nameHere(have, f) {
  const { name, sealedName } = await folderName(f);
  if (!have.dirty || !have.sealedName || have.sealedName === sealedName) return;
  Object.assign(have, { ...(have.name === LOCKED_FOLDER ? { name } : {}), sealedName, enc: f.enc ? 1 : 0, ...(have.base ? { base: { ...have.base, name, enc: f.enc ? 1 : 0 } } : {}) });
  keepFolder(have);
  if (!sealedName) setAgain(true);
}
const loose = new Set(); // notes the server itself has in a folder it doesn't have: read once, not at every sync
export async function pull() {
  const saves = vaultSaves, { folders, notes, settings, vault: sent, retired, prefs, caps, need, under = [] } = await call("notebook");
  notebook.caps = Array.isArray(caps) ? caps : [];
  // how Notes looks and is laid out, the same on every device of this account (core/prefs.js); an older server has none
  // (R) every device is its own: the look and the layout are no longer read from the server. The first time, this
  // device keeps the server's nickname and these settings as they were (core/deviceSets.js, core/prefs.js).
  if (!dev.done) { takeOver({ settings, folders, notes }); if (prefs?.nick && !notebook.prefs?.nick) notebook.prefs = { ...(notebook.prefs ?? {}), nick: prefs.nick }; tookOver(); }
  const lowered = [];
  if (!notebook.settingsDirty && settings) {
    const next = cleanAccount(settings);
    if (next.encrypt) allow("all", false);
    else if (encOf({ folder: null, set: {} }) && inUse() && !isAllowed("all")) { next.encrypt = true; lowered.push({ id: null, name: "" }); }
    if (JSON.stringify(next) !== JSON.stringify(notebook.settings)) { notebook.settings = next; rekeep(); }
  }
  // (the Notes password was turned off on another device: its record stays here while something here is still locked with it)
  const wasVault = notebook.vault, got = saves === vaultSaves && !(saves % 2) ? sent ?? null : wasVault; // (changed here since it was asked: that holds)
  // (an earlier record than this device knows, of the same password's: put back from a backup of the server, or by someone who
  // wants its old password, or its turning off, to count again. Never taken: the newer one goes back there)
  const older = !!got && got.salt === wasVault?.salt && (got.gen ?? 0) < (wasVault.gen ?? 0), now = older ? plain(wasVault) : got;
  if (older) await call("notebook/vault", { method: "PUT", body: { vault: now, old: got.check, from: page } });
  setPast([...(retired ?? []), ...notebook.past, ...(wasVault && now?.salt !== wasVault.salt ? [wasVault] : [])].filter((x, i, a) => x.salt !== now?.salt && a.findIndex((y) => y.check === x.check) === i));
  if (!now && !retired?.length && !notebook.notes.some((n) => n.sealed && (n.rest || n.enc === 1))) setPast([]);
  if (got && got !== wasVault && typeof got.off !== "string") allow("v:" + got.salt, false);
  // (this device never had it on: nothing here was encrypted, so nothing is asked)
  if (got && !wasVault && typeof got.off === "string") allow("v:" + got.salt);
  // (gone, or going, and not by this device: the person is asked)
  const last = !now && wasVault ? retired?.find((x) => x.salt === wasVault.salt) ?? wasVault : null;
  const wasOff = notebook.off;
  notebook.unsure = last ? !isAllowed("v:" + last.salt) : !!now && !!wasVault && !isAllowed("v:" + now.salt) && (await isOff(now));
  notebook.vault = notebook.unsure ? last ?? now : now;
  setVaultThere(now?.check ?? null);
  await checkOff();
  if (notebook.off && !wasOff) relocked((n) => n.enc === 1);
  // (what waited because of it goes in the next round, the way it is kept now)
  if (notebook.vault?.salt !== wasVault?.salt) { blocked.clear(); setAgain(true); }
  // (the password was changed, or the recovery code used, on another device: the key kept here is forgotten, M-6)
  // (and this device sends its notes again with the new key once it's given: it may have sent some with the earlier one)
  if (await checkGen(notebook.vault)) {
    markRekey(notebook.vault?.gen ?? 0);
    if (!notebook.unsure) setChangedSaid(toast("The Notes password was changed on another device", { message: "Type the new one to open your encrypted notes. What you wrote here stays on this device and goes as soon as you do.", level: "warn", life: 60_000, key: "key-changed" }));
  }
  if (notebook.unsure) askOff();
  keepSettings();
  // (looked up by id, on the plain array, not through Vue's watching: with 1,500 notes a find for each note was a second's
  // freeze on a phone after every save, best-practice audit P-C1)
  const there = new Map(notes.map((n) => [n.id, n.rev]));
  const ids = new Set(folders.map((f) => f.id));
  const folderAt = new Map(toRaw(notebook.folders).map((f, i) => [f.id, i]));
  let moved = false;
  for (const f of folders) {
    const have = folderAt.has(f.id) ? notebook.folders[folderAt.get(f.id)] : null;
    if (have?.dirty) { if (have.sealedName) await nameHere(have, f); continue; }
    const { old, ...next } = /** @type {any} */ (await folderAsHere(f)), base = folderBase(next), mine = { folder: f.id, set: {} };
    if (have && (isAllowed("f:" + f.id) || covered(f.id).length)) {
      const then = [...notebook.folders.map((x) => (x.id === f.id ? { ...x, ...next } : x)), ...folders.filter((x) => !folderAt.has(x.id))];
      if (!isAllowed("f:" + f.id)) {
        const was = covered(f.id), l = lockOf(mine), on = (list) => effective("encrypt", { folder: f.id, folders: list, account: notebook.settings }).value;
        if (was.some((x) => !encOf({ folder: x, set: {} }, then)) && (inUse() || encOf(mine) === 2)) {
          next.set = { ...next.set, ...(on(notebook.folders) && !on(then) ? { encrypt: true } : {}) };
          if (l.value !== "none" && lockOf(mine, then).value === "none") { next.set.lock = l.value; next.lock = l.value === "own" ? l.rec : null; }
          lowered.push({ id: f.id, name: next.name });
        }
      } else if (encOf(mine, then)) allow("f:" + f.id, false);
    }
    if (old) { const it = have ?? null; if (it) { ownMoved(f.id, next.lock); Object.assign(it, next, { base, dirty: true }); keepFolder(it); moved = true; continue; } }
    const KEYS = ["name", "sealedName", "parent", "set", "lock", "link", "order", "enc", "recs"], now = (x) => JSON.stringify(KEYS.map((k) => x[k] ?? (k === "set" ? {} : k === "enc" ? 0 : k === "recs" ? [] : null)));
    if (have && now(have) === now(next)) { have.base = base; continue; }
    moved = true;
    next.base = base;
    ownMoved(f.id, next.lock);
    if (have) Object.assign(have, next); else notebook.folders.push({ id: f.id, ...next });
    keepFolder(have ?? notebook.folders.at(-1));
  }
  notebook.lowered = lowered;
  if (moved) rekeep();
  const goneFolders = toRaw(notebook.folders).filter((x) => !x.dirty && !ids.has(x.id));
  // (a note here in a folder deleted on another device is read again: the server has it somewhere else now, S-16. Told by
  // the note, not by the folders that go just now: if the reading fails, the next sync must still know.)
  const known = new Set([...ids, ...toRaw(notebook.folders).filter((x) => x.dirty).map((x) => x.id)]), noFolder = (n) => !!n.folder && !known.has(n.folder);
  const stray = new Set(toRaw(notebook.notes).filter((n) => !n.dirty && !n.gone && n.rev && noFolder(n) && !loose.has(n.id)).map((n) => n.id));
  if (goneFolders.length) {
    const gone = new Set(goneFolders.map((f) => f.id)), rest = notebook.folders.filter((x) => !gone.has(x.id));
    // (one of its notes is encrypted, or isn't there yet: it isn't readable in the next place either)
    const left = notebook.notes.filter((n) => gone.has(n.folder) && !n.stay && (n.enc || n.dirty) && !isAllowed("f:" + n.folder) && encOf(n) && !encOf(n, rest));
    const all = notebook.folders;
    for (const n of left) { notebook.folders = all; staying(n, () => { notebook.folders = rest; }); if (n.stay) keep(n); }
    notebook.folders = rest;
    for (const id of gone) db.remove("folders", id).catch(noted("Something deleted couldn't be cleared from this device"));
  }
  handIn();
  const goneNotes = toRaw(notebook.notes).filter((x) => x.rev && !x.dirty && !there.has(x.id));
  if (goneNotes.length) {
    const gone = new Set(goneNotes.map((n) => n.id));
    notebook.notes = notebook.notes.filter((x) => !gone.has(x.id));
    for (const id of gone) { keptAs.delete(id); db.remove("notes", id).catch(noted("Something deleted couldn't be cleared from this device")); }
  }
  // a note changed here meanwhile is left alone: sending it settles the two. One not kept here is read for this visit.
  let at = new Map(toRaw(notebook.notes).map((n, i) => [n.id, i]));
  const noteAt = (id) => (at.has(id) ? toRaw(notebook.notes)[at.get(id)] : null);
  let want = notes.filter((n) => { const have = noteAt(n.id); return !have || (!have.dirty && (have.rev !== n.rev || stray.has(n.id) || (have.thin && !have.link))); }).map((n) => n.id);
  const lost = new Set(); // (in the server's list, but it can't read them: never taken as empty)
  const staleIds = []; // (their versions are locked again with the current key too, below)
  while (want.length) {
    const { notes: got, unreadable = [] } = await call("notebook/read", { method: "POST", body: { ids: want.slice(0, 200) } });
    for (const id of unreadable) lost.add(id);
    want = want.filter((id) => !lost.has(id));
    if (!got.length) { if (unreadable.length) continue; break; }
    at = new Map(toRaw(notebook.notes).map((n, i) => [n.id, i])); // (the list may have changed while it was asked)
    const batch = [];
    for (const { pictures, ...sentRaw } of got) {
      const raw = fromServer(sentRaw);
      let n = raw;
      // locked on the server: read with its key, or kept shut until the key is given here
      let stale = false;
      if (raw.enc) {
        const { old, ...opened } = (await unsealed({ ...raw, cipher: raw.body })) ?? {};
        stale = !!old;
        n = "body" in opened ? { ...raw, ...opened, cipher: raw.enc === 2 ? raw.body : undefined, sealed: false } : { ...raw, title: "", body: "", cipher: raw.body, sealed: true };
      }
      // (stale: on the server with the notes' earlier key: sent again with the current one, M-6)
      const next = { set: {}, sealed: false, ...n, form: tagOf(raw.enc, raw.rec), ...(raw.enc ? {} : { cipher: undefined }), rest: undefined, waits: undefined, ...(n.sealed ? { pics: pictures ?? [], bks: raw.books ?? [] } : {}), base: n.sealed ? null : copyOf(n), dirty: stale, thin: !!n.link && !stale };
      if (stale) { notebook.state = "saving"; later(300); staleIds.push(n.id); }
      const have = at.has(n.id) ? notebook.notes[at.get(n.id)] : null;
      if (have) handIn();
      if (have?.dirty) continue;
      if (have?.link && (next.link || !next.body)) { next.body = have.body; next.thin = have.thin; } // its words are its file's, read here
      // (CS-2) a conflict copy another device just made of a note here: said on this device too
      if (!have && next.copyOf && at.has(next.copyOf) && notebook.loaded && !notebook.firstPull) {
        const of = notebook.notes[at.get(next.copyOf)];
        toast("A note was also changed on another device", { message: `“${of.title || "Untitled"}” keeps the words that reached the server first. The other device's are next to it, as “${next.title || "a copy"}”.`, level: "warn", key: "conflict:" + next.copyOf });
      }
      // (encrypted for this note, and bound to it: what its key can't open isn't what was saved. The words here stay)
      if (next.sealed && (await swapped(raw))) { saySwapped(n.id, have); if (have && !have.sealed) continue; }
      if (have) ownMoved(have.id, next.lock);
      // (one the server has readable by now was moved by a device that could read it)
      if (have) { if (raw.enc) staying(have, () => Object.assign(have, next)); else { delete have.stay; Object.assign(have, next); } } else { notebook.notes.push(next); at.set(next.id, notebook.notes.length - 1); if (next.link) dispatchEvent(new CustomEvent("notes:linked-back", { detail: next.id })); }
      const shown = notebook.notes[at.get(next.id)];
      holds.delete(toRaw(shown));
      if (shown.cipher && !shown.sealed) hold(shown, shown.cipher, shown.title, shown.body);
      batch.push(shown.stay ? { ...next, stay: plain(shown.stay) } : next);
    }
    // (kept on this device all together, in one go: one write for each note took 10 s on a phone the first time, P-H6)
    await keepAll(batch);
    for (const n of got) if (noFolder(n)) loose.add(n.id);
    const done = new Set(got.map((n) => n.id));
    want = want.filter((id) => !done.has(id));
  }
  for (const id of staleIds) await sealVersions(id).catch(noted("A note's versions couldn't be locked with the new key yet (tried again later)"));
  // (said in Settings > About: how many notes the server has in its list but can't read)
  if (lost.size !== notebook.unread) { notebook.unread = lost.size; if (lost.size) logError("Notes the server couldn't read", new Error(`${lost.size}`)); }
  setPulled(true);
  askOff();
  encryptLeftOvers();
  openLeftOvers();
  if (opening && !askedOff()) { setOpening(false); if (notebook.notes.some((n) => !n.gone && n.enc && !encOf(n))) relocked((n) => n.enc && !encOf(n)); }
  resumeRekey();
  await settleLeft(under);
  giveNeeds(need ?? []);
  // (a folder got its password on another device just now: what was written here waits for it, and that's said at once)
  for (const n of notebook.notes) if (n.dirty && !n.gone && !unwritten(n) && waitsBare(n)) waitsFor(n, lockOf(n).rec);
}
