// A note's menu: its ⋮, a right-click or a long press on it.
import { phone } from "../../core/device.js";
import { isAndroidApp, isWeb, MOD } from "../../core/platform.js";
import { openMenu, groups } from "../../core/menu.js";
import { toast } from "../../stores/notes.js";
import { notebook, editNote, saveAsTemplate, lockOf } from "../../stores/notebook.js";
import { noServer } from "../../core/server.js";
import { effective, ownSet } from "../../lib/settings.js";
import { openLinked, copyIntoNotes } from "../../core/linked.js";
import { setLock } from "../../core/locks.js";
import { saveBookFile, saveAs } from "./noteFiles.js";

export function useNoteMenu({ screen, folderList, noteList, rename, noteBar, pages, noteActions, selection,
  folderActions, print, noteInfo, outline, find, win, setOffline, props, open, openBeside, openWindow }) {
  const { stack, viewing, setViewing, root, desk, preview, picker, besideRoom, source } = screen;
  const { folderName } = folderList;
  const { shut, folderRows } = noteList;
  const { renameFrom, startRename } = rename;
  const { barFold } = noteBar;
  const { versionsOf } = pages;
  const { copyNote, shareNote, duplicateNote, moveSay, switchType, noteWord, remove } = noteActions;
  const { selStart } = selection;
  const { addFolder } = folderActions;
  const { printNote } = print;
  const { showDetails } = noteInfo;
  const { outlineMenu } = outline;
  const { openFind } = find;

  // The note's ⋮, in groups: where it lives, what's kept and locked, opening, sharing, its kind, and Delete last.
  const noteMenu = (e, n, opts) => { renameFrom.el = e?.currentTarget?.closest?.("li, .nb-tnote, .nb-tile, button") ?? null; return openMenu(e, noteItems(n, !!e?.currentTarget?.closest?.(".n-rbar")), opts); };
  const noteItems = (n, inBar) => groups(
    [null, [
      // (review) a phone's note bar moves its least-used buttons here when the place and time wouldn't fit beside them
      inBar && stack.value && barFold.value >= 3 && !shut(n) && { label: viewing.value ? "Edit" : "View", icon: viewing.value ? "edit" : "eye", run: () => setViewing(!viewing.value) },
      inBar && stack.value && barFold.value >= 1 && !shut(n) && { label: "Outline", icon: "toc", run: () => setTimeout(() => { const bar = root.value?.querySelector(".n-rbar"), r = bar?.getBoundingClientRect(); outlineMenu({ preventDefault() {}, stopPropagation() {}, at: r, clientX: r?.right ?? 0, clientY: r?.bottom ?? 0, type: "click", detail: 1 }); }) },
      { label: "Details", icon: "info", hint: inBar && desk.value ? `${MOD}+.` : undefined, run: () => showDetails(n, inBar) },
      // (outline review) a phone's note bar keeps its room for where the note is and when it changed: these wait here
      inBar && !desk.value && n.type === "plain" && !preview.value && !n.link && { label: "Add a picture", icon: "image", run: () => picker.value?.click() },
      // (R) a book: its file, and its name
      n.type === "book" && !shut(n) && { label: "Save the book's file", icon: "download", run: () => saveBookFile(n) },
      !n.sealed && !shut(n) && !n.readonly && { label: "Rename", icon: "edit", hint: desk.value ? "F2" : undefined, run: () => startRename("n", n.id, inBar ? null : renameFrom.el) },
      n.type !== "book" && !n.sealed && !shut(n) && { label: "Copy note", icon: "copy", hint: desk.value ? `${MOD}+Shift+C` : undefined, run: () => copyNote(n) },
      // (audit P-M9) share a note to another app, where the system offers sharing (a phone's browser, some computers)
      n.type !== "book" && !n.sealed && !shut(n) && typeof navigator.share === "function" && { label: "Share…", icon: "share", run: () => shareNote(n) },
      n.type !== "book" && !n.sealed && !shut(n) && !n.link && { label: "Version history", icon: "history", run: () => (versionsOf.value = n.id) },
      !n.sealed && !shut(n) && !inBar && desk.value && n.id === win.nitem && { label: n.type === "book" ? "Search in the book" : "Find in note", icon: "find", hint: desk.value ? `${MOD}+F` : undefined, run: () => openFind(false) },
      n.type !== "book" && !n.sealed && !shut(n) && desk.value && n.id === win.nitem && !n.readonly && { label: "Find and replace", icon: "find", hint: `${MOD}+H`, run: () => openFind(true) },
      n.type !== "book" && !n.sealed && !shut(n) && !n.link && { label: "Save as a template", icon: "template", run: () => { saveAsTemplate(n); toast("Saved as a template", { message: "It's in your Templates folder. New notes can start from it.", key: "tpl" }); } }]],
    ["Organise", [
    { label: n.pinned ? "Unpin" : "Pin to the top", icon: "pin", run: () => editNote(n.id, { pinned: !n.pinned }, { touch: false }) },
    n.type !== "book" && !n.sealed && !shut(n) && { label: "Duplicate", icon: "duplicate", run: () => duplicateNote(n) },
    stack.value && !inBar && { label: "Select", icon: "check", run: () => selStart(n) },
    { label: "Move to", icon: "folder", items: [
      { label: "No folder", icon: n.folder && folderName(n.folder) ? "blank" : "check", run: () => (n.folder ? moveSay(n, null) : null) },
      ...folderRows(false).map(({ f, lvl }) => ({ label: "   ".repeat(lvl) + f.name, icon: n.folder === f.id ? "check" : "blank", run: () => (n.folder !== f.id ? moveSay(n, f.id) : null) })),
      { label: "New folder…", icon: "folderplus", run: async () => { const id = await addFolder(); if (id) moveSay(n, id); } },
    ] },
    ]],
    ["Keep", [
    !noServer() && { label: "Offline", icon: "download", items: (() => {
      const mineSet = ownSet("note", n), own = Object.hasOwn(mineSet, "offline"), up = effective("offline", { folder: n.folder, folders: notebook.folders, account: notebook.settings });
      return [
        { label: `Same as ${up.from === "account" ? "your settings" : `“${up.from}”`} (${up.value ? "kept" : "not kept"})`, icon: own ? "blank" : "check", run: () => setOffline(n, null) },
        { label: "Keep on this device", icon: own && mineSet.offline ? "check" : "blank", run: () => setOffline(n, true) },
        { label: "Don't keep on this device", icon: own && !mineSet.offline ? "check" : "blank", run: () => setOffline(n, false) },
      ];
    })() },
    { label: "Lock", icon: "lock", items: (() => {
      const own = n.set && Object.hasOwn(n.set, "lock") ? n.set.lock : null, up = lockOf({ ...n, set: {} });
      const L = { none: "no lock", app: "Notes password", own: "its own password" };
      return [
        { label: `Same as ${n.folder && folderName(n.folder) ? `“${folderName(n.folder)}”` : "your settings"} (${L[up.value]})`, icon: own === null ? "check" : "blank", run: () => setLock(n, "note", null) },
        { label: "Lock with the Notes password", icon: own === "app" ? "check" : "blank", run: () => own !== "app" && setLock(n, "note", "app") },
        { label: "Lock with its own password…", icon: own === "own" ? "check" : "blank", run: () => own !== "own" && setLock(n, "note", "own") },
        { label: "No lock", icon: own === "none" ? "check" : "blank", run: () => own !== "none" && setLock(n, "note", "none") },
      ];
    })() },
    ]],
    ["Open", [
    !stack.value && !props.solo && { label: "Open in a new tab", icon: "opennotes", hint: `${MOD}+click`, run: () => open(n.id, { tab: true }) },
    // (a phone: it joins Open notes and you stay where you are)
    stack.value && !props.solo && n.id !== win.nitem && { label: "Open in a new tab", icon: "opennotes", run: () => { const r = win.recent.filter((x) => x !== n.id); r.splice(r[0] === win.nitem ? 1 : 0, 0, n.id); win.recent = r.slice(0, 12); toast("Added to Open notes", { key: "opentab" }); } },
    besideRoom.value && n.id !== win.nitem && win.nitem && { label: "Open beside", icon: "split", run: () => openBeside(n.id) },
    // the desktop app: a window of its own; a browser: a browser tab with only that note; the Android app has neither
    !props.solo && !phone.value && !isAndroidApp && { label: isWeb ? "Open in a new browser tab" : "Open in a new window", icon: "window", run: () => openWindow(n.id) },
    n.link && { label: "Import into Notes", icon: "copy", run: async () => { const id = await copyIntoNotes(n.id); if (id) open(id); } },
    n.link && { label: "Read the file again", icon: "refresh", run: () => openLinked(n.id, { again: true }) },
    ]],
    // (D-15) the same menu from the row and from the note's ⋮; what's used less waits under More
    [null, [{ label: "More", icon: "more", items: [
      n.type !== "book" && !shut(n) && !n.thin && { label: "Save as", icon: "download", items: [
        { label: "Word (.docx)", icon: "file", run: () => saveAs(n, "docx") },
        { label: "OpenDocument (.odt)", icon: "file", run: () => saveAs(n, "odt") },
        { label: "Markdown (.md)", icon: "code", run: () => saveAs(n, "md") },
        { label: "Web page (.html)", icon: "file", run: () => saveAs(n, "html") },
        { label: "Rich Text (.rtf)", icon: "file", run: () => saveAs(n, "rtf") },
        { label: "Text (.txt)", icon: "file", run: () => saveAs(n, "txt") },
        !window.notesApp?.android && { label: "PDF (print)…", icon: "file", run: () => printNote(n) },
      ].filter(Boolean) },
      n.type === "rich" && { label: n.id === win.nitem && source.value ? "Back to the note" : "Show the Markdown", icon: "code", run: async () => { if (n.id !== win.nitem) { await open(n.id); source.value = true; } else source.value = !source.value; } },
      n.type !== "book" && { label: n.type === "rich" ? "Switch to a Markdown note" : "Switch to a rich note", icon: "refresh", run: () => switchType(n) },
    ].filter(Boolean) }]],
    // (review) a book's menu says book
    [null, [n.link ? { label: `Unlink ${noteWord(n)}`, icon: "unlink", danger: true, kill: true, run: () => remove(n) } : { label: `Delete ${noteWord(n)}`, icon: "trash", danger: true, kill: true, run: () => remove(n) }]],
  );

  return { noteMenu, noteItems };
}
