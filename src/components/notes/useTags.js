// Tags: the sidebar's list of them, and showing, renaming and removing one.
import { computed, nextTick, ref } from "vue";
import { ask, askText } from "../../core/ask.js";
import { openMenu } from "../../core/menu.js";
import { tagsOf, tagTree, retag } from "../../lib/tags.js";
import { toast } from "../../stores/notes.js";
import { editNote } from "../../stores/notebook.js";

export function useTags({ screen, panes, folderList, noteList, sideTree, pick, win, goTop }) {
  const { tree, stack, navScroll } = screen;
  const { switchView } = panes;
  const { folderShut, tagBox } = folderList;
  const { all, shut, sorter, sortBy, sortDir } = noteList;
  const { unfold } = sideTree;

  // The sidebar's Tags: every tag in the readable notes, as a tree (a tag's tags open under it). Which are open, and
  // whether the section is folded, is this device's (localStorage).
  const TAGS_OPEN = "notes:tags-open", TAGS_HIDDEN = "notes:tags-hidden";
  const tagsOpen = ref(new Set((() => { try { return JSON.parse(localStorage.getItem(TAGS_OPEN) ?? "[]"); } catch { return []; } })()));
  const tagsHidden = ref(localStorage.getItem(TAGS_HIDDEN) === "1");
  const tagKey = (p) => p.toLowerCase();
  function tagToggle(path) { const k = tagKey(path), s = new Set(tagsOpen.value), opening = !s.has(k); unfold("tg:" + path, opening, () => { if (opening) s.add(k); else s.delete(k); tagsOpen.value = s; localStorage.setItem(TAGS_OPEN, JSON.stringify([...s])); }); }
  function toggleTags() { const opening = tagsHidden.value; unfold("tags", opening, () => { tagsHidden.value = !opening; localStorage.setItem(TAGS_HIDDEN, tagsHidden.value ? "1" : "0"); }, (all) => all.filter((el) => /^t[gn]:/.test(el.dataset.k))); }
  const tagTop = computed(() => tagTree(all.value.filter((n) => !shut(n) && !(n.folder && folderShut(n.folder)))));
  const tagRows = computed(() => {
    const out = [];
    const walk = (list) => { for (const t of list) { const open = tagsOpen.value.has(tagKey(t.path)); out.push({ ...t, open }); if (open && !tree.value) walk(t.kids); else if (open && tree.value) { walk(t.kids); } } };
    walk(tagTop.value);
    return out;
  });
  // in the tree, an open tag shows its own notes under it (as a folder shows its notes)
  const tagNotes = (path) => all.value.filter((n) => !shut(n) && !(n.folder && folderShut(n.folder)) && tagsOf(n.body).some((t) => tagKey(t) === tagKey(path))).sort(sorter(sortBy.value, sortDir.value));
  const tagOn = (path) => !!tagBox.value && tagKey(tagBox.value) === tagKey(path);
  // (coordinator) a tag picked: its notes; in the tree it also opens (or folds, when it's the one already picked)
  // (R) a tag's notes show as a list: from the Tree, the sidebar turns to Panels (the Tree has no list beside it); its
  // arrow in the Tree still opens it in place
  async function showTag(path) {
    if (tree.value) { switchView("panel"); await nextTick(); }
    pick("tag:" + path);
    if (stack.value) win.nlevel = 1;
  }
  // (audit D-L12) the picked tag scrolls into view, never left under the sidebar's foot
  function tagClick(t) { showTag(t.path); nextTick(() => setTimeout(() => navScroll.value?.querySelector(".nb-tag .n-box.on, .nb-trow.on")?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 60)); }
  // Rename a tag everywhere it's written (and the tags inside it): #old becomes #new, #old/x becomes #new/x
  // (audit D-M4) take a tag off every note that has it: the words stay, only the # goes ("#draft" becomes "draft"),
  // so nothing written is lost; the tag's own tags inside it go the same way. Undo puts every note back.
  async function removeTag(t) {
    const hit = all.value.filter((x) => !shut(x) && !x.link && !x.readonly && tagsOf(x.body).some((k) => tagKey(k) === tagKey(t.path) || tagKey(k).startsWith(tagKey(t.path) + "/")));
    if (!hit.length) return;
    if (!(await ask(`Remove #${t.path} from ${hit.length} ${hit.length === 1 ? "note" : "notes"}?`, "The word stays in each note; only the # goes, so the note is no longer tagged.", "Remove tag"))) return;
    const was = hit.map((n) => ({ id: n.id, body: n.body }));
    for (const n of hit) { const body = retag(n.body, t.path, null); if (body !== n.body) editNote(n.id, { body }); }
    if (tagOn(t.path)) goTop();
    toast(`Removed #${t.path}`, { message: `From ${hit.length} ${hit.length === 1 ? "note" : "notes"}.`, key: "tag", action: { label: "Undo", run: () => { for (const w of was) editNote(w.id, { body: w.body }); } } });
  }
  async function renameTag(t) {
    const name = await askText(`Rename #${t.path}`, "Every note with this tag gets the new name, and so do the tags inside it.", "Rename", { value: t.path, placeholder: "Tag name" });
    const to = String(name ?? "").trim().replace(/^#+/, "").replace(/\s+/g, "-").replace(/\/+$/, "");
    if (!to || to === t.path || !/^[\p{L}][\p{L}\p{N}_-]*(\/[\p{L}\p{N}_-]+)*$/u.test(to)) { if (to && to !== t.path) toast("That can't be a tag", { message: "A tag starts with a letter, and holds letters, digits, - and _, with / between levels.", level: "warn" }); return; }
    let changed = 0;
    for (const n of all.value.filter((x) => !shut(x) && !x.link && !x.readonly && tagsOf(x.body).some((k) => tagKey(k) === tagKey(t.path) || tagKey(k).startsWith(tagKey(t.path) + "/")))) {
      const body = retag(n.body, t.path, to);
      if (body !== n.body) { editNote(n.id, { body }); changed++; }
    }
    if (tagOn(t.path) || tagBox.value?.toLowerCase().startsWith(tagKey(t.path) + "/")) win.nbox = { kind: "tag", tag: to + (tagBox.value.slice(t.path.length) || "") };
    toast(`#${t.path} is now #${to}`, { message: `In ${changed} ${changed === 1 ? "note" : "notes"}.`, key: "tag" });
  }
  const tagMenu = (e, t, opts) => openMenu(e, [
    { label: "Show its notes", icon: "tag", run: () => pick("tag:" + t.path) },
    t.kids.length && { label: t.open ? "Fold the tags in it" : "Show the tags in it", icon: "chevron", run: () => tagToggle(t.path) },
    { label: "Rename tag…", icon: "edit", run: () => renameTag(t) },
    { label: "Remove tag from all notes…", icon: "trash", danger: true, run: () => removeTag(t) },
  ].filter(Boolean), opts);

  return { showTag, tagTop, tagsHidden, tagToggle, toggleTags, tagRows, tagNotes, tagOn, tagClick, tagMenu };
}
