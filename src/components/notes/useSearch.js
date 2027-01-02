// Searching: a phone's search row over the list, and a computer's search panel over the window.
import { computed, nextTick, ref, watch } from "vue";
import { useBack } from "../../core/back.js";
import { findNotes } from "../../lib/notebook.js";
import { fold } from "../../lib/fold.js";
import { nameRank } from "../../lib/noteLinkFind.js";
import { motionMs, EASE } from "../../core/motion.js";

export function useSearch({ screen, folderList, noteList, tagList, win, open, goTo, pick }) {
  const { searchEl, stack, tree, width } = screen;
  const { folders, folderShut } = folderList;
  const { q, visible, shut, titleOf } = noteList;
  const { tagTop, showTag } = tagList;

  // The phone keeps search behind its button, so the top stays a single short row; it opens focused, and closes empty.
  const searching = ref(false);
  // (audit L-5) a phone's search opening: the rows below it slide down to make room (moved, not laid out again in each
  // frame), and the field and its places fade in once the room is there, never over a row; closing is the other way round
  let psFrom = null;
  const psBelow = () => { const h = document.querySelector(".nb > .n-list .n-lhead"); return h ? [...h.parentElement.children].filter((x) => h.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING) : []; };
  const psGlide = (from, ms) => { for (const [x, t] of from) { if (!x.isConnected) continue; const dy = t - x.getBoundingClientRect().top; if (Math.abs(dy) > 0.5) x.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: ms, easing: EASE.inOut2 }); } };
  watch(searching, () => { psFrom = psBelow().map((x) => [x, x.getBoundingClientRect().top]); }, { flush: "pre" });
  function psIn(el, done) {
    const from = psFrom, ms = motionMs(220); psFrom = null;
    if (!ms || !from) return done();
    psGlide(from, ms);
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: motionMs(140), delay: Math.round(ms * 0.8), easing: EASE.out, fill: "backwards" }).finished.then(done, done);
  }
  function psOut(el, done) {
    const ms = motionMs(140); psFrom = null; if (!ms) return done();
    el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: EASE.out, fill: "forwards" }).finished.then(() => {
      const from = psBelow().map((x) => [x, x.getBoundingClientRect().top]);
      done(); nextTick(() => psGlide(from, motionMs(200)));
    }, done);
  }
  async function toggleSearch() {
    if (searching.value) { searching.value = false; q.value = ""; return; }
    searching.value = true; await nextTick(); searchEl.value?.focus();
  }
  watch(() => win.nbox, () => { if (stack.value && !q.value) searching.value = false; });
  // (audit N-4) Back closes the phone's list search first (before, it left the app)
  useBack(() => stack.value && searching.value, () => { searching.value = false; q.value = ""; });
  // (desktop) The search box along the top: what it finds drops down under it, notes first, then folders. Nothing else
  // on screen changes while searching (R: "search should not open a sidebar"). ↑↓ move, Enter opens, Esc closes.
  const dq = ref(""), dqOpen = ref(false), dqAt = ref(0), topSearchEl = ref(null);
  // (R) the top row has a search button; it opens a wide search panel over the window (Ctrl+K too). It grows from the
  // button and shrinks back to it; Esc, a click outside or picking a result closes it and gives the button back its focus.
  const dqShow = ref(false), dqBtn = ref(null), dqFrom = ref("50% 0");
  async function openDq() {
    if (dqShow.value) { topSearchEl.value?.focus(); topSearchEl.value?.select(); return; }
    const r = dqBtn.value?.getBoundingClientRect(), w = Math.min(640, innerWidth - 48), left = (innerWidth - w) / 2;
    if (r) dqFrom.value = `${Math.round(Math.min(Math.max(r.left + r.width / 2 - left, 0), w))}px 0`;
    dqShow.value = true; await nextTick(); topSearchEl.value?.focus(); topSearchEl.value?.select();
  }
  // switching to another tab or note (Ctrl+Tab, a click on a tab) moves on from the search too
  watch(() => win.nitem, () => { if (dqShow.value) closeDq(false); });
  function closeDq(back = true) { dqShow.value = false; dqOpen.value = false; dq.value = ""; if (back) dqBtn.value?.focus({ preventScroll: true }); }
  useBack(() => dqShow.value, () => closeDq());
  const dqTagList = computed(() => { const out = []; const walk = (xs) => xs.forEach((t) => { out.push(t); walk(t.kids); }); walk(tagTop.value); return out; });
  const dqRows = computed(() => {
    const t = dq.value.trim(); if (!t) return [];
    const low = fold(t);
    // (R, decision 17: the quick switcher folded into this search) a note whose name is what you typed comes first, then
    // names that start with it, then names with all its words, then the rest that has them in its words
    // (within each, a name with the accents as typed comes before one without them)
    const notes = findNotes(visible.value.filter((n) => !shut(n)), t).map((n, i) => [nameRank(titleOf(n), t), i, n]).sort((a, z) => a[0] - z[0] || a[1] - z[1]).slice(0, 30).map(([, , n]) => ({ k: "n", id: n.id, n }));
    const fs = folders.value.filter((f) => !folderShut(f.id) && fold(f.name).includes(low)).slice(0, 8).map((f) => ({ k: "f", id: f.id, f }));
    const ts = dqTagList.value.filter((x) => fold(x.path).includes(low.replace(/^#/, ""))).slice(0, 8).map((x) => ({ k: "t", id: "tag-" + x.path, t: x }));
    return [...notes, ...fs, ...ts];
  });
  const dqNotes = computed(() => dqRows.value.filter((r) => r.k === "n").length);
  watch(dq, () => { dqAt.value = 0; dqOpen.value = !!dq.value.trim(); });
  async function dqPick(r) {
    if (!r) return;
    closeDq(false);
    if (r.k === "n") open(r.id); else if (r.k === "t") showTag(r.t.path); else if (tree.value) goTo(r.id); else pick(r.id);
  }
  function dqKey(e) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeDq(); return; }
    const n = dqRows.value.length;
    if (!dqOpen.value || !n) return;
    if (e.key === "ArrowDown") { e.preventDefault(); dqAt.value = (dqAt.value + 1) % n; }
    else if (e.key === "ArrowUp") { e.preventDefault(); dqAt.value = (dqAt.value - 1 + n) % n; }
    else if (e.key === "Enter") { e.preventDefault(); dqPick(dqRows.value[dqAt.value]); }
  }
  // (the panel hangs under the search box, as wide as it; it lives on the page itself so it's drawn over everything)
  const dqBox = ref({});
  function placeDq() { dqBox.value = {}; }
  watch(dqOpen, (on) => on && placeDq());
  watch(width, () => dqOpen.value && placeDq());
  watch(dqAt, async () => { await nextTick(); document.querySelector(".nb-sres .on")?.scrollIntoView({ block: "nearest" }); });

  return { openDq, searching, toggleSearch, psIn, psOut, dq, dqOpen, dqAt, topSearchEl, dqShow, dqBtn, dqFrom,
    closeDq, dqRows, dqNotes, dqPick, dqKey };
}
