// Notes that can't go to the server until their password is given (N-67).
import { ownKeys, saltOf, recOf } from "../../core/vault.js";
import { toast, dismissToast } from "../notes.js";
import { notebook } from "./state.js";
import { encOf, keyOf, lockOf } from "./locked.js";
import { later } from "./sync.js";

// Notes that can't go in this round: each waits for a password, and the rest goes on without it (N-67)
export const blocked = new Set();
// The ones that wait for a password of their own, said once for each password: its salt → { rec, ids, toast }
export const waitsSaid = new Map();
// (its words are readable on this device: its folder got its password on another one, and it isn't given here yet)
export const waitsBare = (n) => !n.sealed && !n.link && encOf(n) === 2 && !keyOf(n, 2);
export function waitsFor(n, rec) {
  blocked.add(n.id);
  const k = saltOf(rec);
  if (!k || waitsSaid.get(k)?.ids.has(n.id)) return;
  waitsSaid.set(k, { rec, toast: null, ...waitsSaid.get(k), ids: new Set([...(waitsSaid.get(k)?.ids ?? []), n.id]) });
  sayWaits(k);
}
export function sayWaits(k) {
  const w = waitsSaid.get(k), ns = notebook.notes.filter((n) => w.ids.has(n.id)), n = ns[0];
  if (!n) return;
  const l = lockOf(n), owner = saltOf(l.rec) === k ? l.owner : "rec:" + k, one = ns.length === 1, bare = ns.some(waitsBare);
  // (by its folder, never by its name: it's locked now, and shown so everywhere)
  const at = saltOf(l.rec) === k ? notebook.folders.find((f) => f.id === l.owner) : null, place = at && `“${(at.name || "Untitled").slice(0, 60)}”`;
  const what = `${one ? (at ? "A note" : "A locked note") : `${ns.length} notes`}${at ? ` in ${place}` : ""}`;
  w.toast = toast(`${what} ${one ? "waits for its password" : "wait for their password"}`, { message: `${one ? "It was" : "They were"} locked on another device. ${bare ? `Until you type the password, the words you wrote can still be read on this device and aren't sent.` : "What you wrote here stays on this device until you type the password."} Your other notes are sent as usual.`, level: "warn", life: 864e5, key: "waits:" + k,
    action: { label: "Unlock", run: async () => { waitsSaid.delete(k); if (await (await import("../../core/locks.js")).openLock({ value: "own", owner, rec: w.rec }, place ?? (one ? "a locked note" : "these notes"))) later(50); } } });
}
// Said no longer than it's so: the password was given, or the notes went another way
export function settleWaits() {
  for (const [k, w] of waitsSaid) {
    if ([...w.ids].some((id) => blocked.has(id) && notebook.notes.some((n) => n.id === id && n.dirty)) && !ownKeys().some((x) => saltOf(recOf(x)) === k)) continue;
    waitsSaid.delete(k); if (w.toast) dismissToast(w.toast);
  }
  notebook.waiting = notebook.unsure ? [] : [...blocked];
}
// What a note that isn't on the server yet waits for: "password" (its lock's, or the Notes password), "answer" (whether the
// Notes password was turned off: sayUnsure) or null (the server)
export const waitsOn = (n) => (!n?.dirty ? null : encOf(n) && !keyOf(n) ? "password" : notebook.unsure && encOf(n) === 1 ? "answer" : notebook.waiting?.includes(n.id) ? "password" : null);
