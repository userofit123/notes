import { reactive } from "vue";
import { haptic } from "./haptic.js";

// The right-click menu (long press on touch, or a ⋯ button). Items: { label, icon, run, danger, hint, keys }, "-" for a
// line, or { label, icon, items: [...] } for a submenu (opens to the side on hover, click or →). hint: the item's
// shortcut as shown ("Ctrl+Shift+↑"); keys: the same for screen readers (aria-keyshortcuts, "Control+Shift+ArrowUp").
// In a submenu, { note } is a quiet line, not a choice; { note, why } says why a choice isn't offered, the reason shown
// and copied like a control that is off (lib/why.js).
// opts.at (or e.at, from a long press): a rect (an element's getBoundingClientRect()) to open next to, centred on it.
// opts.keyboard: opened from the keyboard, so the first item gets the focus.
export const menu = reactive({ open: false, x: 0, y: 0, items: [], at: 0, anchor: null, keyboard: false });

export function openMenu(e, items, opts = {}) {
  e.preventDefault();
  e.stopPropagation();
  const keyboard = opts.keyboard ?? (e.type === "keydown" || (e.type === "click" && e.detail === 0));
  Object.assign(menu, { open: true, x: e.clientX, y: e.clientY, items, at: Date.now(), anchor: opts.at ?? e.at ?? null, keyboard });
}
export const closeMenu = () => { menu.open = false; };
// A menu in labelled groups: groups(["Note", [...]], ["Folder", [...]]) gives each non-empty group its small heading and
// a line between them; a group named null has no heading. Leading and doubled lines inside a group go.
export function groups(...gs) {
  const out = [];
  for (const [head, items] of gs) {
    const its = (items ?? []).filter(Boolean).filter((x, i, a) => x !== "-" || (i > 0 && i < a.length - 1 && a[i - 1] !== "-"));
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
  let t, x = 0, y = 0;
  return {
    onTouchstart: (e) => {
      // a second finger (a pinch) is no hold: without this its timer would replace the first one's, which then
      // could no longer be stopped
      clearTimeout(t);
      if (e.touches.length !== 1) return;
      const p = e.touches[0];
      x = p.clientX; y = p.clientY;
      const at = e.currentTarget?.getBoundingClientRect?.();
      t = setTimeout(() => { haptic(); fn({ clientX: p.clientX, clientY: p.clientY, at, target: e.target, preventDefault() {}, stopPropagation() {} }); }, ms);
    },
    onTouchend: () => clearTimeout(t),
    onTouchmove: (e) => { const p = e.touches[0]; if (Math.hypot(p.clientX - x, p.clientY - y) > 10) clearTimeout(t); },
  };
}
