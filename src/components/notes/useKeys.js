// The keyboard shortcuts.
import { nextTick, onMounted, onUnmounted, watch } from "vue";
import { forApp } from "../../lib/appKeys.js";

export function useKeys({ screen, panes, folderList, noteList, search, openTabs, newNotes, noteActions, noteInfo,
  outline, find, commands, sideBox, pick, win, props, newTabNote, shows }) {
  const { browse, desk, root, readEl, note, source, setViewing, viewing, overlay, searchEl } = screen;
  const { toggleSide } = panes;
  const { inFolder, parentOf } = folderList;
  const { q } = noteList;
  const { openDq } = search;
  const { stepTab, closeTab } = openTabs;
  const { openToday, add } = newNotes;
  const { copyNote } = noteActions;
  const { detailsPanel, setDetailsPanel } = noteInfo;
  const { heads, setOutline, outlineOn } = outline;
  const { findOpen, closeFind, openFind } = find;
  const { palette } = commands;

  const xUp = () => { if (!browse.value || (!inFolder.value && !sideBox()) || q.value.trim()) return false; pick(inFolder.value ? parentOf(inFolder.value) : null); return true; };
  const typingIn = (t) => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  function xKeys(e) {
    if (!desk.value || !root.value?.offsetParent || document.querySelector(".menu-catch, .set-catch, .ask-catch")) return;
    const up = (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowLeft" || e.key === "ArrowUp")) || (e.key === "Backspace" && !e.altKey && !e.ctrlKey && !e.metaKey && !typingIn(e.target));
    if (up && !typingIn(e.target) && xUp()) { e.preventDefault(); e.stopPropagation(); }
  }
  const xMouseBack = (e) => { if (e.button === 3 && desk.value && xUp()) e.preventDefault(); };
  onMounted(() => { addEventListener("keydown", xKeys, true); addEventListener("mouseup", xMouseBack, true); });
  onUnmounted(() => { removeEventListener("keydown", xKeys, true); removeEventListener("mouseup", xMouseBack, true); });
  const xScroll = new Map();
  watch(() => (browse.value ? win.nbox.id ?? win.nbox.kind : null), (now, was) => {
    const el = root.value?.querySelector(".n-list .nb-tiles");
    if (was != null && el) xScroll.set(was, el.scrollTop);
    if (now != null && xScroll.has(now)) nextTick(() => requestAnimationFrame(() => { const t = root.value?.querySelector(".n-list .nb-tiles"); if (t) t.scrollTop = xScroll.get(now); }));
  }, { flush: "pre" });
  function deskKeys(e) {
    // (R) Esc in the note closes the find box too (as in a code editor: it stays open while you work in the note)
    if (e.key === "Escape" && findOpen.value && !e.defaultPrevented && !e.ctrlKey && !e.metaKey && readEl.value?.contains(e.target) && !document.querySelector(".menu-catch, .set-catch, .ask-catch, .nb-sres, .nb-spellpop")) { e.preventDefault(); closeFind(); return; }
    if (e.key === "Escape" && desk.value && detailsPanel.value && !e.ctrlKey && !e.metaKey && !document.querySelector(".menu-catch, .set-catch, .ask-catch, .nb-sres, .nb-detpop") && !e.target?.closest?.(".nb-topfind")) { e.preventDefault(); setDetailsPanel(false); return; }
    if (desk.value && e.ctrlKey && !e.altKey && e.key === "Tab" && root.value?.offsetParent && !document.querySelector(".menu-catch, .set-catch, .ask-catch")) { e.preventDefault(); e.stopPropagation(); stepTab(e.shiftKey ? -1 : 1); return; }
    if (!desk.value || !(e.ctrlKey || e.metaKey) || e.altKey || (e.shiftKey && !/^[CcOoDd]$/.test(e.key)) || !root.value?.offsetParent) return;
    if (document.querySelector(".menu-catch, .set-catch, .ask-catch")) return;
    if (e.key === "k" || e.key === "K") { e.preventDefault(); openDq(); }
    else if ((e.key === "e" || e.key === "E") && note.value && !source.value) { e.preventDefault(); e.stopPropagation(); setViewing(!viewing.value); }
    else if ((e.key === "C" || e.key === "c") && e.shiftKey && note.value && !window.getSelection()?.toString()) { e.preventDefault(); copyNote(note.value); }
    else if ((e.key === "O" || e.key === "o") && e.shiftKey && note.value && heads.value.length) { e.preventDefault(); setOutline(!outlineOn.value); }
    else if ((e.key === "o" || e.key === "O") && !e.shiftKey) { e.preventDefault(); openDq(); } // (R) one search for notes and folders
    else if ((e.key === "f" || e.key === "F") && !e.shiftKey && note.value) { e.preventDefault(); openFind(false); }
    else if ((e.key === "h" || e.key === "H") && !e.shiftKey && note.value) { e.preventDefault(); openFind(true); }
    else if ((e.key === "p" || e.key === "P") && !e.shiftKey) { e.preventDefault(); palette.value = "commands"; }
    else if ((e.key === "D" || e.key === "d") && e.shiftKey) { e.preventDefault(); openToday(); }
    else if (e.key === "." && note.value && !overlay.value) { e.preventDefault(); setDetailsPanel(!detailsPanel.value); }
    else if (e.key === "\\") { e.preventDefault(); toggleSide(e); }
    else if ((e.key === "w" || e.key === "W") && !e.shiftKey && win.nitem) { e.preventDefault(); e.stopPropagation(); closeTab(win.nitem); }
    else if ((e.key === "t" || e.key === "T") && !e.shiftKey && !props.solo) { e.preventDefault(); e.stopPropagation(); newTabNote(); }
  }
  onMounted(() => addEventListener("keydown", deskKeys, true));
  onUnmounted(() => removeEventListener("keydown", deskKeys, true));

  // (audit CS-7) on the window, not the app's box: with every tab closed the focus is on the page itself, and N or / did nothing
  onMounted(() => addEventListener("keydown", onKey));
  onUnmounted(() => removeEventListener("keydown", onKey));
  function onKey(e) {
    if (!forApp(root.value, e)) return;
    if (e.key === "n") add();
    else if (e.key === "/" && desk.value) { e.preventDefault(); openDq(); }
    else if (e.key === "/" && shows(1)) searchEl.value?.focus();
    else return;
    e.preventDefault();
  }

  return { xUp };
}
