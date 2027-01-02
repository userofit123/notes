// What changed here goes to the server (the first half of a round: sync.js).
import { deviceName } from "../../core/device.js";
import { levelOf } from "../../lib/folders.js";
import { call } from "../../core/server.js";
import { pictureIds, settle } from "../../lib/notebook.js";
import { bookIds } from "../../lib/books.js";
import { ownFor, vault, sealWith, ownKeys, ownMoved, saltOf, recOf, pastShut } from "../../core/vault.js";
import { toast } from "../notes.js";
import { logError } from "../../core/errorLog.js";
import { notebook, page, noted, differs, copyOf, sameVal } from "./state.js";
import { keepSettings } from "./settings.js";
import { folderSealed, lockOf, formOf, held, hold, formHere, staying, fromServer, unsealed, tagOf, encOf, keyOf, shutNote } from "./locked.js";
import { db, keep, editsOf, writes, handIn } from "./keep.js";
import { aside } from "./windows.js";
import { unwritten } from "./edit.js";
import { keepFolder } from "./folders.js";
import { settleArrivals } from "./arrivals.js";
import { canRelock, formNow, relockVersions, notesForm } from "./relock.js";
import { retryPictures, owe, giveFiles } from "./files.js";
import { sendNewPictures } from "./pictures.js";
import { queueBook } from "./books.js";
import { setAgain } from "./sync.js";
import { folderBase } from "./pull.js";
import { waitsFor, waitsBare, blocked } from "./waits.js";

