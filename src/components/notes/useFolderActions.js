// What can be done with a folder: made, moved, flattened, deleted, and its menus.
import { ref, watch } from "vue";
import { ask, askText, askChoice } from "../../core/ask.js";
import { below, openMenu, menu } from "../../core/menu.js";
import { toast, notes } from "../../stores/notes.js";
import { editNote, deleteNote, forUndo, saveFolder, deleteFolder, reviveFolder, reviveDeleted } from "../../stores/notebook.js";
import { ancestors, canNest, descendants, canTakeFolders } from "../../lib/folders.js";

export function useFolderActions({ screen, folderList, noteList, rename, newNotes, pages, noteActions, pick, win,
  newItems }) {
  const { browse, lheadLevel, desk } = screen;
  const { folderName, folders, inFolder, canHold, folderOf, pathName, subsOf, pinnedBox } = folderList;
  const { all, folderRows, q, orderItems } = noteList;
  const { renameFrom, startRename } = rename;
  const { add } = newNotes;
  const { bringItem } = pages;
  const { unlinkFolderAsk, openToMove } = noteActions;

  async function addFolder(parent = null) {
    const name = await askText(parent ? `New folder in “${folderName(parent)}”` : "New folder", "", "Make", { placeholder: "Folder name" });
    if (!name) return null;
    const same = folders.value.find((f) => f.name.toLowerCase() === name.toLowerCase() && (f.parent ?? null) === parent);
    // (audit CS-8) a name that's taken is said, not silently opened: open that one, or make the new one anyway (Rename
    // lets two folders share a name, so making one may too)
    if (same) {
      const got = await askChoice(`There's already a folder called “${same.name}”`, parent ? `In “${folderName(parent)}”.` : "", "OK", {
        choices: [{ value: "open", label: `Open “${same.name}”` }, { value: "make", label: `Make another “${name.slice(0, 80)}”` }], choice: "open", danger: false });
      if (!got) return null;
      if (got.choice === "open") return same.id;
    }
    return saveFolder(name.slice(0, 80), undefined, { parent });
  }
  // a new folder where you are: in the browser, inside the folder that's open (if it's a top one)
  async function newFolder(parent = browse.value && inFolder.value && canHold(inFolder.value) ? inFolder.value : null) { const id = await addFolder(parent); if (id) pick(id); }
  // Deleting a folder says what goes (R: "it should say what it's actually deleting"): notes copied into Notes are
  // deleted from Notes; in a linked folder only the link goes, and its files stay where they are on the disk. With
  // anything in it, it asks whether to delete that too or move it to another folder (R).
  async function removeFolder(f) {
    if (f.link) return unlinkFolderAsk(f);
    const below = descendants(folders.value, f.id);
    const inside = all.value.filter((x) => x.folder === f.id || below.has(x.folder));
    const subs = below.size, linkedHere = f.link || [...below].some((id) => folderOf(id)?.link);
    const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
    const what = [subs ? plural(subs, "folder", "folders") : "", inside.length ? plural(inside.length, "note", "notes") : ""].filter(Boolean).join(" and ");
    const copies = inside.filter((n) => !n.link).length, links = inside.length - copies;
    const linkNote = linkedHere ? ` “${f.name}” is linked to a folder ${f.link?.where === "server" ? "on the server" : "on this device"}: only the link goes, and the files stay where they are.` : "";
    if (!what) {
      if (!(await ask(`Delete the folder “${f.name}”?`, `It's empty. You can put it back from Recently deleted for 30 days.${linkNote}`, "Delete folder"))) return;
      deleteFolder(f.id);
    } else {
      const places = [{ value: f.parent && folderOf(f.parent) ? f.parent : "", label: f.parent && folderOf(f.parent) ? pathName(f.parent) : "All notes (no folder)" },
        { value: "", label: "All notes (no folder)" },
        ...folderRows(false).filter(({ f: x }) => x.id !== f.id && !below.has(x.id) && x.id !== f.parent && canTakeFolders(folders.value, f.id, x.id)).map(({ f: x }) => ({ value: x.id, label: pathName(x.id) }))]
        .filter((p, i, a) => a.findIndex((q) => q.value === p.value) === i);
      const gone = [copies ? `${plural(copies, "note", "notes")} in Notes` : "", links ? `${plural(links, "linked note", "linked notes")} (only the links: the files stay on the disk)` : ""].filter(Boolean).join(" and ");
      const got = await askChoice(`Delete the folder “${f.name}”?`, `It has ${what} in it.${linkNote} What should happen to them?`, "Delete folder", {
        choices: [
          { value: "move", label: "Move them", note: `Moves the ${what} into the folder you pick.` },
          { value: "delete", label: "Delete them too", note: `Deletes ${gone}${subs ? `, and ${plural(subs, "folder", "folders")}` : ""}. They wait in Recently deleted for 30 days.` },
        ],
        choice: "move", places, place: places[0].value,
      });
      if (!got) return;
      if (got.choice === "move") {
        const to = got.place || null;
        if (!(await openToMove(inside, to, [f.id, ...below], true))) return;
        for (const c of subsOf(f.id)) saveFolder(null, c.id, { parent: to });
        for (const n of all.value.filter((x) => x.folder === f.id)) editNote(n.id, { folder: to }, { touch: false });
        deleteFolder(f.id);
        toast(`“${f.name}” deleted`, { message: `Its ${what} ${inside.length + subs === 1 ? "is" : "are"} now in ${to ? folderName(to) : "All notes"}.` });
      } else {
        const was = inside.map(forUndo);
        // the deepest folders first; a copy of each is kept, outermost first, to put them back
        const deepest = [...below].sort((a, b) => ancestors(folders.value, b).length - ancestors(folders.value, a).length);
        const dirs = JSON.parse(JSON.stringify([f, ...[...deepest].reverse().map(folderOf).filter(Boolean)]));
        for (const n of inside) deleteNote(n.id);
        for (const id of deepest) deleteFolder(id);
        deleteFolder(f.id);
        toast(`“${f.name}” and ${what} deleted`, { message: linkedHere ? "The linked files are still on the disk." : undefined, action: { label: "Restore notes", run: async () => {
          if (!(await reviveDeleted(dirs, was))) toast(`Not all of “${f.name}” could be put back`, { message: "The server can't be reached right now. Your notes are back, and the folders that aren't are in Recently deleted.", level: "warn" });
        } } });
      }
    }
    if (win.nbox.id === f.id || below.has(win.nbox.id)) pick(f.parent && folderOf(f.parent) ? f.parent : null);
  }
  const editing = ref(null); // the folder whose settings are open (FolderSettings.vue)
  // ---- reorganising folders (R: drag one into another or out of its folder, flatten a level) ----
  // Each change is one step with Undo: the folders' places (parent and order) as they were.
  const placeOf = (ids) => ids.map((id) => { const f = folderOf(id); return f && { id, parent: f.parent ?? null, order: f.order ?? null }; }).filter(Boolean);
  // Moves made one after another share one pop-up ("Moved 3 folders"), and its Undo puts them all back, newest first
  let moveRun = { id: null, undos: [] };
  function moved(title, undo) {
    if (!notes.toasts.some((t) => t.id === moveRun.id)) moveRun = { id: null, undos: [] };
    moveRun.undos.push(undo);
    const k = moveRun.undos.length, run = moveRun;
    moveRun.id = toast(k > 1 ? `Moved ${k} folders` : title, { key: "folder-move", action: { label: k > 1 ? "Undo all" : "Undo", run: () => { for (const u of [...run.undos].reverse()) u(); run.undos = []; } } });
  }
  // Undo: the folders that moved go back to where they were; their old neighbours get their old order back, if they are
  // still where they were (an older Undo doesn't undo a later move)
  const putBack = (was, moved) => {
    for (const w of was) {
      const f = folderOf(w.id); if (!f) continue;
      if (moved.includes(w.id)) saveFolder(null, w.id, { parent: w.parent, order: w.order });
      else if ((f.parent ?? null) === w.parent && (f.order ?? null) !== w.order) saveFolder(null, w.id, { order: w.order });
    }
  };
  // into parent (null: the top), before or after a sibling (or at the end); the siblings are numbered again in that order
  function placeFolder(id, parent, { before = null, after = null } = {}) {
    const f = folderOf(id); if (!f) return false;
    if (parent && (parent === id || !canNest(folders.value, id, parent))) return false;
    const sibs = subsOf(parent).filter((x) => x.id !== id);
    let at = sibs.length;
    if (before) at = Math.max(0, sibs.findIndex((x) => x.id === before));
    else if (after) at = sibs.findIndex((x) => x.id === after) + 1;
    sibs.splice(at, 0, f);
    sibs.forEach((x, i) => { if (x.id === id) saveFolder(null, id, { parent, order: i * 10 }); else if (x.order !== i * 10) saveFolder(null, x.id, { order: i * 10 }); });
    return true;
  }
  async function moveFolder(f, parent, where = {}, say = true) {
    if ((f.parent ?? null) === parent && !where.before && !where.after) return;
    if ((f.parent ?? null) !== parent) {
      const ids = [f.id, ...descendants(folders.value, f.id)];
      if (!(await openToMove(all.value.filter((n) => ids.includes(n.folder)), parent, ids))) return;
    }
    const was = placeOf([f.id, ...subsOf(parent).map((x) => x.id), ...subsOf(f.parent ?? null).map((x) => x.id)]), sameParent = (f.parent ?? null) === parent;
    if (!placeFolder(f.id, parent, where)) return toast(parent ? `“${f.name}” can't go inside “${folderName(parent)}”` : "That folder can't move there", { message: parent ? "A folder can't go inside itself, and folders go 8 levels deep at most." : undefined, level: "warn" });
    if (say) moved(sameParent ? `Moved “${f.name}”` : `Moved “${f.name}” to ${parent ? folderName(parent) : "the top"}`, () => putBack(was, [f.id]));
  }
  async function moveFolderTo(f) {
    const below = descendants(folders.value, f.id);
    const places = [{ value: "", label: "The top (no folder around it)" },
      ...folderRows(false).filter(({ f: x }) => x.id !== f.id && !below.has(x.id) && canNest(folders.value, f.id, x.id)).map(({ f: x }) => ({ value: x.id, label: pathName(x.id) }))];
    const got = await askChoice(`Move “${f.name}”`, "Its notes and folders move with it.", "Move", { places, place: f.parent ?? "", danger: false });
    if (got) moveFolder(f, got.place || null);
  }
  // Flatten: the folders and notes inside come up one level, into this folder's place, and this folder goes (or stays, empty)
  async function flatten(f) {
    const subs = subsOf(f.id), notesHere = all.value.filter((n) => n.folder === f.id);
    const to = f.parent && folderOf(f.parent) ? f.parent : null, toName = to ? `“${folderName(to)}”` : "the top";
    const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
    const what = [plural(subs.length, "folder", "folders"), notesHere.length ? plural(notesHere.length, "note", "notes") : ""].filter(Boolean).join(" and ");
    const got = await askChoice(`Flatten “${f.name}”?`, `Its ${what} ${subs.length + notesHere.length === 1 ? "moves" : "move"} up to ${toName}, where “${f.name}” is now. What's inside ${subs.length + notesHere.length === 1 ? "it" : "them"} stays as it is.`, "Flatten", {
      choices: [
        { value: "remove", label: `Remove “${f.name}”`, note: "It's empty after this, so it goes." },
        { value: "keep", label: `Keep “${f.name}”, empty`, note: "It stays where it is, with nothing in it." },
      ], choice: "remove", danger: false,
    });
    if (!got) return;
    const inside = [f.id, ...descendants(folders.value, f.id)];
    if (!(await openToMove(all.value.filter((n) => inside.includes(n.folder)), to, inside, true))) return;
    const was = placeOf([f.id, ...subs.map((x) => x.id), ...subsOf(to).map((x) => x.id)]), copy = JSON.parse(JSON.stringify(f)), notesWere = notesHere.map((n) => [n.id, n.folder]);
    // they take this folder's place among its neighbours, in their own order
    let after = f.id;
    for (const c of subs) { placeFolder(c.id, to, { after }); after = c.id; }
    for (const n of notesHere) editNote(n.id, { folder: to }, { touch: false });
    const removed = got.choice === "remove";
    if (removed) deleteFolder(f.id);
    if (inFolder.value === f.id && removed) pick(to);
    toast(`Flattened “${f.name}”`, { message: `Its ${what} ${subs.length + notesHere.length === 1 ? "is" : "are"} now in ${to ? folderName(to) : "the top level"}.`, action: { label: "Undo", run: async () => {
      // (the removal has usually reached the server by now: the folder is taken out of Recently deleted first)
      if (removed) {
        try { await reviveFolder(copy); }
        catch { return toast(`“${copy.name}” couldn't be put back`, { message: "The server can't be reached right now. The folder is in Recently deleted, and what was in it stays where it is.", level: "warn" }); }
      }
      putBack(was, subs.map((x) => x.id)); for (const [id, folder] of notesWere) editNote(id, { folder }, { touch: false });
    } } });
  }
  // (R2) a folder's menu, from a right click, opens just below the row it's for (at the pointer's side), so the row stays
  // in sight, lit, while the menu is open; from ⋮ it opens below the button, as before
  const menuFor = ref(null);
  watch(() => menu.open, (o) => { if (!o) menuFor.value = null; });
  function folderMenu(e, f, opts) {
    if (!opts && e.type === "contextmenu" && !e.at && e.currentTarget?.getBoundingClientRect) {
      const r = e.currentTarget.getBoundingClientRect();
      opts = { at: { left: e.clientX, right: e.clientX, width: 0, top: r.top, bottom: r.bottom - 6, height: r.height } };
    }
    renameFrom.el = e?.currentTarget?.closest?.(".nb-fold, .nb-trow, .nb-tile, .nb-subrow, li, button") ?? null;
    folderMenuAt(e, f, opts);
    menuFor.value = f.id;
  }
  // the explorer's own ⋮ (when it's narrow beside a note): what its row has no room for
  const explorerMenu = (e) => openMenu(e, [
    lheadLevel.value >= 5 && !q.value.trim() && { label: inFolder.value ? `New note in ${folderName(inFolder.value)}` : "New note", icon: "noteplus", hint: inFolder.value ? undefined : "N", run: () => add(null, inFolder.value) },
    !q.value.trim() && !pinnedBox.value && { label: "Sort by", icon: "sort", items: orderItems() },
    (!inFolder.value || canHold(inFolder.value)) && { label: inFolder.value ? "New folder here…" : "New folder…", icon: "folderplus", run: () => newFolder() },
    inFolder.value && bringItem(inFolder.value),
    inFolder.value && { label: "This folder…", icon: "folder", items: [
      { label: "Move to…", icon: "folder", run: () => moveFolderTo(folderOf(inFolder.value)) },
      { label: "Folder settings…", icon: "sliders", run: () => (editing.value = inFolder.value) },
      { label: "Rename folder", icon: "edit", hint: desk.value ? "F2" : undefined, run: () => startRename("f", inFolder.value) },
      folderOf(inFolder.value)?.link ? { label: "Unlink folder…", icon: "unlink", danger: true, run: () => removeFolder(folderOf(inFolder.value)) } : { label: "Delete folder…", icon: "trash", danger: true, run: () => removeFolder(folderOf(inFolder.value)) },
    ] },
  ].filter(Boolean), below(e));
  const folderMenuAt = (e, f, opts) => openMenu(e, [
    // (R) one order everywhere: New folder, then New note
    canHold(f.id) ? { label: "New folder here…", icon: "folderplus", run: async () => { const id = await addFolder(f.id); if (id) pick(id); } } : null,
    ...newItems(f.id, " here"),
    bringItem(f.id),
    "-",
    { label: "Move to…", icon: "folder", run: () => moveFolderTo(f) },
    subsOf(f.id).length ? { label: "Flatten…", icon: "flatten", run: () => flatten(f) } : null,
    { label: "Folder settings…", icon: "sliders", run: () => { pick(f.id); editing.value = f.id; } },
    { label: "Rename folder", icon: "edit", hint: desk.value ? "F2" : undefined, run: () => startRename("f", f.id, renameFrom.el) },
    "-",
    f.link ? { label: "Unlink folder…", icon: "unlink", danger: true, run: () => removeFolder(f) } : { label: "Delete folder…", icon: "trash", danger: true, run: () => removeFolder(f) },
  ].filter(Boolean), opts);

  return { menuFor, newFolder, editing, removeFolder, addFolder, moveFolder, folderMenu, explorerMenu };
}
