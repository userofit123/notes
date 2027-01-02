// The rounds with the server: when one starts, and what it does in which order.
import { noServer, session } from "../../core/server.js";
import { vault, openLeft } from "../../core/vault.js";
import { logError } from "../../core/errorLog.js";
import { notebook, UNSENT } from "./state.js";
import { ensureNotebook } from "./keep.js";
import { lockBare, relockRest, sealTrash, finishOff, setTrashSealed } from "./relock.js";
import { needsRun } from "./files.js";
import { mendPictures } from "./pictures.js";
import { booksWait, sendWaitingBooks, setBooksWait } from "./books.js";
import { push, waitsKey, canSend } from "./push.js";
import { pull } from "./pull.js";
import { blocked, settleWaits } from "./waits.js";

// ---- the server ----
export let timer, running = null, again = false, wait = 0;
export const setAgain = (v) => (again = v);
export function later(ms) { if (noServer()) return; clearTimeout(timer); timer = setTimeout(syncNotebook, ms); }
// One round at a time: first what changed here, then what changed there. Something changed meanwhile: another round.
export async function syncNotebook() {
  if (noServer() || session.status === "out") return;
  await ensureNotebook();
  clearTimeout(timer);
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      // (a note whose copy on the server this device can't open stops the sending: the Notes password may have been
      // changed on another device. The notebook is read anyway, which finds that out, forgets the old key and asks for
      // the new password; what waits here goes once it's given, and the rest goes now. Review of hard1.)
      let locked = null;
      blocked.clear();
      await openLeft(notebook.vault);
      try { await push(); } catch (e) { if (e?.message !== "locked" || e.status !== 0) throw e; locked = e; }
      await pull();
      await lockBare();
      await mendPictures();
      if (locked) await push(true);
      if (booksWait) { setBooksWait(false); sendWaitingBooks(); }
      if (notebook.notes.some((n) => n.redo)) await (needsRun ?? Promise.resolve()).then(relockRest).catch((e) => { if (e.status === 401) throw e; logError("A note's versions or pictures couldn't all be locked the new way yet (tried again later)", e); });
      await sealTrash().catch((e) => { setTrashSealed(false); logError("Recently deleted couldn't be encrypted", e); });
      if (notebook.off && vault.key) await finishOff();
      settleWaits();
      wait = 0; notebook.away = 0; notebook.syncError = null;
      if (!notebook.notes.some((n) => n.dirty && !n.stuck) && !notebook.folders.some((f) => f.dirty && !f.stuck) && !notebook.settingsDirty) {
        const stuck = [...notebook.notes, ...notebook.folders].some((x) => x.stuck);
        notebook.state = stuck ? "here" : "saved";
        if (!stuck) localStorage.removeItem(UNSENT);
      } else {
        const waits = (n) => blocked.has(n.id) || (n.gone ? waitsKey(n) : !canSend(n)), some = notebook.notes.some((n) => n.dirty && waits(n));
        if (some) notebook.state = "here";
        later(some && !notebook.settingsDirty && !notebook.notes.some((n) => n.dirty && !n.stuck && !waits(n)) ? 15_000 : 300); // (only waiting for a password: no hurry)
      }
    } catch (e) {
      if (notebook.state !== "failed") notebook.state = notebook.notes.some((n) => n.dirty) || notebook.folders.some((f) => f.dirty) ? "here" : "saved";
      if (e.status === 401) return;
      // not the server being away (no answer, or it's down) but something else: a mistake here or an answer that
      // wasn't expected. Said in the device's error log (Settings > About), not passed off as "waiting" (BP-7).
      const unreachable = e?.name === "AbortError" || e?.name === "TimeoutError" || (e instanceof TypeError && /fetch|network|load/i.test(e.message));
      const waitingForKey = e?.message === "locked" && e.status === 0;
      const away = unreachable || waitingForKey || e.status >= 500 || e.status === 429;
      notebook.syncError = away ? null : e.status ? `The server answered ${e.status}${e.data?.error ? ` (${e.data.error})` : ""}.` : String(e?.message ?? e);
      if (!away) logError("Sync failed", e);
      // the server can't be reached (no answer, or it's down): since when, for the line that says so
      if (unreachable || e.status >= 500) notebook.away ||= Date.now();
      // (tried again soon: it's back within seconds of a restart, and the notes kept here go as soon as it is)
      wait = Math.min((wait || 2500) * 2, 15_000);
      later(wait);
    }
  })();
  try { await running; } finally { running = null; notebook.firstPull = false; if (again) { again = false; later(50); } }
}