// What the server gives for a note is locked with a key that is open here, for a certain note (n2:, core/crypto.js), and
// doesn't open: it's another note's, or was changed (N-20)
export async function swapped(raw) {
  if (!String(raw.body).startsWith("n2:")) return false;
  if (raw.enc === 2) return ownKeys().some((k) => saltOf(recOf(k)) === saltOf(raw.rec));
  return !!vault.key && !notebook.unsure && !(await pastShut(notebook.past)).length;
}
const swapSaid = new Set();
export function saySwapped(id, have) {
  if (swapSaid.has(id)) return;
  swapSaid.add(id);
  const kept = have && !have.sealed;
  logError("A note from the server doesn't open", new Error(id));
  toast("The server sent the wrong text for a note", { message: `${kept ? `“${(have.title || "Untitled").slice(0, 60)}” stays as it is on this device` : "That note can't be opened"}. Its encrypted text on the server was changed or belongs to another note.`, level: "warn", life: 864e5, key: "swapped:" + id });
}
// on: a note whose copy on the server can't be opened is passed over (the notes' key is known to be the current one)
export async function push(on = false) {
  if (notebook.settingsDirty) {
    const sent = JSON.stringify(notebook.settings);
    await call("notebook/settings", { method: "PUT", body: { settings: notebook.settings, from: page } });
    if (JSON.stringify(notebook.settings) === sent) { notebook.settingsDirty = false; keepSettings(); }
  }
  // notes deleted here go first: a folder's deletion moves its notes up on the server (a new version of each), and a
  // note deleted after it would then look changed there and come back (functionality audit S-1, S-14)
  // (one the server never had goes last, with the live ones: its folder is there by then)
  for (const n of notebook.notes.filter((x) => x.dirty && x.gone && x.rev)) try { await sendNote(n); } catch (e) { if (e?.message !== "locked" || e.status !== 0 || (e.enc === 1 && !on)) throw e; waitsFor(n, e.rec); }
  await settleArrivals();
  // top folders first: a subfolder's folder must be there before it
  for (const f of notebook.folders.filter((x) => x.dirty).sort((a, b) => levelOf(notebook.folders, a.id) - levelOf(notebook.folders, b.id))) {
    const name = f.name || "Untitled", was = JSON.stringify([f.name, f.parent, f.set, f.lock, f.link, f.order]);
    if (f.gone) {
      // (a fresh one was never sent: the server may have another device's under the same id, which stays)
      if (!f.fresh) await call("notebook/folder/delete", { method: "POST", body: { id: f.id, from: page } });
      notebook.folders = notebook.folders.filter((x) => x.id !== f.id);
      await db.remove("folders", f.id).catch(noted("Something deleted couldn't be cleared from this device"));
    } else {
      // (an encrypted name: sent encrypted, so it waits for the key; one this device couldn't read waits too, M-7)
      const sealName = folderSealed(f);
      if ((sealName || f.sealedName) && !vault.key) continue;
      const out = sealName ? await sealWith(vault.key, name) : name;
      // (N-63) what was changed here, against the copy it started from: only that goes over what the server has
      const b = f.base, set = f.set ?? {}, at = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : null);
      const changed = b && [...["name", "parent", "link", "order"].filter((k) => JSON.stringify(f[k] ?? null) !== JSON.stringify(b[k] ?? null)), ...(sealName !== !!b.enc || sealName ? ["name"] : []),
        ...[...new Set([...Object.keys(set), ...Object.keys(b.set)])].filter((k) => at(set, k) !== at(b.set, k) || (k === "lock" && (f.lock ?? null) !== b.lock)).map((k) => "set." + k)];
      const sentAs = { ...folderBase(f), enc: sealName ? 1 : 0 };
      try { await call("notebook/folder", { method: "PUT", body: { ...(b ? { changed, wasLock: { value: at(b.set, "lock"), rec: b.lock } } : {}), id: f.id, name: out, ...(sealName ? { enc: 1 } : {}), parent: f.parent ?? null, set: f.set ?? {}, lock: f.lock ?? null, link: f.link ?? null, order: f.order ?? null, key: notebook.vault?.salt ?? null, from: page } }); f.enc = sealName ? 1 : 0; f.base = sentAs; }
      catch (e) {
        // deleted on another device meanwhile: it stays deleted (it's in Recently deleted), and leaves here too (S-15)
        if (e.status === 410) {
          notebook.folders = notebook.folders.filter((x) => x.id !== f.id);
          await db.remove("folders", f.id).catch(noted("Something deleted couldn't be cleared from this device"));
          toast(`“${f.name}” was deleted on another device`, { message: "It's in Recently deleted, with what was in it.", level: "warn", key: "folder-gone:" + f.id });
          continue;
        }
        if (e.status === 409 && e.data?.error === "no-vault") continue; // (told by the notebook, read next: pull)
        if (e.status !== 409 || e.data?.error !== "too-many") throw e;
        // it stays here and is tried again each round; the notes go out without it
        if (!f.stuck) toast("This folder stays on this device only", { message: "There are too many folders on the server. The notes in it are still sent.", level: "warn" });
        f.stuck = true;
        keepFolder(f);
        continue;
      }
      delete f.fresh;
      // the server has its notes in no folder: they are sent again, now that it knows the folder
      if (f.stuck) { delete f.stuck; for (const n of notebook.notes) if (n.folder === f.id && !n.gone && !unwritten(n)) { n.dirty = true; keep(n); } }
      if (JSON.stringify([f.name, f.parent, f.set, f.lock, f.link, f.order]) === was && !f.gone) f.dirty = false;
      keepFolder(f);
    }
  }
  // a locked note waits for its key (the Notes password, given on this device) before it can go
  // (one locked on this device only, atRest, waits for the key too: its words aren't on the page before that)
  for (const n of notebook.notes.filter((x) => x.dirty && !(x.sealed && x.rest && !x.gone))) {
    if (!n.gone && !canSend(n)) { waitsFor(n, waitsBare(n) ? lockOf(n).rec : null); continue; }
    try { await sendNote(n); } catch (e) { if (e?.message !== "locked" || e.status !== 0 || (e.enc === 1 && !on)) throw e; waitsFor(n, e.rec); }
  }
  await retryPictures();
}

