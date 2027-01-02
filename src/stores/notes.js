import { reactive } from "vue";

// Short pop-ups in the corner: "Couldn't move it", "Removed · Undo". Each goes after `life` ms
// (paused while the page is hidden, so one that came in the background is still there when you look).
// action: { label, run }. toast() returns the pop-up's id.
export const notes = reactive({ toasts: [] });
const timers = new Map(); // id → { left, started, t }

function arm(id) {
  const k = timers.get(id);
  if (!k || document.hidden || k.held) return;
  clearTimeout(k.t);
  k.started = Date.now();
  k.t = setTimeout(() => dismissToast(id), k.left);
}
// key: one pop-up per key; a new one with the same key takes the old one's place (its words and its timer), so a run of
// the same kind of change (folders moved one after another) shows as one pop-up, not a pile.
// (audit C-18d) two lengths: a short one for a plain word that something happened, a long one when there's something
// to do about it (an Undo, a button) or something went wrong; a message that has to stay (life: 0, or longer) says so
// (level "busy": something is going on, with a spinner; it stays until dismissToast says it's over)
export const TOAST_SHORT = 3500, TOAST_LONG = 7000, TOAST_BUSY = 3_600_000;
/** @param {string} title @param {{ message?: string, action?: { label: string, run: () => any }, level?: string, life?: number, key?: string }} [o] */
export function toast(title, { message, action, level = "info", life, key } = {}) {
  life ??= level === "busy" ? TOAST_BUSY : action || level === "warn" || level === "error" ? TOAST_LONG : TOAST_SHORT;
  const same = key && notes.toasts.find((t) => t.key === key);
  if (same) {
    Object.assign(same, { title, message, action, level, at: Date.now() });
    notes.toasts = [...notes.toasts];
    timers.set(same.id, { left: life, started: 0, t: timers.get(same.id)?.t });
    arm(same.id);
    return same.id;
  }
  const n = { id: "t-" + crypto.randomUUID(), title, message, action, level, key, at: Date.now() };
  notes.toasts = [...notes.toasts, n].slice(-5);
  timers.set(n.id, { left: life, started: 0, t: 0 });
  arm(n.id);
  return n.id;
}
export function dismissToast(id) {
  clearTimeout(timers.get(id)?.t);
  timers.delete(id);
  notes.toasts = notes.toasts.filter((t) => t.id !== id);
}
// (audit A-10) a pop-up holds while it's pointed at or has the keyboard's focus, and starts its time again after
const hold = (id) => { const k = timers.get(id); if (!k) return; clearTimeout(k.t); if (k.started) k.left = Math.max(1500, k.left - (Date.now() - k.started)); k.started = 0; k.held = true; };
export function holdToast(id, on) { if (on) hold(id); else { const k = timers.get(id); if (k?.held) { k.held = false; arm(id); } } }
document.addEventListener("visibilitychange", () => {
  for (const [id, k] of timers) {
    if (document.hidden) { clearTimeout(k.t); if (k.started) k.left = Math.max(1500, k.left - (Date.now() - k.started)); k.started = 0; }
    else arm(id);
  }
});
