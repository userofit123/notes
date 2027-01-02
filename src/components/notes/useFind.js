// (R) Find and replace in the open note (FindBar.vue).
import { computed, markRaw, nextTick, onUnmounted, reactive, ref, watch } from "vue";
import { useBack } from "../../core/back.js";
import { finder } from "../../lib/fold.js";
import { motionMs, EASE } from "../../core/motion.js";
import { noteById, editNote } from "../../stores/notebook.js";
import { bookOf } from "../../lib/books.js";

export function useFind({ screen, noteList, openTabs, noteBar, outline, win }) {
  const { note, preview, editor, viewing, source, desk, root, plainWriting, area, readEl, stack, lvl } = screen;
  const { shut } = noteList;
  const { tabs } = openTabs;
  const { barFold } = noteBar;
  const { BARS } = outline;

  // ---- (R) Find and replace in the open note (FindBar.vue): in a rich note the editor marks the matches
  // (lib/findReplace.js); in a Markdown note being written, the match is selected in its text ----
  const findOpen = ref(false), findReplacing = ref(false), findStart = ref(""), findBar = ref(null), findBtn = ref(null);
  const taFind = ref({ q: "", cs: false, exact: false, list: [], at: 0 }); // (list: [from, to] of each match)
  const findInfo = computed(() => (findOpen.value && note.value?.type === "plain" && !preview.value ? { count: taFind.value.list.length, current: taFind.value.list.length ? taFind.value.at + 1 : 0 } : editor.value?.findInfo ?? { count: 0, current: 0 }));
  const canReplace = computed(() => !!note.value && !viewing.value && !note.value.readonly && !source.value);
  const phoneBook = ref(null), bookChrome = ref(true), bookEls = reactive({}), bookSize = reactive({});
  // (review) a computer keeps the books open in its tabs alive (six at most, the newest tabs first): switching back to one
  // shows its page at once, where it was
  const liveBooks = computed(() => (!desk.value ? [] : tabs.value.map((t) => noteById(t)).filter((n) => n?.type === "book" && !n.sealed && !shut(n) && bookOf(n.body)?.kind).slice(-6)));
  const setBookEl = (id, el) => { if (el) bookEls[id] = markRaw(el); else delete bookEls[id]; };
  const bookEl = computed(() => (desk.value ? bookEls[note.value?.id] ?? null : phoneBook.value));
  // the book that goes to sleep keeps the size it had (measured before the switch), so waking it lays nothing out again
  watch(() => note.value?.id, (_, was) => {
    const el = was && root.value?.querySelector(`.nb-books > .nb-bookpage:not(.asleep)`);
    if (el) { const r = el.getBoundingClientRect(); if (r.width && r.height) bookSize[was] = { w: Math.round(r.width), h: Math.round(r.height) }; }
  }, { flush: "pre" });
  // (review) a book opens with its bars shown, at rest from the first frame: the last book's "bars hidden" doesn't carry
  // over (it made the next book's bar drop in from above while its page slid in)
  watch(() => win.nitem, (id) => { if (id) bookChrome.value = true; }, { flush: "sync" });
  function openFind(replace = false) {
    if (!note.value || shut(note.value)) return;
    if (note.value.type === "book") return bookEl.value?.openPanel("search");
    const sel = (plainWriting() ? area.value.value.slice(area.value.selectionStart, area.value.selectionEnd) : String(window.getSelection() ?? "")).trim();
    if (sel && !sel.includes("\n") && sel.length < 80) findStart.value = sel;
    findReplacing.value = replace && canReplace.value;
    if (findOpen.value) return findBar.value?.focus();
    const was = findFrom ?? document.activeElement; findFrom = null;
    findBack = was?.closest?.(".nb-findbar") ? findBack : was;
    placeFind(); findOpen.value = true;
  }
  // (a click on the find button moves the focus to it first: Esc goes back to where you were before that)
  let findFrom = null;
  function findFromHere() { findFrom = document.activeElement; }
  // (R) the find box's right edge is under its button's (measured once it opens and when the window changes size)
  let findBack = null;
  function placeFind() {
    const btn = findBtn.value, bar = btn?.closest(".n-rbar"); if (!btn || !bar) return;
    bar.style.setProperty("--find-r", `${Math.max(0, Math.round(bar.getBoundingClientRect().right - btn.getBoundingClientRect().right))}px`);
  }
  const findResized = () => { if (findOpen.value) placeFind(); };
  addEventListener("resize", findResized);
  onUnmounted(() => removeEventListener("resize", findResized));
  // (review) the find box never covers the note's title: where the title (its words) would be under the box, the note
  // glides down just that far while the box is open (room at its top, laid out once, moved as one piece), and back up
  // when it closes. Scrolled down past the title, nothing moves (and on closing the room goes where it can't be seen)
  let findRoom = 0;
  const glidePage = (dy) => { const pg = readEl.value?.querySelector(":scope > .nb-page"); if (pg && dy && motionMs(200)) pg.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: motionMs(220), easing: EASE.out }); };
  function titleUnder(box) {
    const ta = readEl.value?.querySelector(":scope > .nb-page > .nb-title"); if (!ta || !box) return 0;
    const t = ta.getBoundingClientRect(); if (t.bottom <= box.top || t.top >= box.bottom) return 0;
    // the words' own width (a title on one line is short): it's under the box only where its words reach
    const cs = getComputedStyle(ta), lh = parseFloat(cs.lineHeight) || 40, lines = Math.round(ta.scrollHeight / lh);
    if (lines <= 1) {
      const c = (/** @type {any} */ (titleUnder).c ??= document.createElement("canvas").getContext("2d")); c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const w = c.measureText(ta.value || ta.placeholder || "").width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight), rtl = ta.matches(":dir(rtl)");
      const [l, r] = rtl ? [t.right - w, t.right] : [t.left, t.left + w];
      if (r <= box.left || l >= box.right) return 0;
    }
    return Math.max(0, Math.ceil(box.bottom + 8 - t.top));
  }
  watch(findOpen, (on) => {
    const box = readEl.value; if (!box) return;
    if (on) return nextTick(() => {
      const pop = root.value?.querySelector(".nb-findbar"), bar = pop?.offsetParent ?? pop?.parentElement; if (!pop || !bar) return;
      const b = bar.getBoundingClientRect(), r = pop.getBoundingClientRect(), top = b.bottom + 4;
      const need = titleUnder({ top, bottom: top + pop.offsetHeight, left: r.left, right: r.right });
      if (!need) return;
      findRoom = need; box.style.setProperty("--find-room", `${need}px`); glidePage(-need);
    });
    if (!findRoom) return;
    const room = findRoom, st = box.scrollTop, hidden = Math.min(st, room); findRoom = 0;
    box.style.setProperty("--find-room", "0px"); box.scrollTop = st - hidden; glidePage(room - hidden);
  });
  watch(() => note.value?.id, () => { findRoom = 0; readEl.value?.style.setProperty("--find-room", "0px"); }, { flush: "sync" });
  watch(barFold, () => { if (findOpen.value) nextTick(placeFind); });
  // where a place in a Markdown note's text is on the page (measured in a copy of its box)
  function taTop(ta, index) {
    const box = readEl.value; if (!box || !ta?.topAt) return 0;
    return ta.topAt(index) - box.getBoundingClientRect().top + box.scrollTop;
  }
  function taShow() {
    const ta = area.value, f = taFind.value, i = f.list[f.at];
    if (!ta || i == null) return;
    ta.setSelectionRange(...i); ta.showFind(...i);
    const box = readEl.value, y = taTop(ta, i[0]);
    const pop = box?.ownerDocument.querySelector(".nb-findbar"), under = pop && box ? pop.getBoundingClientRect().bottom - box.getBoundingClientRect().top + 24 : 0;
    if (box && (y < box.scrollTop + Math.max(BARS() + 40, under) || y > box.scrollTop + box.clientHeight - 80)) box.scrollTo({ top: Math.max(0, y - box.clientHeight / 3), behavior: "smooth" });
  }
  function onFind(text, o = {}) {
    if (note.value?.type === "plain" && !preview.value) {
      const ta = area.value; if (!ta) return;
      // (found as the search finds; with Replace shown, accents count: lib/fold.js)
      const list = finder(ta.value, o)(text);
      const from = ta.selectionStart, at = Math.max(0, list.findIndex(([i]) => i >= from));
      taFind.value = { q: text, cs: !!o.caseSensitive, exact: !!o.exact, list, at };
      if (list.length) taShow(); else ta.showFind?.(null);
    } else editor.value?.find(text, o);
    clearOfFind();
  }
  // (R) the match being shown is never under the find box: the note scrolls it down below the box where it can
  function clearOfFind() {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const box = readEl.value, pop = root.value?.querySelector(".nb-findbar"), m = box?.querySelector(".nb-find-on");
      if (!box || !pop || !m) return;
      const a = m.getBoundingClientRect(), b = pop.getBoundingClientRect();
      if (a.bottom > b.top && a.top < b.bottom + 4 && a.right > b.left && a.left < b.right) box.scrollBy({ top: Math.min(0, a.top - b.bottom - 24), behavior: "smooth" });
    }));
  }
  function onFindStep(d) {
    if (note.value?.type === "plain" && !preview.value) { const f = taFind.value; if (!f.list.length) return; f.at = (f.at + d + f.list.length) % f.list.length; taShow(); }
    else { editor.value?.findStep(d); setTimeout(clearOfFind, motionMs(320)); }
  }
  function onReplace(r, all = false) {
    if (!canReplace.value) return;
    if (note.value?.type === "plain" && !preview.value) {
      const ta = area.value, f = taFind.value; if (!ta || !f.list.length) return;
      let text = ta.value;
      if (all) for (const [i, j] of [...f.list].reverse()) text = text.slice(0, i) + r + text.slice(j);
      else { const [i, j] = f.list[f.at]; text = text.slice(0, i) + r + text.slice(j); }
      // as typing would (one step the note's own Undo takes back), then back to the find bar
      const back = document.activeElement; ta.replace(0, ta.value.length, text);
      editNote(note.value.id, { body: ta.value }); back?.focus?.({ preventScroll: true });
      // (audit E-4) on to the match after the new words, not the old one again (with "cat" → "cats", the "cat" in "cats")
      const after = all ? 0 : f.list[f.at][0] + r.length; onFind(f.q, { caseSensitive: f.cs, exact: f.exact });
      const nl = taFind.value.list, k = nl.findIndex(([i]) => i >= after); taFind.value.at = all ? 0 : k < 0 ? 0 : k;
    } else if (all) editor.value?.replaceEvery(r); else editor.value?.replaceOne(r);
  }
  // Ctrl+Z in the find bar right after a Replace: the note takes it back
  function onFindUndo(redo) {
    const back = document.activeElement;
    if (note.value?.type === "plain" && !preview.value) { const ta = area.value; if (!ta) return; if (redo) ta.redo(); else ta.undo(); editNote(note.value.id, { body: ta.value }); }
    else editor.value?.history(redo);
    back?.focus?.({ preventScroll: true });
    const f = taFind.value; if (f.q) onFind(f.q, { caseSensitive: f.cs, exact: f.exact });
  }
  function closeFind(back = false) {
    if (!findOpen.value) return;
    const inBox = !!document.activeElement?.closest?.(".nb-findbar");
    findOpen.value = false; findStart.value = ""; editor.value?.find(""); area.value?.showFind?.(null); taFind.value = { q: "", cs: false, exact: false, list: [], at: 0 };
    // (Esc, ×, the button again) back to where you were, in the note, or to the button
    if (back && inBox) { const to = findBack?.isConnected && !findBack.closest(".nb-findbar") ? findBack : findBtn.value; to?.focus?.({ preventScroll: true }); }
    findBack = null;
  }
  watch(() => note.value?.id, () => { if (findOpen.value) closeFind(); });
  // Back closes the find box first, as Escape does (a phone: without bringing the keyboard back up); the list closes it too
  useBack(() => findOpen.value, () => closeFind(desk.value));
  watch(() => stack.value && lvl.value < 2, (list) => { if (list) closeFind(); });

  return { openFind, findOpen, closeFind, findReplacing, findStart, findBar, findBtn, findInfo, canReplace,
    phoneBook, bookChrome, bookSize, liveBooks, setBookEl, bookEl, findFromHere, onFind, onFindStep, onReplace,
    onFindUndo };
}
