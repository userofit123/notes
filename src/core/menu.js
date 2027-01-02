import { reactive } from "vue";
import { haptic } from "./haptic.js";

// The right-click menu (long press on touch, or a ⋯ button). Items: { label, icon, run, danger, hint, keys }, "-" for a
// line, or { label, icon, items: [...] } for a submenu (opens to the side on hover, click or →). hint: the item's
// shortcut as shown ("Ctrl+Shift+↑"); keys: the same for screen readers (aria-keyshortcuts, "Control+Shift+ArrowUp").
// about: what the choice means, on lines of its own under the label (not in a submenu).
// In a submenu, { note } is a quiet line, not a choice; { note, why } says why a choice isn't offered, the reason shown
// and copied like a control that is off (lib/why.js).
// opts.at (or e.at, from a long press): a rect (an element's getBoundingClientRect()) to open next to, centred on it.
// opts.keyboard: opened from the keyboard, so the first item gets the focus.
// opts.keep: the focus stays where it is (a phone's spelling sheet: the note keeps it, so typing goes on there)
export const menu = reactive({ open: false, x: 0, y: 0, items: [], at: 0, anchor: null, keyboard: false, keep: false });

export function openMenu(e, items, opts = {}) {
  e.preventDefault();
  e.stopPropagation();
  dispatchEvent(new Event("notes:menu")); // (D-24) a tooltip over the button goes as its menu opens
  const keyboard = opts.keyboard ?? (e.kb || e.type === "keydown" || (e.type === "click" && e.detail === 0));
  Object.assign(menu, { open: true, x: e.clientX, y: e.clientY, items, at: Date.now(), anchor: opts.at ?? e.at ?? null, keyboard, keep: !!opts.keep });
}
// Where a menu opened from a button goes: by it
export const below = (e) => ({ at: e.at ?? e.currentTarget?.getBoundingClientRect() ?? e.target?.getBoundingClientRect?.() }); // (M-13) a hold gives the button's place as e.at
export const closeMenu = () => { menu.open = false; };
// A menu in labelled groups: groups(["Note", [...]], ["Folder", [...]]) gives each non-empty group its small heading and
// a line between them; a group named null has no heading. Leading and doubled lines inside a group go.
export function groups(...gs) {
  const out = [];
  for (const g of gs) {
    if (!g) continue; // a group left out (false)
    const [head, items] = g;
    const its = (items || []).filter(Boolean).filter((x, i, a) => x !== "-" || (i > 0 && i < a.length - 1 && a[i - 1] !== "-"));
    if (!its.length) continue;
    if (out.length) out.push("-");
    if (head) out.push({ head });
    out.push(...its);
  }
  return out;
}
// A long press on a phone also sends the browser's own events (context menu, the finger lifting) a moment
// after the menu opens: those must not close it or press an item.
export const justOpened = () => Date.now() - menu.at < 700;

// Long press (touch) opens the same menu as a right click, with a small tap of the phone's vibration.
// A finger is never quite still: it may drift 10px before the press counts as a move instead.
export function longPress(fn, ms = 500) {
  // The timer, where the finger went down and whether the hold opened its menu are kept on the element: the page may
  // draw this again during the hold, which makes new handlers (they'd lose a timer kept here)
  return {
    onTouchstart: (e) => {
      const el = e.currentTarget;
      // a second finger (a pinch) is no hold: without this its timer would replace the first one's, which then
      // could no longer be stopped
      clearTimeout(el._lpT); delete el.dataset.held;
      if (e.touches.length !== 1) return;
      const p = e.touches[0];
      el._lpAt = [p.clientX, p.clientY];
      const at = el.getBoundingClientRect?.();
      el._lpT = setTimeout(() => { el.dataset.held = "1"; haptic(); fn({ clientX: p.clientX, clientY: p.clientY, at, target: e.target, preventDefault() {}, stopPropagation() {} }); }, ms);
    },
    // (M-13) a hold that opened its menu isn't also a tap when the finger lifts (the round + made a note then)
    onTouchend: (e) => { const el = e.currentTarget; clearTimeout(el._lpT); if (el.dataset.held && e.cancelable) e.preventDefault(); },
    onTouchcancel: (e) => clearTimeout(e.currentTarget._lpT),
    onClickCapture: (e) => { const el = e.currentTarget; if (el.dataset.held) { delete el.dataset.held; e.preventDefault(); e.stopPropagation(); } },
    onTouchmove: (e) => { const el = e.currentTarget, p = e.touches[0], [x, y] = el._lpAt ?? [p.clientX, p.clientY]; if (Math.hypot(p.clientX - x, p.clientY - y) > 10) clearTimeout(el._lpT); },
  };
}
