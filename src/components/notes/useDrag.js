// Dragging a note, a folder or files onto a folder.
import { ref } from "vue";
import { toast } from "../../stores/notes.js";
import { noteById } from "../../stores/notebook.js";
import { canNest, descendants } from "../../lib/folders.js";
import { hasFiles } from "./noteFiles.js";

export function useDrag({ screen, folderList, noteList, sideTree, noteActions, folderActions, bringIn }) {
  const { desk, tree } = screen;
  const { inFolder, folders, parentOf, closed, folderShut, folderOf, folderName } = folderList;
  const { shut, titleOf } = noteList;
  const { treeToggle, toggleOpen } = sideTree;
  const { openToMove, move } = noteActions;
  const { menuFor, moveFolder } = folderActions;

  const rowCls = (id, place) => [dropCls(id, place), menuFor.value === id && "menu-on"];
  // files dropped on the list: the same
  const dropping = ref(false);
  function onListDrop(e) {
    dropping.value = false;
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    bringIn(files, inFolder.value);
  }
  // Dragging a note onto a folder moves it there (the list, the tiles and the tree); onto All notes, out of its folder.
  const NOTE_T = "application/x-notes-note";
  const dropAt = ref(undefined);
  function noteDrag(e, n) {
    if (!desk.value || shut(n)) return e.preventDefault();
    e.dataTransfer.setData(NOTE_T, n.id); e.dataTransfer.effectAllowed = "move";
  }
  const carriesNote = (e) => !!e.dataTransfer?.types?.includes(NOTE_T);
  // A folder dragged (R): onto another folder, into it; near a row's top or bottom edge (in the sidebar and the tree),
  // before or after it, among that row's neighbours (a line shows where); onto All notes, the Folders heading or the
  // server's name at the top, out to the top level. Holding over a closed folder opens it.
  const FOLDER_T = "application/x-notes-folder";
  const carriesFolder = (e) => !!e.dataTransfer?.types?.includes(FOLDER_T);
  const dropZone = ref("in");
  // files dragged over a folder: the one row they are held over lights up, not the same folder's row in the other pane too
  // (true: a sidebar row, false: the list's, "head", "top", "tile": the Folders heading, the top of the path and the All notes tile; null: a note or a folder is dragged)
  const dropPlace = ref(null);
  let dragFolder = null, openTimer = null, openFor = null;
  function folderDrag(e, f) {
    if (!desk.value) return e.preventDefault();
    dragFolder = f.id;
    e.dataTransfer.setData(FOLDER_T, f.id); e.dataTransfer.effectAllowed = "move";
  }
  function folderDragEnd() { dragFolder = null; dropAt.value = undefined; clearTimeout(openTimer); openFor = null; }
  // where a dragged folder may go: into id (zone "in"), or beside it (its parent)
  function folderFits(id, zone) {
    if (!dragFolder) return false;
    if (id === null) return true;
    if (id === dragFolder || descendants(folders.value, dragFolder).has(id)) return false;
    const parent = zone === "in" ? id : parentOf(id);
    return parent === null || canNest(folders.value, dragFolder, parent);
  }
  function dropOver(e, id, rows = false, place = rows) {
    dropPlace.value = hasFiles(e) ? place : null;
    if (carriesFolder(e)) {
      let zone = "in";
      if (rows && id) { const r = e.currentTarget.getBoundingClientRect(), y = (e.clientY - r.top) / r.height; zone = y < 0.28 ? "before" : y > 0.72 ? "after" : "in"; }
      if (!folderFits(id, zone)) { if (zone !== "in" || !folderFits(id, "before")) return; zone = "before"; }
      e.preventDefault(); e.dataTransfer.dropEffect = "move"; dropAt.value = id; dropZone.value = zone;
      // held over a closed folder: it opens, so the folder can go deeper
      if (zone === "in" && id && openFor !== id) {
        clearTimeout(openTimer); openFor = id;
        openTimer = setTimeout(() => { if (dropAt.value !== id) return; if (tree.value) treeToggle(id, true); else if (closed.value.has(id)) toggleOpen(id); }, 650);
      }
      return;
    }
    // files from the computer: into this folder (a locked one asks for its password), not the one the list shows
    if (hasFiles(e)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; dropping.value = false; dropAt.value = id; dropZone.value = "in"; return; }
    if (!carriesNote(e) || (id && folderShut(id))) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; dropAt.value = id; dropZone.value = "in";
  }
  function dropLeave(e, id) { if (dropAt.value === id && !e.currentTarget.contains(e.relatedTarget)) dropAt.value = undefined; }
  async function dropOn(e, id) {
    if (carriesFolder(e)) {
      e.preventDefault();
      const f = folderOf(e.dataTransfer.getData(FOLDER_T)), zone = dropZone.value;
      dropAt.value = undefined; clearTimeout(openTimer); openFor = null;
      if (!f || id === f.id) return;
      if (id === null || zone === "in") moveFolder(f, id);
      else moveFolder(f, parentOf(id), zone === "before" ? { before: id } : { after: id });
      return;
    }
    if (hasFiles(e)) { e.preventDefault(); e.stopPropagation(); dropAt.value = undefined; bringIn([...e.dataTransfer.files], id); return; }
    if (!carriesNote(e)) return;
    e.preventDefault(); dropAt.value = undefined;
    const n = noteById(e.dataTransfer.getData(NOTE_T));
    if (!n || (n.folder ?? null) === id) return;
    if (!(await openToMove([n], id))) return;
    const was = n.folder ?? null;
    move(n, id);
    toast(`Moved “${titleOf(n)}” to ${id ? folderName(id) : "no folder"}`, { action: { label: "Undo", run: () => move(noteById(n.id), was) } });
  }
  const dropProps = (id, rows = false, place = rows) => (desk.value ? { onDragover: (e) => dropOver(e, id, rows, place), onDragleave: (e) => dropLeave(e, id), onDrop: (e) => dropOn(e, id) } : {});
  // a note's row in the tree: files go into its folder, whose row lights up (or All notes: "Imported"); nothing else drops there
  const noteDrop = (n) => { const id = n.folder ?? null, to = dropProps(id, !!id), only = (f) => (e) => hasFiles(e) && f(e); return desk.value ? { onDragover: only(to.onDragover), onDragleave: only(to.onDragleave), onDrop: only(to.onDrop) } : {}; };
  // the look of a place something is held over: into it, or a line before or after it
  const dropCls = (id, place = false) => (dropAt.value === id && (dropPlace.value ?? place) === place ? (dropZone.value === "in" ? "drop" : "drop-" + dropZone.value) : null);
  // a folder row that can be dragged (a computer)
  const dragProps = (f) => (desk.value ? { draggable: "true", onDragstart: (e) => folderDrag(e, f), onDragend: folderDragEnd } : {});

  return { noteDrag, rowCls, dropping, onListDrop, dropAt, dropPlace, dropProps, noteDrop, dropCls, dragProps };
}
