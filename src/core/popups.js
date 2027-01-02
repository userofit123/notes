import { onBeforeUnmount } from "vue";
import { useBack } from "./back.js";

// (R "it should close when clicking outside the popup, same as every popup") a small popup (the spelling one, a picker
// anchored to a word) closes, like every other one in Notes, on: a tap or click outside it, Back or Escape, a finger or
// wheel scrolling outside it, typing outside it, another menu or sheet opening, and leaving its screen (its note
// closing, another tab, the sidebar). Only one is open at a time: a new one is a new layer, which closes the last.
export function popupRules(isOpen, close, sel, { typing = true } = {}) {
  useBack(isOpen, close, { quiet: true });
  const shut = () => { if (isOpen()) close(); };
  const away = (e) => { if (isOpen() && !e.target?.closest?.(sel)) close(); };
  // (a list that follows what's typed, like "/" or a link's name, stays while typing: typing is how it's used)
  const key = (e) => { if (!typing || !isOpen() || e.target?.closest?.(sel) || e.key === "Escape") return; if (e.key.length === 1 || ["Backspace", "Delete", "Enter", "Tab"].includes(e.key)) close(); };
  const on = /** @type {[string, (e: any) => void][]} */ ([["pointerdown", away], ["touchmove", away], ["wheel", away], ["keydown", key], ["notes:menu", shut], ["notes:popups", shut]]);
  for (const [t, f] of on) addEventListener(t, f, { capture: true, passive: true });
  // (review 3b) Escape closes it first, before the note's editor uses the key for something of its own
  const esc = (e) => { if (e.key !== "Escape" || !isOpen()) return; close(); e.preventDefault(); e.stopImmediatePropagation(); };
  addEventListener("keydown", esc, { capture: true });
  onBeforeUnmount(() => { for (const [t, f] of on) removeEventListener(t, f, { capture: true }); removeEventListener("keydown", esc, { capture: true }); });
}
// Leaving a screen: whatever small popup was open on it closes
export const leaveScreen = () => dispatchEvent(new Event("notes:popups"));
