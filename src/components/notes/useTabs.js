// The open notes: a computer's tabs (their order, widths and moves), and a phone's list of notes opened lately.
import { computed, nextTick, onUnmounted, reactive, ref, watch } from "vue";
import { MOD } from "../../core/platform.js";
import { openMenu } from "../../core/menu.js";
import { toast } from "../../stores/notes.js";
import { motionMs, EASE } from "../../core/motion.js";
import { noteById, dropEmpty } from "../../stores/notebook.js";

export function useTabs({ screen, noteList, win, open }) {
  const { still, stack, lvl, desk } = screen;
  const { titleOf } = noteList;

  const tabs = computed(() => win.tabs.filter((t) => noteById(t)));
  // a tab whose note is swapped for another (a click in the list) keeps its place in the strip: same key, so its
  // label changes in the same frame as the note, with no leave and enter between them
  const tabSlot = reactive(new Map());
  const slotOf = (id) => tabSlot.get(id) ?? id;
  // (R) tabs: dragged into a new order; a new note in a new tab (+ at the end, or Ctrl+T); Ctrl+Tab and Ctrl+Shift+Tab
  // go to the next and the one before. The tabs are kept on this device (App.vue keeps win), so they're there after a restart.
  const tabDrag = ref(null), tabOver = ref(null);
  function tabDragStart(e, t) { tabDrag.value = t; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/x-notes-tab", t); }
  function tabDragOver(e, t) {
    if (!tabDrag.value || tabDrag.value === t) return;
    e.preventDefault(); e.dataTransfer.dropEffect = "move";
    const r = e.currentTarget.getBoundingClientRect(), rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const before = rtl ? e.clientX > r.left + r.width / 2 : e.clientX < r.left + r.width / 2;
    tabOver.value = { id: t, before };
  }
  function tabDrop(e, t) {
    const from = tabDrag.value, over = tabOver.value; tabDrag.value = null; tabOver.value = null;
    if (!from || from === t) return;
    e.preventDefault();
    const list = tabs.value.filter((x) => x !== from);
    const at = list.indexOf(t) + (over?.before ? 0 : 1);
    // (R) the tabs that change places slide there, each as one piece
    tabsBefore = tabPlaces();
    list.splice(at, 0, from); win.tabs = list;
  }
  function stepTab(by) { const l = tabs.value; if (l.length < 2) return; const i = Math.max(0, l.indexOf(win.nitem)); open(l[(i + by + l.length) % l.length]); }
  const tabEls = () => [...document.querySelectorAll(".nb-top .nb-tab[data-tab]:not(.nb-tab-leave-active)")];
  // (review) where each tab is now: only the tabs that are drawn (a tab waiting in ▾ has no place: measured, it would seem
  // to stand at the window's left edge, and fly in from there)
  const tabPlaces = () => new Map(tabEls().filter((el) => el.getClientRects().length && getComputedStyle(el).display !== "none").map((el) => [el.dataset.tab, el.getBoundingClientRect().left]));
  let tabsBefore = null, endsBefore = null;
  const TAB_MS = 180; // (R "lively") a short, quick slide
  const endPlaces = () => [".nb-top .nb-tab-new", ".nb-top .nb-tab-list"].map((q) => [q, document.querySelector(q)?.getBoundingClientRect().left]);
  // (review) while the next note draws, the slides wait at their start (the tabs still where they were); then they run
  let tabHold = null;
  const holdAnim = (a) => { if (tabHold) { a.pause(); a.currentTime = 0; tabHold.push(a); } return a; };
  const slideFrom = (el, dx) => { el.style.transform = `translateX(${dx}px)`;
    const a = holdAnim(el.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], { duration: motionMs(TAB_MS), easing: EASE.out }));
    a.finished.then(() => { el.style.transform = ""; }, () => { el.style.transform = ""; }); };
  // (the tabs are drawn again after the list of tabs changes: then each one that moved slides from where it was)
  watch(() => tabs.value.join(), () => { const before = tabsBefore, ends = endsBefore; tabsBefore = null; endsBefore = null; slideRow(before, ends); }, { flush: "post" });
  function slideRow(before, ends) {
    if (!before || still()) return;
    // (review) measured and set right after the change, before any frame is drawn: the closed tab is already out of the
    // row (it leaves out of the flow), so no frame shows the tabs in their new places before they slide there
    const fresh = [], paths = [], moved = new Map();
    for (const el of tabEls()) { if (!el.getClientRects().length || getComputedStyle(el).display === "none") continue; const x = before.get(el.dataset.tab);
      if (x == null) { fresh.push(el); continue; }
      const r = el.getBoundingClientRect(), dx = x - r.left; moved.set(el, dx); if (Math.abs(dx) > 0.5) { slideFrom(el, dx); paths.push([Math.min(x, r.left), Math.max(x, r.left) + r.width]); } }
    // (review) a tab that comes back from ▾ slides in with the tabs beside it, as one piece with them (from beyond the row's
    // edge, which hides it till it's in): the row is never left with an empty place, and no two tabs are drawn over each
    // other. Where nothing beside it moves, it fades in where it belongs
    const drawn = tabEls().filter((el) => el.getClientRects().length && getComputedStyle(el).display !== "none");
    const shiftOf = (el) => { const i = drawn.indexOf(el); for (const step of [1, -1]) for (let j = i + step; j >= 0 && j < drawn.length; j += step) if (moved.has(drawn[j])) return moved.get(drawn[j]); return 0; };
    for (const el of fresh) { const dx = shiftOf(el);
      if (Math.abs(dx) > 0.5) slideFrom(el, dx); else holdAnim(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: motionMs(140), easing: EASE.out, fill: "backwards" })); }
    for (const [q, x] of ends ?? []) { const e = document.querySelector(q); if (!e || x == null || !e.getClientRects().length) continue; const dx = x - e.getBoundingClientRect().left; if (Math.abs(dx) > 0.5) slideFrom(e, dx); }
  }
  // (review) a book that can't be opened: a notice with its reason (it can be closed), the page saying the same, and a way to close it
  function bookCant(why) { toast(why, { level: "error", key: "bookcant" }); }
  function closeBook(id) { if (stack.value) { if (win.nitem === id && lvl.value === 2) win.nlevel = 1; } else closeTab(id); }
  function closeTab(id, { now = false } = {}) {
    // (R) the tab goes, and the others slide over to fill its place, each as one piece (same width, same title); + and ▾
    // sit right after the last tab and slide with them. (review) A close brings back at most one tab from ▾ (the row moves
    // one tab's width at most); the rest come back once the pointer has left the row
    const i = tabs.value.indexOf(id), open = win.nitem === id;
    if (lastStart > 0) tabCap = lastStart - 1;
    // (review) the open tab: the next note opens at once (as in 0.1.26); the closed tab goes at once, and the others wait
    // where they are while that note draws, then slide from the start (drawing it held a frame that swallowed the slide)
    const hold = open && !now && !still() && desk.value;
    if (hold && !tabHold) tabHold = [];
    tabsBefore = tabPlaces(); endsBefore = endPlaces(); win.tabs = tabs.value.filter((t) => t !== id); dropEmpty(id);
    if (open) { win.nitem = win.tabs[Math.min(i, win.tabs.length - 1)] ?? null; if (!win.nitem && win.nlevel === 2) win.nlevel = 1; }
    if (hold && !tabHoldRaf) tabHoldRaf = requestAnimationFrame(() => { tabHoldRaf = requestAnimationFrame(() => { tabHoldRaf = 0; const go = tabHold ?? []; tabHold = null; for (const a of go) a.play(); }); });
    freeCapSoon();
  }
  let tabHoldRaf = 0, tabCap = null, tabOverRow = false, tabCapT = /** @type {any} */ (0);
  // the tabs still waiting in ▾ come back (sliding in, the row moving with them) once the pointer isn't on the row
  function freeCap() { if (tabCap == null || tabOverRow) return; const before = tabPlaces(), ends = endPlaces(); tabCap = null; nextTick(() => slideRow(before, ends)); }
  function rowIn(on) { tabOverRow = on; if (!on) freeCap(); }
  function freeCapSoon() { clearTimeout(tabCapT); tabCapT = setTimeout(freeCap, motionMs(TAB_MS) + 400); }
  // (R) Open notes: a phone keeps the notes you opened (the list behind its Open notes button), a computer its tabs.
  // Close one (its ✕, a swipe on a phone, middle-click or Ctrl+W on a tab), Close others, Close all. Closing only takes a
  // note off the list: it stays in its folder, with everything typed in it. Closing the note on screen shows the next
  // open note, or the list when none is left.
  const openNotesOn = ref(false);
  // (review) a phone: every open note, the one you just left too (going back to the list doesn't close it)
  const openIds = computed(() => (stack.value ? win.recent.filter((x) => noteById(x)) : tabs.value));
  const recentCount = computed(() => openIds.value.length);
  function shutNote(id) {
    if (!stack.value) return closeTab(id);
    const rest = openIds.value.filter((x) => x !== id);
    win.recent = win.recent.filter((x) => x !== id);
    if (win.nitem === id && lvl.value === 2) { if (rest[0]) open(rest[0]); else win.nlevel = 1; }
    if (!rest.length) openNotesOn.value = false;
  }
  function shutOthers(id) {
    if (!stack.value) { for (const t of tabs.value) if (t !== id) dropEmpty(t); win.tabs = [id]; if (win.nitem !== id) open(id); return; }
    win.recent = [id];
    if (win.nitem !== id || lvl.value !== 2) open(id);
  }
  function shutAll() {
    openNotesOn.value = false;
    if (!stack.value) { for (const t of tabs.value) if (t !== win.nitem) dropEmpty(t); win.tabs = []; win.nitem = null; win.nlevel = Math.min(win.nlevel, 1); return; }
    win.recent = [];
    if (lvl.value === 2) win.nlevel = 1;
  }
  const openRowMenu = (e, id) => openMenu(e, [
    { label: "Open", icon: "file", run: () => { openNotesOn.value = false; open(id); } },
    // (audit C-23b) a shortcut that works is shown where its action is
    { label: "Close", icon: "close", hint: desk.value && id === win.nitem ? `${MOD}+W` : undefined, run: () => shutNote(id) },
    ...(openIds.value.length > 1 ? [{ label: "Close others", icon: "close", run: () => shutOthers(id) }, { label: "Close all", icon: "close", run: shutAll }] : []),
  ]);
  // a tab's own menu: closing first, then the note's own menu
  const tabMenu = (e, id) => { e.preventDefault(); e.stopPropagation(); openRowMenu(e, id); };
  // (coordinator) tabs that don't fit: the strip scrolls, the open one stays in view, and a ▾ lists them all
  const tabRoom = ref(Infinity), tabMin = ref(136), tabGap = ref(2), tabFont = ref(""), tabExtra = ref(40);
  const TAB_MAX = 220;
  let lastStart = 0, measureCtx = null;
  // (coordinator) each tab is as wide as its title (136 to 220px), and as many whole tabs show as fit
  function textWidth(text, font) {
    measureCtx ??= document.createElement("canvas").getContext("2d");
    if (!measureCtx) return 100;
    measureCtx.font = font;
    return measureCtx.measureText(text).width;
  }
  const tabWidths = computed(() => { const font = tabFont.value || "13px sans-serif"; return tabs.value.map((t) => Math.min(TAB_MAX, Math.max(tabMin.value, Math.ceil(textWidth(titleOf(noteById(t)), font) + tabExtra.value)))); });
  // (R "it should adjust right away") the row follows the room it has on every frame, while the sidebar slides or is
  // dragged too: the same answer comes back as the same object, so a frame whose room changes nothing redraws nothing
  const tabWin = computed((prev) => { const w = tabWinOf(); return prev && prev.s === w.s && prev.k === w.k && prev.over === w.over ? prev : w; });
  function tabWinOf() {
    const n = tabs.value.length, room = tabRoom.value, gap = tabGap.value, w = tabWidths.value;
    const span = (a, b) => { let t = 0; for (let j = a; j <= b; j++) t += w[j] + (j > a ? gap : 0); return t; };
    const i = Math.max(0, tabs.value.indexOf(win.nitem)), cap = tabCap == null ? 0 : Math.min(tabCap, i);
    if (n < 2 || (span(0, n - 1) <= room && !cap)) { lastStart = 0; return { s: 0, k: Infinity, over: false }; }
    const fit = room - 32;
    // keep the tabs that were showing where possible: start where the row started, slide only to bring the open tab in
    let st = Math.min(lastStart, i), en = st;
    while (en + 1 < n && span(st, en + 1) <= fit) en++;
    if (i > en) { en = i; st = i; while (st > 0 && span(st - 1, en) <= fit) st--; }
    while (en + 1 < n && span(st, en + 1) <= fit) en++;
    while (st > cap && span(st - 1, en) <= fit) st--;
    lastStart = st;
    return { s: st, k: en - st + 1, over: true };
  }
  const tabsOver = computed(() => tabWin.value.over);
  let tabsRo = null;
  // ▾ shows only while the tabs don't all fit. A tab on its way out doesn't count (it's still in the strip for a
  // moment while it fades), and the strip is measured again once the move has ended.
  // (coordinator) Tabs show whole or not at all: as many as fit at a readable width (about 12 letters of title) are
  // shown, always including the open one, and the rest wait in ▾. Nothing scrolls, so no half tab or lone ✕ shows.
  function tabsFit() {
    const t = document.querySelector(".nb-top .nb-tabs"), wrap = t?.parentElement; if (!t) return;
    const one = t.querySelector(".nb-tab:not(.nb-tab-leave-active):not(.tab-off)");
    if (one) {
      tabMin.value = parseFloat(getComputedStyle(one).minWidth) || 136;
      const b = one.querySelector(".nb-tab-b"), bs = getComputedStyle(b), bd = b.firstElementChild ? getComputedStyle(b.firstElementChild) : bs;
      tabFont.value = `${bd.fontWeight} ${bd.fontSize} ${bd.fontFamily}`;
      tabExtra.value = parseFloat(bs.paddingLeft) + parseFloat(bs.paddingRight) + (one.querySelector(".nb-tab-x")?.offsetWidth ?? 24) + 6;
    }
    tabGap.value = parseFloat(getComputedStyle(t).columnGap) || 0;
    tabRoom.value = wrap.clientWidth - (wrap.querySelector(".nb-tab-new")?.offsetWidth ?? 28) - 6;
    // a tab whose title is cut shows it whole when the mouse rests on it
    nextTick(() => { for (const b of t.querySelectorAll(".nb-tab-b")) { const c = b.firstElementChild ?? b; if (c.scrollWidth > c.clientWidth + 1) b.dataset.tip = b.textContent.trim(); else delete b.dataset.tip; } });
  }
  const tabShown = (i) => i >= tabWin.value.s && i < tabWin.value.s + tabWin.value.k;
  // ▾ coming or going changes the strip's width: keep the open tab in view
  // (the row shows whole tabs and never scrolls: a scroll left over would move every tab later, after the row had settled)
  const unscroll = () => { const t = document.querySelector(".nb-top .nb-tabs"); if (t && t.scrollLeft) t.scrollLeft = 0; };
  watch(tabsOver, () => nextTick(unscroll));
  function tabList(e) { openMenu(e, tabs.value.map((t) => ({ label: titleOf(noteById(t)), icon: t === win.nitem ? "check" : "opennotes", run: () => open(t) }))); }
  watch(() => [tabs.value.length, win.nitem, desk.value], () => nextTick(() => {
    // (R "it should adjust right away") the row is fitted now, in this frame, not a moment later
    tabsFit(); unscroll();
    const t = document.querySelector(".nb-top .nb-tabs"); if (!t) return;
    if (!tabsRo) { tabsRo = new ResizeObserver(() => tabsFit()); }
    tabsRo.disconnect(); tabsRo.observe(t.parentElement ?? t);
  }), { immediate: true });
  onUnmounted(() => tabsRo?.disconnect());

  return { tabsFit, tabSlot, slotOf, closeTab, openNotesOn, tabs, stepTab, recentCount, tabDrag, tabOver,
    tabDragStart, tabDragOver, tabDrop, bookCant, closeBook, rowIn, openIds, shutNote, shutAll, openRowMenu, tabMenu,
    tabsOver, tabShown, tabList };
}
