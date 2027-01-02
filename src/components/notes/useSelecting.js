// Choosing several notes in the list, to pin, move or delete them together.
import { computed, ref } from "vue";
import { useBack } from "../../core/back.js";
import { ask } from "../../core/ask.js";
import { openMenu } from "../../core/menu.js";
import { haptic } from "../../core/haptic.js";
import { toast } from "../../stores/notes.js";
import { noteById, editNote, undelete } from "../../stores/notebook.js";

export function useSelecting({ noteList, noteActions }) {
  const { folderRows } = noteList;
  const { moveSay, unlink, remove } = noteActions;

  // (audit P-M2) choose several notes (from a note's menu: Select), then pin, move or delete them together
  const selecting = ref(false), sel = ref(new Set());
  function selToggle(id) { const s = new Set(sel.value); if (s.has(id)) s.delete(id); else s.add(id); sel.value = s; if (!s.size) selecting.value = false; }
  function selStart(n) { selecting.value = true; sel.value = new Set([n.id]); haptic(); }
  function selDone() { selecting.value = false; sel.value = new Set(); }
  const selNotes = () => [...sel.value].map((id) => noteById(id)).filter(Boolean);
  function selPin() { const ns = selNotes(), on = !ns.every((n) => n.pinned); for (const n of ns) editNote(n.id, { pinned: on }, { touch: false }); selDone(); }
  function selMove(e) {
    const ns = selNotes();
    openMenu(e, [{ label: "No folder", icon: "blank", run: () => { moveSay(ns, null); selDone(); } },
      ...folderRows(false).map(({ f, lvl }) => ({ label: "   ".repeat(lvl) + f.name, icon: "folder", run: () => { moveSay(ns, f.id); selDone(); } }))]);
  }
  // (review) the bar says what its button will do: linked notes are unlinked (their files stay), Notes' own are deleted
  const selKill = computed(() => { const ns = selNotes(), links = ns.filter((n) => n.link).length;
    return links && links === ns.length ? { label: "Unlink", icon: "unlink" } : links ? { label: "Delete and unlink", icon: "trash" } : { label: "Delete", icon: "trash" }; });
  async function selDelete() {
    const ns = selNotes(); if (!ns.length) return;
    const links = ns.filter((n) => n.link).length, own = ns.length - links;
    if (ns.length > 1 && !(await ask(own && links ? `Delete ${own} and unlink ${links}?` : links ? `Unlink ${links} notes?` : `Delete ${ns.length} notes?`,
      [own ? `${own === 1 ? "The note waits" : "They wait"} in Recently deleted for 30 days.` : "", links ? `The ${links === 1 ? "file" : "files"} of the linked ${links === 1 ? "note stays" : "notes stay"} where ${links === 1 ? "it is" : "they are"}; only ${links === 1 ? "its place" : "their place"} in Notes goes.` : ""].filter(Boolean).join(" "),
      links && !own ? "Unlink notes" : own && links ? "Delete and unlink" : "Delete notes"))) return;
    // (audit N-6) one toast and one Undo for all of them
    const gone = []; for (const n of ns) { if (n.link) unlink(n, { asked: ns.length > 1 }); else gone.push(remove(n, { quiet: ns.length > 1 })); }
    selDone();
    if (gone.length > 1) toast(`Deleted ${gone.length} notes`, { message: "They wait in Recently deleted for 30 days.", action: { label: "Undo", run: () => { for (const w of gone) undelete(w); } } });
  }
  useBack(() => selecting.value, selDone); // Android Back ends choosing first

  return { selecting, selToggle, sel, selStart, selDone, selPin, selMove, selKill, selDelete };
}
