import { openMenu, closeMenu, menu } from "../core/menu.js";
import { suggestions, addWord, ignoreWord } from "../core/spell.js";

// (audit C-22, R) a phone: a word with the red line, tapped, gives its corrections in a sheet from the bottom, the same
// sheet as the long-press menu (swipe it down, tap outside or Back to close), for rich and Markdown notes alike.
// It opens at once with "Looking…" and fills in when the corrections come. use(word) puts a correction in the note;
// after() runs once a choice is made that changes nothing in the note (back to writing).
export const sheetSpelling = () => document.documentElement.classList.contains("phone");
/** @param {any} word @param {any} rect @param {{ use?: (word: string) => void, after?: () => void }} [o] */
export function spellSheet(word, rect, { use, after } = {}) {
  const ev = { preventDefault() {}, stopPropagation() {}, clientX: rect.left + rect.width / 2, clientY: rect.bottom, type: "spell" };
  const tail = ["-", { label: `Add “${word}” to your words`, icon: "plus", run: () => { addWord(word); after?.(); } },
    { label: "Ignore", icon: "blank", run: () => { ignoreWord(word); after?.(); } }];
  // the note keeps the focus (the keyboard stays, and what's typed goes into the note); typing closes the sheet, and
  // Escape closes it too, like the other pop-ups
  openMenu(ev, [{ note: "Looking…" }, ...tail], { at: rect, keep: true });
  const at = menu.at;
  const keys = (e) => {
    if (!menu.open || menu.at !== at) { removeEventListener("keydown", keys, true); return; }
    if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); closeMenu(); }
    else if (e.key.length === 1 || e.key === "Backspace" || e.key === "Delete" || e.key === "Enter") closeMenu();
    else return;
    removeEventListener("keydown", keys, true);
  };
  addEventListener("keydown", keys, true);
  suggestions(word).catch(() => []).then((list) => {
    if (!menu.open || menu.at !== at) return;
    menu.items = [...(list.length ? list.slice(0, 5).map((s) => ({ label: s, icon: "spell", run: () => use?.(s) })) : [{ note: "No suggestions" }]), ...tail];
  });
}
