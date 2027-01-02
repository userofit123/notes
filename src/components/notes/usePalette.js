// All actions (Ctrl+P).
import { computed, ref } from "vue";
import { MOD } from "../../core/platform.js";
import { editNote } from "../../stores/notebook.js";

export function usePalette({ screen, panes, noteList, pullDown, search, newNotes, pages, noteActions, folderActions,
  noteInfo, outline, find, kindIn, emit }) {
  const { note, viewing, setViewing, desk } = screen;
  const { sideHidden, toggleSide, switchDesk } = panes;
  const { shut } = noteList;
  const { holdPull } = pullDown;
  const { openDq } = search;
  const { add, openToday, fromTemplate } = newNotes;
  const { versionsOf, trashOpen, showFiles } = pages;
  const { copyNote, duplicateNote, noteWord, remove } = noteActions;
  const { newFolder } = folderActions;
  const { setDetailsPanel, detailsPanel } = noteInfo;
  const { heads, outlineRoom, setOutline, outlineOn } = outline;
  const { openFind } = find;

  // (R) Ctrl+P: every action by name (Palette.vue). Ctrl+O and Ctrl+K open the one search for notes and folders
  const palette = ref(null); // "commands" | null
  const palCommands = computed(() => {
    const n = note.value, here = !!n && !shut(n);
    return [
      { id: "new-folder", label: "New folder", icon: "folderplus", run: () => newFolder() },
      { id: "new", label: "New note", icon: "noteplus", keys: "N", run: () => add() },
      ...(kindIn(null) !== "plain" ? [{ id: "new-md", label: "New Markdown note", icon: "code", run: () => add("plain") }] : []),
      // (audit C-16b) the other kind only: "New note" already makes the usual one
      ...(kindIn(null) === "plain" ? [{ id: "new-rich", label: "New rich note", icon: "bold", run: () => add("rich") }] : []),
      { id: "today", label: "Today's note", icon: "calendar", also: "daily journal log", keys: `${MOD}+Shift+D`, run: () => openToday() },
      { id: "template", label: "New note from a template", icon: "template", also: "templates", run: () => fromTemplate() },
      // (R) two finders, each named for what it looks in: the notes and folders, or this note
      { id: "search", label: "Search notes, folders and tags", icon: "search", keys: `${MOD}+K`, also: "go to switch open find", run: () => openDq() },
      { id: "findhere", label: "Find in this note", icon: "find", keys: `${MOD}+F`, off: !here, run: () => openFind(false) },
      { id: "find", label: "Find and replace in this note", icon: "find", keys: `${MOD}+H`, off: !here, run: () => openFind(true) },
      { id: "view", label: viewing.value ? "Edit this note" : "View this note", icon: viewing.value ? "edit" : "eye", keys: `${MOD}+E`, off: !here, run: () => setViewing(!viewing.value) },
      { id: "copy", label: "Copy note", icon: "copy", keys: `${MOD}+Shift+C`, off: !here, run: () => copyNote(n) },
      { id: "duplicate", label: "Duplicate note", icon: "duplicate", off: !here || n?.type === "book", run: () => duplicateNote(n) },
      { id: "versions", label: "Version history of this note", icon: "history", also: "versions restore earlier undo", off: !here || !!n?.link, run: () => (versionsOf.value = n.id) },
      { id: "pin", label: n?.pinned ? "Unpin this note" : "Pin this note", icon: "pin", off: !here, run: () => editNote(n.id, { pinned: !n.pinned }, { touch: false }) },
      { id: "details", label: "Show or hide Details", icon: "info", keys: `${MOD}+.`, off: !here || !desk.value, run: () => setDetailsPanel(!detailsPanel.value) },
      { id: "outline", label: "Show or hide the outline", icon: "toc", keys: `${MOD}+Shift+O`, off: !here || !heads.value.length, run: () => (desk.value && outlineRoom.value ? setOutline(!outlineOn.value) : null) },
      { id: "delete", label: `${n?.link ? "Unlink" : "Delete"} ${noteWord(n)}`, icon: n?.link ? "unlink" : "trash", off: !here, run: () => remove(n) },
      { id: "side", label: sideHidden.value ? "Show the sidebar" : "Hide the sidebar", icon: "sidebar", keys: `${MOD}+\\`, off: !desk.value, run: () => toggleSide() },
      { id: "tree", label: "View: Tree", icon: "list", off: !desk.value, run: () => switchDesk("tree") },
      { id: "panels", label: "View: Panels", icon: "panels", off: !desk.value, run: () => switchDesk("panel") },
      { id: "explorer", label: "View: Explorer", icon: "grid", off: !desk.value, run: () => switchDesk("browse") },
      { id: "trash", label: "Recently deleted", icon: "trash", also: "trash bin restore", run: () => (trashOpen.value = true) },
      { id: "files", label: "Files", icon: "linkfile", also: "import copy link", run: () => showFiles() },
      { id: "refresh", label: "Refresh", icon: "refresh", run: () => holdPull() },
      { id: "settings", label: "Settings", icon: "settings", keys: `${MOD}+,`, run: () => emit("settings") },
    ];
  });
  const palRun = (id) => palCommands.value.find((c) => c.id === id)?.run?.();

  return { palette, palCommands, palRun };
}
