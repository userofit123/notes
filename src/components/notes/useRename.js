// Renaming a folder or a note in place, over its name.
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { askText } from "../../core/ask.js";
import { noteById, editNote, saveFolder } from "../../stores/notebook.js";
import { renameBook } from "./noteFiles.js";

export function useRename({ screen, folderList, noteList, win }) {
  const { root, titleEl } = screen;
  const { inFolder, folderOf, folderShut } = folderList;
  const { q, shut } = noteList;

  // (R, decision 18) Rename in place: a click on the open folder's name (or Rename, or F2 on a row) puts an edit box right
  // over the name, in its own font and place; Enter or a click elsewhere keeps it, Esc puts it back. Nothing around moves.
  const renaming = reactive({ kind: null, id: null, value: "", box: null, font: null, dir: "auto" });
  const renameEl = ref(null);
  const renameFrom = { el: null }; // the row a menu was opened from, so the box goes over that row's name
  const canRenameHere = computed(() => !!inFolder.value && !q.value.trim() && !!folderOf(inFolder.value) && !folderShut(inFolder.value));
  const seen = (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && !e.closest("[inert], .gone"); };
  function startRename(kind, id, from = null) {
    const item = kind === "f" ? folderOf(id) : noteById(id);
    if (!item || (kind === "f" ? folderShut(id) : item.sealed || shut(item))) return;
    const els = [...(root.value?.querySelectorAll(`[data-rn="${kind}:${id}"]`) ?? [])].filter(seen);
    const el = (from && els.find((x) => x === from || from.contains(x))) ?? els.find((x) => x.closest(".n-lhead, .n-phead, .nb-ptop")) ?? els[0];
    if (!el) {
      // no name of it on screen: a note's own title field, else the dialog
      if (kind === "n" && item.type !== "book" && win.nitem === id && titleEl.value) { titleEl.value.focus(); titleEl.value.select(); return; }
      return kind === "f" ? renameFolder(item) : item.type === "book" ? renameBook(item) : null;
    }
    const b = el.getBoundingClientRect(), cs = getComputedStyle(el);
    const row = el.closest("button, .n-lhead, .nb-lhead-d, .nb-tile, .nb-ptop, header, li") ?? el.parentElement, rb = row.getBoundingClientRect();
    const lh = Math.max(b.height, parseFloat(cs.lineHeight) || b.height), h = Math.round(lh + 8);
    const rtl = cs.direction === "rtl";
    const left = rtl ? Math.max(rb.left + 6, b.right - Math.max(b.width, 140) - 5) : b.left - 5;
    const width = rtl ? b.right + 5 - left : Math.max(Math.min(rb.right - 6, innerWidth - 8) - left, Math.min(b.width + 10, innerWidth - left - 8), 120);
    Object.assign(renaming, { kind, id, value: kind === "f" ? item.name : item.title ?? "", dir: cs.direction === "rtl" ? "rtl" : "auto",
      box: { left: Math.round(left), top: Math.round(b.top + b.height / 2 - h / 2), width: Math.round(width), height: h },
      font: { fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, letterSpacing: cs.letterSpacing, lineHeight: `${lh}px` } });
    renameFrom.el = null;
    nextTick(() => { const i = renameEl.value; if (!i) return; i.focus({ preventScroll: true }); i.select(); });
  }
  function endRename(save) {
    if (!renaming.kind) return;
    const { kind, id } = renaming, v = renaming.value.replace(/\s+/g, " ").trim();
    renaming.kind = null;
    if (save) {
      if (kind === "f") { const f = folderOf(id); if (f && v && v !== f.name) saveFolder(v.slice(0, 80), id); }
      else { const n = noteById(id); if (n && (v || n.type !== "book") && v !== (n.title ?? "").trim()) editNote(id, { title: v.slice(0, 200) }, n.type === "book" ? { touch: false } : undefined); }
    }
  }
  // a scroll or a new size under it ends it, kept (the box would no longer sit over the name)
  const renameMoved = (e) => { if (renaming.kind && !(e?.target === renameEl.value)) endRename(true); };
  watch(() => renaming.kind, (k) => { if (k) { addEventListener("scroll", renameMoved, true); addEventListener("resize", renameMoved); } else { removeEventListener("scroll", renameMoved, true); removeEventListener("resize", renameMoved); } });
  onMounted(() => addEventListener("keydown", renameKey));
  onUnmounted(() => { removeEventListener("keydown", renameKey); removeEventListener("scroll", renameMoved, true); removeEventListener("resize", renameMoved); });
  // F2 on a folder or note row: rename it there
  function renameKey(e) {
    if (e.key !== "F2" || e.ctrlKey || e.metaKey || e.altKey || renaming.kind) return;
    const at = document.activeElement, rn = at?.querySelector?.("[data-rn]") ?? (at?.matches?.("[data-rn]") ? at : null);
    if (rn && root.value?.contains(rn)) { const [k, id] = rn.dataset.rn.split(":"); e.preventDefault(); startRename(k, id, rn); return; }
    if (canRenameHere.value && at?.closest?.(".n-list")) { e.preventDefault(); startRename("f", inFolder.value); }
  }
  async function renameFolder(f) {
    const name = await askText("Rename folder", "", "Rename", { value: f.name });
    if (name && name !== f.name) saveFolder(name.slice(0, 80), f.id);
  }

  return { renameFrom, startRename, renaming, renameEl, canRenameHere, endRename };
}
