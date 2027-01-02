// The Notes app's store: everything else takes the notes from here. Each part is a file in notebook/, and its first line says
// what it does. Only this file and the parts themselves import them.
import { notebook, page } from "./notebook/state.js";
import { held, keyOf, shutNote, encOf } from "./notebook/locked.js";
import { handIn, db, waiting, keep, writes, leave } from "./notebook/keep.js";
import { adoptOrphans } from "./notebook/windows.js";
import { relockTyped } from "./notebook/typed.js";
import { undos, shutCopy } from "./notebook/edit.js";
import { freeLockedPictures } from "./notebook/pictures.js";
import { clearSpool } from "./notebook/books.js";
import { later } from "./notebook/sync.js";
import { waitsSaid, sayWaits } from "./notebook/waits.js";

export { accountNow, notebook, noteById } from "./notebook/state.js";
export { mayAsk, maySoon, setNoteHere, saveSettings, saveVault } from "./notebook/settings.js";
export { lockOf, encOf, askedOff, offNow, formUnder, lockToOpen, lockOfCopy, LOCKED_FOLDER, isShut, unsealAll, relocked } from "./notebook/locked.js";
export { keptHere, ensureNotebook, toDb, fromDb, keepNow, keptSafe } from "./notebook/keep.js";
export { typedTag, keepTypedHere, relockTyped, dropTyped, typedWaiting, takeTyped } from "./notebook/typed.js";
export { editNote, newNote, wordless, unwritten, dropEmpty, deleteNote, unlinkNote, unlinkFolder, forUndo, undelete, addNote, liveNotes } from "./notebook/edit.js";
export { saveFolder, deleteFolder, reviveFolder, reviveDeleted } from "./notebook/folders.js";
export { arrivalFolder, arrivalName, makeArrival, placeOf } from "./notebook/arrivals.js";
export { templatesFolder, templateNotes, todayName, fillTemplate, noteFromTemplate, saveAsTemplate } from "./notebook/templates.js";
export { SESSION, versionList, versionOf, restoreVersion } from "./notebook/versions.js";
export { KEEP_DELETED, trashList, trashNote, trashFolderKids, restoreTrash, forgetTrash } from "./notebook/trash.js";
export { markRekey, resumeRekey, finishOff } from "./notebook/relock.js";
export { pictureNow, addPicture, putPicture, pictureBlob, pictureUrl } from "./notebook/pictures.js";
export { bookState, bookWaits, bookKind, addBook, giveBookFile, bookForBackup, clearSpool, bookThere, putBookFile, bookFile, bookHere } from "./notebook/books.js";
export { syncNotebook } from "./notebook/sync.js";
export { waitsOn } from "./notebook/waits.js";
export { OFF_ASKED, acceptOff, keepOn } from "./notebook/off.js";
export { sendLast, lockLast } from "./notebook/signout.js";
export { kindOfName } from "../lib/books.js";

// ---- what the page does, for all parts, in this order ----
// About to lock, the keys still here: what isn't in the database yet is kept now, locked with them.
addEventListener("notes:locking", () => {
  handIn();
  if (db) for (const id of [...waiting.keys()]) { const n = notebook.notes.find((x) => x.id === id); if (n) keep(n); }
});
// Locked again: notes with a password of their own are shut (their words leave the page); the rest stay readable.
addEventListener("notes:relock", () => {
  freeLockedPictures(); // (first: the words emptied below are what name them)
  // (not a linked note: its words are its file's, and ones typed a moment ago may still be on their way there)
  const shut = () => { for (const n of notebook.notes) if (n.enc === 2 && !n.sealed && !n.link && held(n) && !keyOf(n, 2)) shutNote(n); };
  shut();
  // (and ones typed in a moment ago, once their locked copy is kept: it holds their last words, and goes to the server as it is)
  writes.then(() => { shut(); for (const k of waitsSaid.keys()) sayWaits(k); });
  for (const r of undos) { const was = r.deref(); if (was) shutCopy(was); else undos.delete(r); }
});
addEventListener("pagehide", leave);
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && leave());
addEventListener("notes:locking", relockTyped); // (while the keys are here)
addEventListener("notes:locking", () => clearSpool());

// "Remember on this device" changed (core/vault.js): encrypted notes are kept here again, locked or readable (atRest)
addEventListener("notes:remember", () => { for (const n of notebook.notes) if (!n.gone && !n.sealed && encOf(n) === 1) keep(n); });
addEventListener("notes:notebook", (e) => { if (e.detail?.from !== page && notebook.loaded) later(50); });
addEventListener("online", () => { if (notebook.loaded) adoptOrphans().finally(() => later(50)); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && notebook.loaded) adoptOrphans(); });