// What was sent of a note and not answered yet: note id → [{ send, sent }]. Each send has a name (send), which the server
// keeps with the note; the names are kept with the note here too (n.tried), so one whose answer got lost is known as this
// device's own even after Notes was closed.
export const unanswered = new Map();
// The server's copy is newer than the one this device started from. Is it this device's own earlier send, or made from it?
// Then that is what both started from, not another device's change. (An older server keeps no names: told by the words.)
function ownSend(n, theirs) {
  const mine = unanswered.get(n.id) ?? [], names = theirs.sends ?? [];
  const last = names.findLast((x) => n.tried?.includes(x));
  const known = mine.find((x) => (last ? x.send === last : !theirs.sends && !differs(theirs, x.sent)));
  return known?.sent ?? (last && last === names.at(-1) ? copyOf(theirs) : null);
}
const answered = (n) => { unanswered.delete(n.id); delete n.tried; };
// A deleted note with words the server never had goes there first, so they wait in Recently deleted as any other's do. Not
// a blank one, nor a linked one (its file stays where it is).
// (unsent: changed here and locked since, so that can't be seen from its words)
const unsentWords = (n) => n.gone && !n.forget && !n.link && (!!n.unsent || (n.sealed ? !n.rev : !!(n.title?.trim() || n.body?.trim()) && (!n.rev || (!!n.base && ["title", "body"].some((k) => !sameVal(n[k], n.base[k]))))));
// Is its locked copy locked the way it would be sent (f: formOf)? Said to be under another password than it is, nothing would
// ever open it
const fits = (n, f) => f.enc === n.enc && (!!n.sealed || f.enc !== 2 || saltOf(n.rec) === saltOf(f.rec));
export const canSend = (n) => { const f = formOf(n); return !f.enc || !!f.key || (fits(n, f) && !!n.cipher && !(n.sealed && n.rest)); };
// Words that wait for a key before they can go: locked on this device (rest), or to be encrypted with a key not here now
export const waitsKey = (n) => unsentWords(n) && (!canSend(n) || (!!n.sealed && !!n.rest));
export async function sendNote(n) {
  for (let tries = 0; n.dirty && tries < 5; tries++) {
    const sent = copyOf(n), at = n.at, gone = n.gone, shut = !!n.sealed, first = gone && unsentWords(n), made = editsOf(n);
    try {
      if (first && waitsKey(n)) return; // (it waits for its key, as a live one does: deleted now, its newest words would be lost)
      if (gone && !first) {
        if (n.rev) await call("notebook/delete", { method: "POST", body: { id: n.id, base: n.rev, from: page } });
        if (!n.gone) { Object.assign(n, { rev: 0, base: null }); continue; } // brought back meanwhile
        notebook.notes = notebook.notes.filter((x) => x.id !== n.id);
        await db.remove("notes", n.id).catch(noted("Something deleted couldn't be cleared from this device"));
        return;
      }
      const f = formOf(n), { enc, key } = f;
      const pics = n.link ? [] : pictureIds(sent.body), books = n.link ? [] : bookIds(n.body);
      if (!enc || key) await sendNewPictures(pics, f);
      const went = n.form === f.tag && n.base ? [...pictureIds(n.base.body), ...bookIds(n.base.body)] : [];
      if (!n.link && !n.sealed) owe([...pics, ...books].filter((id) => !went.includes(id)), f);
      // locked: the title and text go as one locked piece (a note with a password of its own: as kept here)
      let out = /** @type {any} */ ({ ...sent, id: n.id, at, created: n.created, enc, by: n.by ?? null, ...(n.copyOf ? { copyOf: n.copyOf } : {}) });
      // a linked note's words are its file's (src/core/linked.js): the server only keeps where the file is
      if (n.link) out = { ...out, body: "", enc: 0 };
      if (enc) {
        if (!key) await writes; // (locked a moment ago: its last words are still being locked, in keep())
        // (N-73: only a locked copy that holds these very words)
        // (and only as it's locked: another device's copy may have come just now, under another lock than is known here yet)
        if (!key && !n.sealed && (!held(n, sent.title, sent.body) || !fits(n, f))) { blocked.add(n.id); return; }
        const cipher = key ? await sealWith(key, JSON.stringify({ t: sent.title ?? "", b: sent.body ?? "" }), n.id) : n.cipher;
        if (enc === 2 && key) { if (!n.sealed) hold(n, cipher, sent.title, sent.body); n.rec = f.rec; }
        out = { ...out, title: "", body: cipher, pictures: key || !n.pics ? pics : n.pics, books: key || !n.bks ? books : n.bks, lock: f.rec };
      }
      // (its words as the server has them, only locked again or moved: no new version of it, review of hard1)
      const sameWords = !!enc && n.enc === enc && !!n.base && !n.keepWas && n.base.title === sent.title && n.base.body === sent.body;
      if (key || !enc) formHere(n, enc);
      // keep: a version is going back in (Version history): what the server has now is kept as a version first
      // (sealsVersions: turning encryption on, the server first asks for the note's readable versions encrypted, below)
      const send = crypto.randomUUID().slice(0, 8);
      n.tried = [...(n.tried ?? []), send].slice(-10);
      // (an encrypted one's words too, only in memory, as the note itself is; one that's locked here has none to hold)
      if (!n.sealed) unanswered.set(n.id, [...(unanswered.get(n.id) ?? []), { send, sent }].slice(-10));
      keep(n);
      const r = await call("notebook/note", { method: "PUT", body: { note: out, base: n.rev, from: page, send, locks: true, forms: true, key: notebook.vault?.salt ?? null, sealsVersions: enc !== 2 || canRelock() || !!vault.key, ...(sameWords ? { sameWords: true } : {}), ...(n.keepWas ? { keep: true } : {}) } });
      // (the folder it was sent to was deleted on another device: the server put it in none, and so does this device, S-16)
      // (not a folder this device still has, waiting to go out: its notes go now, and again once it's there)
      if (r.folder !== undefined && (r.folder ?? null) !== (sent.folder ?? null) && !n.link && !notebook.folders.some((f) => f.id === sent.folder && !f.gone)) {
        if ((n.folder ?? null) === (sent.folder ?? null)) staying(n, () => { n.folder = r.folder; });
        sent.folder = r.folder;
      }
      answered(n);
      formNow(n, f.tag, !!n.rev);
      // (locked while it was on its way: its words can't be compared any more, only whether any were written since)
      const more = n.sealed ? editsOf(n) !== made || differs({ ...n, title: sent.title, body: sent.body }, sent) : differs(n, sent);
      Object.assign(n, { rev: r.rev, base: shut || n.sealed ? null : sent, stuck: undefined, keepWas: undefined, reform: undefined, unsent: n.sealed && more && !shut ? true : undefined });
      n.dirty = !!n.gone || more || (!n.sealed && formOf(n).tag !== f.tag);
      // (redo: marked until they're there, so a stop here is made up for at the next sync)
      if ((!enc || key) && (r.missing?.length || r.missingBooks?.length)) { if (!n.redo) { n.redo = true; keep(n); } await giveFiles({ missing: r.missing }, f); }
      // (R) a book's file goes after its note, on its own (it may be big): the note doesn't wait for it
      for (const id of r.missingBooks ?? []) queueBook(id, n.id);
    } catch (e) {
      if (e.status === 413 || (e.status === 409 && e.data?.error === "too-many")) {
        // it stays here; trying again won't help until it is shorter
        // (deleted here: it waits in this device's Recently deleted instead, waitsHere)
        if (!n.stuck && !n.gone) toast("This note stays on this device only", { message: e.status === 413 ? "It's too long for the server. Split it into two notes." : "There are too many notes on the server.", level: "warn" });
        n.stuck = true;
        break;
      }
      // (the note goes encrypted from now on, and has readable versions on the server: they're encrypted first, so its
      // history is kept, review of hard1)
      if (e.status === 409 && e.data?.error === "versions-readable") {
        const f = formOf(n);
        // (one deleted while locked goes as it is, without its key: its versions need it)
        f.key ??= f.enc === 2 ? ownFor({ value: "own", owner: n.id, rec: f.rec }) : vault.key;
        if (!f.key) { waitsFor(n, f.enc === 2 ? f.rec : null); return; }
        await relockVersions(n.id, f.enc === 2 && !canRelock() ? notesForm() : f); continue;
      }
      // (its folder has a password of its own now, or the Notes password is gone: told by the notebook, read next)
      if (e.status === 409 && ["folder-locked", "no-vault"].includes(e.data?.error)) { blocked.add(n.id); return; }
      if (e.status !== 409) throw e;
      let theirs = e.data?.note;
      if (!theirs) { answered(n); Object.assign(n, { rev: 0, base: null }); continue; } // deleted there, written in here: it stays
      let stale = false; // (theirs is locked with the notes' earlier key: what's settled goes with the current one, M-6)
      theirs = fromServer(theirs);
      const cipher = theirs.body, locked = (rec) => Object.assign(new Error("locked"), { status: 0, enc: theirs.enc || n.enc, rec });
      if (theirs.enc) { const { old, ...got } = (await unsealed({ ...theirs, cipher })) ?? {}; if (!("body" in got)) throw locked(theirs.rec); stale = !!old; theirs = { ...theirs, ...got }; }
      handIn();
      // (locked here: what was written in it can't be compared before its password is given; deleted here with words that
      // were never sent, neither: settled without them, they were lost)
      if (n.sealed && (!n.gone || unsentWords(n))) throw locked(n.rec ?? lockOf(n).rec);
      // (a linked note's words are its file's, and the server never has them: an empty text there is no change, and what's on
      // the page here stays)
      const fileWords = (x) => (n.link && x ? { ...x, body: n.body } : x);
      theirs = fileWords(theirs);
      const own = fileWords(ownSend(n, theirs));
      answered(n);
      // (redo: the answer to it never came here, so neither did which of its files are missing)
      if (own) { n.base = own; formNow(n, tagOf(theirs.enc, theirs.rec), true); if (!n.link && (pictureIds(own.body).length || bookIds(own.body).length)) n.redo = true; } else n.form = tagOf(theirs.enc, theirs.rec);
      if (n.link) n.base = fileWords(n.base ?? copyOf(theirs));
      if (n.gone && own && !differs(theirs, own)) { n.rev = theirs.rev; continue; } // (nobody else changed it: deleted it is)
      // (asked now, not as it was sent: deleted while that was on its way, its last words are still only here)
      if (n.gone && unsentWords(n)) n.gone = false; // (written in on both: both are kept, below)
      if (n.gone) { Object.assign(n, copyOf(theirs), { gone: false, forget: undefined, stuck: undefined, dirty: false, sealed: false, rest: undefined, enc: theirs.enc ?? 0, rec: theirs.rec, rev: theirs.rev, base: copyOf(theirs), at: theirs.at }); if (theirs.enc) hold(n, cipher, n.title, n.body); break; } // the other way round
      const mineAt = n.at, label = `${n.by?.edited ?? deviceName}, ${new Date(mineAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
      const { note, copy, wasNamed } = settle(n.base, copyOf(n), copyOf(theirs), { label });
      const { at: _, ...fields } = note;
      if (fields.lock !== (n.lock ?? null)) ownMoved(n.id, fields.lock);
      const shelter = encOf(n);
      staying(n, () => Object.assign(n, fields, { rev: theirs.rev, base: copyOf(theirs), at: copy ? theirs.at : Math.max(n.at, theirs.at) }, copy && theirs.by ? { by: theirs.by } : {}));
      n.enc = theirs.enc ?? 0; n.rec = theirs.rec;
      if (theirs.enc) hold(n, cipher, theirs.title, theirs.body);
      n.dirty = differs(n, n.base) || stale || (!n.link && formOf(n).tag !== tagOf(theirs.enc, theirs.rec) && (n.reform || formOf(n).enc >= n.enc));
      // both devices gave it another name: the other one is kept in its version history, and said
      if (wasNamed) {
        n.keepWas = true;
        toast("This note was also renamed on another device", { message: `It's called “${note.title}” now. The other name, “${wasNamed}”, is in its version history.`, level: "warn", key: "renamed:" + n.id });
      }
      if (copy) {
        // what was written here goes beside it, as a note of its own (CS-2), and the other devices are told (copyOf)
        aside(n, copy, { at: mineAt, copyOf: n.id, ...(n.stay && shelter ? { stay: { ...n.stay } } : {}) });
        toast("This note was also changed on another device", { message: `That version keeps the name. What you wrote here is next to it, as “${copy.title}”.`, level: "warn", key: "conflict:" + n.id });
        setAgain(true);
      }
    }
  }
  // (locked while it was on its way: its words leave the page and this device now)
  if (n.enc === 2 && !n.sealed && !n.link && held(n) && !keyOf(n, 2) && ![...vault.own.values()].some((k) => saltOf(recOf(k)) === saltOf(n.rec))) shutNote(n);
  keep(n);
}
