<script setup>
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch, TransitionGroup } from "vue";
import Icon from "../Icon.vue";
import WhyNote from "../WhyNote.vue";
import UpdateNotice from "../app/UpdateNotice.vue";
import { phone } from "../../core/device.js";
import { MOD } from "../../core/platform.js";
import { lazy } from "../../core/stale.js";
import { useDrawer } from "./useDrawer.js";
import { useBack } from "../../core/back.js";
import { askText } from "../../core/ask.js";
import { below, longPress, openMenu } from "../../core/menu.js";
import { ago } from "../../lib/when.js";
import { nameOf, snippet, textDir, hitText, markWords } from "../../lib/notebook.js";
import { toast } from "../../stores/notes.js";
import { setNoteHere, notebook, ensureNotebook, syncNotebook, noteById, editNote, unwritten, dropEmpty, addPicture, bookFile, isShut, lockOf, lockToOpen } from "../../stores/notebook.js";
import { animate, motionMs, EASE } from "../../core/motion.js";
import { ownChecker } from "../../core/spell.js";
import { noServer } from "../../core/server.js";
import { setPref } from "../../core/prefs.js";
import { ancestors } from "../../lib/folders.js";
import { effective } from "../../lib/settings.js";
import FolderSettings from "./FolderSettings.vue";
import NoteDetails from "./NoteDetails.vue";
import NoteSide from "./NoteSide.vue";
import OpenNotes from "./OpenNotes.vue";
import SaveShared from "./SaveShared.vue";
import OutsideBook from "./OutsideBook.vue";
import Palette from "./Palette.vue";
import FindBar from "./FindBar.vue";
import NoteRow from "./NoteRow.vue";
import NoteBlock from "./NoteBlock.vue";
import BookCover from "./BookCover.vue";
import { bookOf, bookShown, pickAccept } from "../../lib/books.js";
import { linked, openLinked, refreshFolder, forgetFile } from "../../core/linked.js";
import { vault } from "../../core/vault.js";
import { openLock, quoted, needKey } from "../../core/locks.js";
import { importFiles, pickFiles } from "../../core/importFiles.js";
import { arriving } from "../../core/arrive.js";
import { saveBookFile, hasFiles } from "./noteFiles.js";
import { useScreen } from "./useScreen.js";
import { useSizes } from "./useSizes.js";
import { usePanes } from "./usePanes.js";
import { useSwipeBack } from "./useSwipeBack.js";
import { useFolders } from "./useFolders.js";
import { useList } from "./useList.js";
import { useTree } from "./useTree.js";
import { useTags } from "./useTags.js";
import { useRename } from "./useRename.js";
import { usePull } from "./usePull.js";
import { useSearch } from "./useSearch.js";
import { useTabs } from "./useTabs.js";
import { useNoteBar } from "./useNoteBar.js";
import { useNewNote } from "./useNewNote.js";
import { usePages } from "./usePages.js";
import { useNoteActions } from "./useNoteActions.js";
import { useSelecting } from "./useSelecting.js";
import { useFolderActions } from "./useFolderActions.js";
import { useArrivals } from "./useArrivals.js";
import { usePrint } from "./usePrint.js";
import { useMdHelp } from "./useMdHelp.js";
import { useNoteInfo } from "./useNoteInfo.js";
import { useOutline } from "./useOutline.js";
import { useFind } from "./useFind.js";
import { useHeads } from "./useHeads.js";
import { useDrag } from "./useDrag.js";
import { useNoteMenu } from "./useNoteMenu.js";
import { useAppMenus } from "./useAppMenus.js";
import { usePalette } from "./usePalette.js";
import { useKeys } from "./useKeys.js";

// (R) the reader loads only when a book is opened (foliate-js, PDF.js)
const BookReader = defineAsyncComponent(() => import("./BookReader.vue"));
const AddBookFile = defineAsyncComponent(() => import("./AddBookFile.vue"));

// The notes: folders, the notes in the chosen one, and the open note (the panes: panes.css, the n- classes). Wide
// window: all three side by side; narrower: the folders step into a menu; a phone or a small window: one at a time,
// with Back.
// Where you are is kept on `win` (App.vue keeps it on this device): nbox (which notes), nitem (the open one), nlevel
// (0 folders, 1 notes, 2 note). nnew: start a new note (Ctrl+N, the desktop app's tray).
const loadEditor = lazy(() => import("./NoteEditor.vue"));
const NoteEditor = defineAsyncComponent(loadEditor);
// (R, decision 11) a Markdown note's editor, fetched with the rich one so the first Markdown note opens without a wait
const loadMd = lazy(() => import("./MdEditor.vue"));
const MdEditor = defineAsyncComponent(loadMd);
// (audit P-H2) the pages that open from the sidebar's foot or a note's menu are fetched after start (each brought in the
// editor's formats, so the whole editor came in the first load); by the time one is opened it's here
const loadFiles = lazy(() => import("./FileBrowser.vue")), loadTrash = lazy(() => import("./RecentlyDeleted.vue")), loadVersions = lazy(() => import("./VersionHistory.vue"));
const FileBrowser = defineAsyncComponent(loadFiles), RecentlyDeleted = defineAsyncComponent(loadTrash), VersionHistory = defineAsyncComponent(loadVersions);
// (audit P-L17) the very first editor a session makes is slow (the editor sets itself up once), which made the first
// note open a beat late. One empty, read-only editor is made off screen while nothing else is going on, then dropped.
const warmEd = ref(false);
// when you last pointed, typed or touched (the early fetching of pages waits for a quiet moment)
let lastInput = performance.now();
// (review) nothing on each move of a finger or the mouse: the mouse counts when it comes onto something new
const INPUTS = ["pointerdown", "pointerover", "keydown", "wheel", "touchstart"], onInput = (e) => (lastInput = e.timeStamp);
for (const t of INPUTS) addEventListener(t, onInput, { capture: true, passive: true });
onUnmounted(() => { for (const t of INPUTS) removeEventListener(t, onInput, true); });
const warmDone = () => requestAnimationFrame(() => (warmEd.value = false));
// solo: a note in a window of its own (its menu's "Open in a new window"): only that note, nothing around it.
const props = defineProps({ win: Object, solo: { type: String, default: null } });
const emit = defineEmits(["settings"]);
const win = props.win;
win.nbox ??= { kind: "all" };
win.nlevel ??= 1;
// Several notes open: tabs over the note (a computer), one beside it (split), and on a phone the notes opened lately.
win.tabs ??= [];
win.recent ??= [];
win.preview ??= null;

// The screen: how wide it is and what it shows (a phone's one pane, a computer's panes), which note is open, and its elements.
const screen = useScreen({ props, win });
const { width, root, nowAt, still, viewbarEl, readEl, hereEl, desk, lheadEl, overlay, drawer, float, view, note,
  tree, stack, lvl, browse, dir, listEl, navEl, sideBtn, topSideBtn, navScroll, titleEl, lheadLevel, searchEl,
  source, area, editor, viewing, setViewing, preview, picker, save, beside, hereTopIcon, hereNoEdit, pullBody } = screen;
let ro, tick;
onMounted(() => {
  ensureNotebook();
  loadMd().catch(() => {}); loadEditor().catch(() => {}).then(() => setTimeout(() => { warmEd.value = true; loadWhole(); }, 1200)); // fetched now, so the first note opens without a wait
  // through each async component's own loader, so once fetched it's drawn at once (with its opening motion), never a frame late
  // (review) one at a time, when the page is idle a few seconds after start, so their reading doesn't land in the middle of a
  // first slide or delete (at 1.5s it could hold a slide's start up by 30-80ms, much more on a slow phone)
  // (review) and only while you aren't doing anything: each page waits until the mouse, keys and fingers have been still for
  // 1.5s, so its reading never lands under a first click (on a slow computer a view switch clicked just then waited 0.4s
  // more). Pointing at a page's button, or opening a menu that has it, still fetches it at once
  const idle = (f) => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: 3000 }) : setTimeout(f, 200));
  const still = (f) => { const wait = 1500 - (performance.now() - lastInput); if (wait > 0) return setTimeout(() => still(f), wait + 30); idle(() => (performance.now() - lastInput < 1500 || navigator.scheduling?.isInputPending?.() ? still(f) : f())); };
  const warm = (list) => { const k = list.shift(); if (!k) return; still(() => fetchPage(k).then(() => warm(list))); };
  // (counted from when the notes show: the first moments after that are when a first click comes)
  const shown = () => !notebook.loaded || (notebook.firstPull && !list.value.length && !subList.value.length);
  const begin = () => { lastInput = Math.max(lastInput, performance.now()); warm(["trash", "files", "versions"]); };
  if (!shown()) setTimeout(begin, 0); else { const stop = watch(shown, (w) => { if (!w) { stop(); begin(); } }); }
  if (notebook.loaded) syncNotebook();
  ro = new ResizeObserver(([e]) => { if (e.contentRect.width) width.value = e.contentRect.width; });
  ro.observe(root.value);
  tick = setInterval(() => (nowAt.value = Date.now()), 60_000);
});
onUnmounted(() => { ro?.disconnect(); clearInterval(tick); if (win.nitem) dropEmpty(win.nitem); });

// How wide the folders and the list are on a computer: dragged, by key, and kept on this device.
const sizes = useSizes({ screen });
const { listW, navW, listStyle, navSizeStart, navSizeMove, navSizeEnd, navSizeKey, navSizeReset, fullName, sizeStart,
  sizeMove, sizeEnd, sizeKey, sizeReset } = sizes;

// The sidebar sliding in and out, and the switch between Tree, Panels and Explorer.
const panes = usePanes({ screen, sizes, tabsFit: () => tabsFit(), win });
const { sideHidden, gliding, sideSlide, switchView, slideSide, toggleSide, slim, viewShown } = panes;
// a link to another note (a [[link]] from Obsidian): it opens here
const openNoteLink = (e) => { if (noteById(e.detail)) open(e.detail); else toast("That note isn't here any more", { level: "warn" }); };
addEventListener("notes:open-note", openNoteLink);
// (review) a #tag tapped in a note: that tag's notes (on a phone, the list comes back into view)
const openTagLink = (e) => showTag(e.detail);
addEventListener("notes:open-tag", openTagLink);
onUnmounted(() => removeEventListener("notes:open-tag", openTagLink));
onUnmounted(() => removeEventListener("notes:open-note", openNoteLink));
// A note opened beside the list comes in from just below, once: only when another note is opened, never on a save,
// a view switch or the sidebar showing or hiding (the note stays where it is; only its pane changes size).
watch(() => desk.value && note.value?.id, async (id, was) => {
  if (!id || id === was || was) return; // (one note to another: swapped, no motion)
  await nextTick();
  const page = root.value?.querySelector(".n-read:not(.nb-side) .nb-page");
  if (page && !still()) animate(page, [{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: EASE.out });
});
// (R2) What shows on a computer, by view: Tree, one sidebar (the tree); Panels, two (folders, then their notes);
// Explorer, one (the folders and notes as tiles, filling the room until a note is opened beside them). Hidden, the
// whole sidebar goes. Search results always show beside it.
const hideSide = computed(() => desk.value && !overlay.value && sideHidden.value);
// (the list keeps its rows while the sidebar is only hidden: it comes back as it went, nothing drawn again)
// (review) not while only the sidebar slides: drawing a list that isn't shown (Tree) cost a long frame in mid-slide
const listLive = computed(() => !desk.value || shows(1) || (gliding.value && !sideSlide.value) || (hideSide.value && !tree.value));
const shows = (lv) => (props.solo ? lv === 2 : stack.value ? (lv === 0 ? drawer.value : lvl.value === lv || (lv === 1 && peeking.value && lvl.value === 2))
  : lv === 0 ? (overlay.value ? drawer.value : !hideSide.value && !browse.value)
  : lv === 1 ? (overlay.value ? true : !tree.value && !hideSide.value)
  : true);
watch(() => win.nlevel, (n, o) => (dir.value = n > o ? "fwd" : "back"));

// A phone: swiping an open note away to go back to the list, and how the two pages and their bars follow.
const swipe = useSwipeBack({ screen, win });
const { peeking, pushMs, push, peekHold, barHold, groundTop, groundGone, barGo, barGone, peekStart, peekMove,
  peekEnd, peekOn } = swipe;
const paneClass = (lv) => stack.value && lv > 0 && { "m-push-top": lvl.value === lv, "m-push-under": lvl.value === lv + 1 };
watch(overlay, (on) => { if (!on) drawer.value = false; });
// (in the tree, opening a folder only opens it there: the sidebar stays until a note is picked)
let keepDrawer = false;
watch(() => [lvl.value, win.nbox], () => { if (keepDrawer) { keepDrawer = false; return; } drawer.value = false; });
useBack(() => drawer.value, () => { drawer.value = false; });
watch(drawer, async (on) => {
  await nextTick();
  if (on) navEl.value?.querySelector(".n-box[aria-current], .n-box")?.focus({ preventScroll: true });
  else if (overlay.value && navEl.value?.contains(document.activeElement)) (stack.value ? sideBtn : topSideBtn).value?.focus({ preventScroll: true });
});
// The sidebar's slide, drag and flick: useDrawer.js
const { swipeStart, swipeMove, swipeEnd, quietLeave, scrimEl, drawerDim, drawerMoving, drawerHooks } = useDrawer({ drawer, navEl, root, stack, overlay });

// The folders: in their order, inside each other, which one is open, which are folded or locked.
const folderList = useFolders({ screen, win });
const { folderShut, tagBox, inFolder, pinnedBox, everyBox, folderName, chainUp, closed, subsOf, folders, folderLock,
  folderOf, canHold, pathName, parentOf, folderPath, firstLinked, colorOf, lockedHere } = folderList;
// Kept on this device or not: the note's own choice, else its folder's, else the account's (Settings, Notes)
const offlineOf = (n) => effective("offline", { note: n, folder: n.folder, folders: notebook.folders, account: notebook.settings });
const boxName = computed(() => folderName(inFolder.value) ?? (tagBox.value ? `#${tagBox.value}` : pinnedBox.value ? "Pinned" : everyBox.value ? "All notes" : browse.value && !stack.value ? whereName.value : "All notes"));
// (D-9) one place lit in the sidebar at a time: All notes isn't, while Files is open or a note is lit in the tree
const allLit = computed(() => !inFolder.value && !pinnedBox.value && !tagBox.value && !browsing.value && !(tree.value && note.value));
// the path along the top of the browser: Notes › Work › Clients
const crumbs = computed(() => [{ id: null, name: "Notes" }, ...chainUp(inFolder.value).map((id) => ({ id, name: folderName(id) }))]);

// The list of notes: what's in it, searched and sorted, in groups and pages, and how its rows come and go.
const noteList = useList({ screen, panes, folderList, win, drawerMoving, listLive, offlineOf });
const { list, subList, all, shut, sortBy, sortDir, titleOf, q, sortLabel, dirWords, marks, visible, pinnedCount,
  rowMotion, tileFolders, tileLinked, xTop, countIn, navRows, boxKey, listIn, fdir, pinLeave, listEmpty, sealedCount,
  qScope, qHere, qFind, moreEl, rowsRamping, tilesShown, tilesMore, noteRows, blocksShown, moreRows, summary,
  quickLeave, quickEnter, rowsQuick, skipListIn } = noteList;

// The sidebar's tree, and how a folder or a tag in the sidebar opens and closes.
const sideTree = useTree({ screen, folderList, noteList });
const { toggleOpen, treeToggle, treeOpen, TREE, treeQuick, treeRows, treePage, treeShown, treeMore } = sideTree;

// Tags: the sidebar's list of them, and showing, renaming and removing one.
const tagList = useTags({ screen, panes, folderList, noteList, sideTree, pick, win, goTop });
const { showTag, tagTop, tagsHidden, tagToggle, toggleTags, tagRows, tagNotes, tagOn, tagClick, tagMenu } = tagList;
async function pick(id) {
  const tag = typeof id === "string" && id.startsWith("tag:");
  if (!tag && id && id !== "pinned" && folderShut(id) && !(await openLock(folderLock(id), quoted(folderName(id))))) return;
  // (audit L-6) picked in a phone's sidebar: the new list is built and drawn under the sidebar first, then the sidebar
  // slides away over a list that's ready (no list building in the slide's frames, and no list fade the slide would hide)
  const fromDrawer = stack.value && overlay.value && drawer.value;
  if (fromDrawer) { keepDrawer = true; skipListIn(true); drawerMoving.value = true; }
  if (tag) { win.nbox = { kind: "tag", tag: id.slice(4) }; q.value = ""; win.nlevel = 1; }
  else {
    win.nbox = id === "pinned" ? { kind: "pinned" } : id === "every" ? { kind: "every" } : id ? { kind: "folder", id } : { kind: "all" }; q.value = ""; win.nlevel = 1; if (id && id !== "pinned") for (const a of ancestors(folders.value, id)) if (closed.value.has(a)) toggleOpen(a);
    if (id && id !== "pinned" && folderOf(id)?.link) refreshFolder(id);
  }
  if (fromDrawer) { await nextTick(); requestAnimationFrame(() => requestAnimationFrame(() => { keepDrawer = false; skipListIn(false); drawer.value = false; })); }
}
// locked again (Notes was away): a locked folder that's open goes back to All notes, a locked note closes
// (the folder that's open got its password on another device: it isn't empty, it's locked)
const shutHere = computed(() => !!inFolder.value && !q.value.trim() && folderShut(inFolder.value));
const onRelock = () => { if (inFolder.value && folderShut(inFolder.value)) win.nbox = { kind: "all" }; };
addEventListener("notes:relock", onRelock);
onUnmounted(() => removeEventListener("notes:relock", onRelock));

// Renaming a folder or a note in place, over its name.
const rename = useRename({ screen, folderList, noteList, win });
const { startRename, renaming, renameEl, canRenameHere, endRename } = rename;
// Back: up a level; in the browser, up a folder too
// (M-36) on a phone, Back in a folder goes to the folder it's in, and from a top folder to All notes; only Back on
// All notes leaves the app
// (audit N-3) Pinned, a #tag and the tiles' All notes are places too: Back goes from them to the top (All notes), as it
// goes up from a folder; before, Back there left the app on a phone and did nothing on a computer
const sideBox = () => ["pinned", "tag", "every"].includes(win.nbox.kind);
const upFolder = () => (lvl.value === 1 && (browse.value || stack.value) && (inFolder.value || sideBox()) ? inFolder.value ?? win.nbox.kind : null);
useBack(() => (stack.value || upFolder()) && (lvl.value > (browse.value || stack.value ? 1 : 0) || upFolder()) && `${lvl.value}:${inFolder.value ?? win.nbox.kind}`,
  () => { if (lvl.value === 1 && upFolder()) { dir.value = "back"; pick(inFolder.value ? parentOf(inFolder.value) : null); } else win.nlevel = Math.max(browse.value || stack.value ? 1 : 0, lvl.value - 1); });
// a phone: another folder, or Pinned, or All notes, starts at its top (it kept the last one's scroll)
watch(() => JSON.stringify(win.nbox), () => { if (stack.value && listEl.value) nextTick(() => { if (listEl.value) listEl.value.scrollTop = 0; }); });

// (review) the search panel: it comes in only once its first frame is drawn (that frame can be slow: the results),
// so none of the opening is lost; it leaves quickly, easing out (never easing in)
const SP_EASE = "cubic-bezier(.23,1,.32,1)";
function spanelIn(el, done) {
  const pan = el.querySelector(".nb-spanel");
  if (still() || !pan) return done();
  const a = pan.animate([{ opacity: 0, transform: "scale(.96)" }, { opacity: 1, transform: "none" }], { duration: motionMs(180), easing: SP_EASE, fill: "backwards" });
  // (audit C-9) the dim behind it comes and goes with it
  const bg = getComputedStyle(el).backgroundColor, s = el.animate([{ backgroundColor: "rgba(0, 0, 0, 0)" }, { backgroundColor: bg }], { duration: motionMs(180), easing: EASE.out, fill: "backwards" });
  a.pause(); s.pause();
  requestAnimationFrame(() => requestAnimationFrame(() => { a.play(); s.play(); }));
  a.finished.then(done, done);
}
function spanelOut(el, done) {
  const pan = el.querySelector(".nb-spanel");
  if (still() || !pan) return done();
  el.animate([{ backgroundColor: getComputedStyle(el).backgroundColor }, { backgroundColor: "rgba(0, 0, 0, 0)" }], { duration: motionMs(130), easing: EASE.out, fill: "forwards" });
  pan.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.97)" }], { duration: motionMs(130), easing: SP_EASE, fill: "forwards" }).finished.then(done, done);
}

// A phone's list and note under a finger: pulled down to get the newest, the + that steps aside, a tap on the bar.
const pullDown = usePull({ screen });
const { holdPull, pull, fabAway, pullStart, pullMove, pullEase, pullEnd, pullStyle, bodyShift, noteShift } = pullDown;

// Searching: a phone's search row over the list, and a computer's search panel over the window.
const search = useSearch({ screen, folderList, noteList, tagList, win, open, goTo, pick });
const { openDq, searching, toggleSearch, psIn, psOut, dq, dqOpen, dqAt, topSearchEl, dqShow, dqBtn, dqFrom, closeDq,
  dqRows, dqNotes, dqPick, dqKey } = search;
const setOffline = (n, v) => setNoteHere(n, "offline", v); // this device's own (core/deviceSets.js)
// Opening a note: in its tab if it has one; else in the tab that's showing (or a new tab, asked for or Ctrl+click).
async function open(id, opts = {}) {
  const n = noteById(id);
  if (n?.sealed && (n.enc === 1 || n.rest) && !(await needKey())) return;
  if (n && isShut(n) && !(await openLock(lockToOpen(n), "this note"))) return;
  openNow(id, opts);
}
// (R) a computer's preview tab, as in VS Code: a single click on a note in the list (the tree, the tiles) opens it in
// one tab that the next single click reuses, its title in italics and its tab an outline; a click in the note, writing in
// it, a double click on it in the list or on its tab makes it a tab of its own. Every other way of opening (a double
// click, Ctrl+click, a search result, a link, a new note) gives the note its own tab. Kept on `win`, so it's still a
// preview after a restart. The blank note Notes opens on is one too: untouched, it gives way to whatever is opened next
const previewTab = computed({ get: () => win.preview, set: (id) => { win.preview = id; } });
function openNow(id, { tab = false, preview = false } = {}) {
  if (desk.value) { browsing.value = false; trashOpen.value = false; } // (review) the note shows, also the one already open
  if (nextInTab) { tab = true; nextInTab = false; preview = false; }
  if (noteById(id)?.link) openLinked(id);
  if (win.nitem && win.nitem !== id && !win.tabs.includes(win.nitem)) dropEmpty(win.nitem);
  if (!stack.value && !props.solo) {
    const tabs = win.tabs.filter((t) => noteById(t));
    if (previewTab.value && !tabs.includes(previewTab.value)) previewTab.value = null;
    const was = previewTab.value, blank = was !== id && unwritten(noteById(was));
    if (tabs.includes(id)) {
      if (tab && was === id) previewTab.value = null;
      if (blank) { tabs.splice(tabs.indexOf(was), 1); dropEmpty(was); previewTab.value = null; }
    } else if (was && desk.value && (preview || blank)) {
      // the preview tab shows this note instead: same place in the row, same key (its label changes in the same frame)
      const at = tabs.indexOf(was); dropEmpty(was); tabSlot.set(id, slotOf(was)); tabs.splice(at, 1, id); previewTab.value = preview ? id : null;
    } else {
      // (a note shown in the preview tab before: that tab has its key now, so this one gets its own)
      if (tabs.some((t) => slotOf(t) === slotOf(id))) tabSlot.set(id, crypto.randomUUID());
      const at = tabs.indexOf(win.nitem);
      tabs.splice(at < 0 ? tabs.length : at + 1, 0, id);
      if (preview && desk.value) previewTab.value = id;
    }
    win.tabs = tabs;
  }
  win.recent = [id, ...win.recent.filter((x) => x !== id && noteById(x))].slice(0, 12);
  win.nitem = id;
  win.nlevel = 2;
}
// (a linked note that shows without being opened, as the one that was open when Notes closed, is read from its file too)
const unread = computed(() => { const n = note.value; return n?.link && n.thin && !linked.state[n.id] && !isShut(n) && (!stack.value || lvl.value === 2) ? n.id : null; });
watch(unread, (id) => { if (id) openLinked(id); }, { immediate: true });

// The open notes: a computer's tabs (their order, widths and moves), and a phone's list of notes opened lately.
const openTabs = useTabs({ screen, noteList, win, open });
const { tabsFit, tabSlot, slotOf, closeTab, openNotesOn, tabs, recentCount, tabDrag, tabOver, tabDragStart,
  tabDragOver, tabDrop, bookCant, closeBook, rowIn, openIds, shutNote, shutAll, openRowMenu, tabMenu, tabsOver,
  tabShown, tabList } = openTabs;
let nextInTab = false;
function newTabNote() { nextInTab = true; Promise.resolve(add()).finally(() => { nextInTab = false; }); }
const itemClick = (e, id) => { if (selecting.value) return selToggle(id); const own = e.ctrlKey || e.metaKey || e.button === 1; return open(id, { tab: own, preview: !own && desk.value }); };
// (R) a double click on a note in the list opens it fully, in a tab of its own
const itemFull = (id) => { if (!selecting.value && desk.value) open(id, { tab: true }); };
function keepTab(id) { if (previewTab.value === id) previewTab.value = null; }
// (R) a click in the note, or writing in it, makes its preview tab a tab of its own (a blank note: only writing does)
const noteUsed = () => { if (!unwritten(note.value)) keepTab(win.nitem); };
// and so does a change made from the bar or a menu
watch(() => [previewTab.value, previewTab.value && noteById(previewTab.value)?.at], ([id, at], [was, wasAt] = /** @type {any} */ ([])) => { if (id && id === was && wasAt && at !== wasAt) previewTab.value = null; });
// what a row of the list asks of the page (one object, so a row's props stay the same between draws: NoteRow.vue)
const rowFx = { click: (e, id) => itemClick(e, id), full: (id) => itemFull(id), tab: (id) => open(id, { tab: true }), menu: (e, n) => noteMenu(e, noteById(n.id) ?? n), drag: (e, n) => noteDrag(e, n),
  title: (n) => titleOf(n), shut: (n) => shut(n), path: (id) => pathName(id), marks: (n) => marks(n),
  // (audit P-M1) a phone: swipe a row right to pin or unpin it, left to delete it (with Undo)
  pin: (n) => editNote(n.id, { pinned: !n.pinned }, { touch: false }), del: (n) => remove(noteById(n.id) ?? n),
  picked: (n) => selecting.value && sel.value.has(n.id), selecting: () => selecting.value };
// beside: a second note next to the open one, where there's room
win.split ??= null;
function openBeside(id) { if (!win.nitem || win.nitem === id) open(id); else win.split = id; }
function swapBeside() { const was = win.nitem; open(win.split); win.split = was; }
// a window of its own: the desktop app opens one; a browser, a new tab with only that note
function openWindow(id) {
  if (window.notesApp?.noteWindow) window.notesApp.noteWindow(id);
  else window.open(`${location.pathname}#note=${id}`, "_blank", "noopener");
}

// A phone's note bar: which buttons fit on it, by the screen's width.
const noteBar = useNoteBar({ screen });
const { barFold, fitBar } = noteBar;

watch(() => [lvl.value, win.nitem], ([l], [was, id]) => { if (stack.value && was === 2 && l < 2 && id) dropEmpty(id); });
watch(() => win.nitem, () => { source.value = false; }, { flush: "sync" });

// A new note: from a button, a template, today's, or the blank one Notes opens on; and what's typed before it's there.
const newNotes = useNewNote({ screen, swipe, folderList, noteList, sideTree, openTabs, pick, win, open, props, keepTab });
const { add, templateItems, openToday, titleKey, onTitle, onReady } = newNotes;
// the top step's own menu: go to all notes, or give the server a nickname
async function nickHere() {
  const name = await askText("Nickname for this server", "Shown first along the top bar on this device.", "Save", { value: notebook.prefs?.nick || "", placeholder: "Home server" });
  if (name?.trim()) setPref("nick", name.trim().slice(0, 40));
}
// The path along the top bar (R: "clicking the server always goes to the top level"): the server's name goes to the top,
// in every view: all notes beside the folders, the top level in the explorer, and in the tree every folder closed and the
// tree at its top. A folder's step shows that folder: its notes, its tiles, or in the tree, opened and shown.
const flashed = ref(null);
function goTop() {
  pick(null);
  if (tree.value) {
    treeOpen.value = new Set(); localStorage.setItem(TREE, "[]");
    if (overlay.value) drawer.value = true; else if (sideHidden.value) slideSide();
    nextTick(() => navScroll.value?.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  }
}
async function goTo(id) {
  if (!tree.value || !folderOf(id)) return pick(id);
  for (const x of folderPath(id)) treeToggle(x.id, true);
  if (overlay.value) drawer.value = true; else if (sideHidden.value) slideSide();
  await nextTick();
  const row = navEl.value?.querySelector(`.nb-trow[data-fid="${CSS.escape(id)}"]`);
  row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  flashed.value = id; setTimeout(() => { if (flashed.value === id) flashed.value = null; }, 900);
}
const topMenu = (e) => openMenu(e, [
  { label: tree.value ? "Go to the top" : browse.value ? "Go to the top level" : "All notes", icon: "inbox", run: goTop },
  !noServer() && { label: "Nickname this server…", icon: "edit", run: nickHere },
].filter(Boolean), { at: e.currentTarget.getBoundingClientRect() });
// (R) every way to make a note agrees: "New note" makes this device's default kind (Settings, or the folder's own),
// and next to it the other kind is named: "New Markdown note" (or "New rich note" where Markdown is the default)
const kindIn = (folder) => effective("type", { folder: folder ?? null, folders: notebook.folders, account: notebook.settings }).value;
const otherKind = (folder) => (kindIn(folder) === "plain" ? { type: "rich", label: "New rich note", icon: "bold" } : { type: "plain", label: "New Markdown note", icon: "code" });
const newItems = (folder, here = "") => { const o = otherKind(folder); return [{ label: `New note${here}`, icon: "noteplus", run: () => add(null, folder) }, { label: `${o.label}${here}`, icon: o.icon, run: () => add(o.type, folder) }]; };
const kinds = (e) => openMenu(e, [
  ...newItems(null),
  { label: "From a template", icon: "template", items: templateItems() },
  { label: "Today's note", icon: "calendar", hint: desk.value ? `${MOD}+Shift+D` : undefined, run: () => openToday() },
  "-",
  { label: browse.value && inFolder.value && canHold(inFolder.value) ? "New folder here…" : "New folder…", icon: "folderplus", run: () => newFolder() },
  "-",
  { label: "Import files or books…", icon: "import", run: () => openFiles(inFolder.value) },
  { label: "Browse files…", icon: "linkfile", run: () => showFiles() },
], below(e));
// Files from this device as new notes, in this folder (its own menu, the open folder's, files dropped on its row or its
// list), or with no folder open in "Imported" (core/arrive.js). A copy: the files stay as they are
async function bringIn(files, folder) {
  const to = files.length ? await arriving("import", folder) : null;
  const ids = to ? await importFiles(files, { folder: to }) : [];
  if (ids.length) open(ids[0]);
}
async function openFiles(folder = null) {
  const { ACCEPT } = await import("../../lib/docFiles.js");
  bringIn(await pickFiles(pickAccept(ACCEPT)), folder);
}

// The pages over the list: Files, Recently deleted, Version history.
const pages = usePages({ folderList, FileBrowser, RecentlyDeleted, VersionHistory });
const { fetchPage, browsing, trashOpen, showFiles, versionsOf, filesFor, pageReady } = pages;

// What can be done with a note: copied, shared, made another kind, moved, unlinked, deleted.
const noteActions = useNoteActions({ screen, folderList, noteList, openTabs, openNow, win, pick, open });
const { whereName, remove, copyNote, sourceText, copiedId } = noteActions;

// Choosing several notes in the list, to pin, move or delete them together.
const selection = useSelecting({ noteList, noteActions });
const { selecting, selToggle, sel, selDone, selPin, selMove, selKill, selDelete } = selection;

// What can be done with a folder: made, moved, flattened, deleted, and its menus.
const folderActions = useFolderActions({ screen, folderList, noteList, rename, newNotes, pages, noteActions, pick, win, newItems });
const { newFolder, editing, folderMenu, explorerMenu } = folderActions;

// What comes from outside Notes: shared things, opened files, the widget and shortcuts, one after the other.
const { shared, sharedDone, sharedSaved, outside, outs, outName, showOut, closeOut, outsideSaving, outsideFolders,
  afterShared, saveOutside } = useArrivals({ screen, noteList, newNotes, pages, win, props, open });
// on a computer it's a place in the window: going to a folder or a note leaves it
// (review) and Recently deleted, now in the note's place too, makes way the same: a note opened from the list shows
watch(() => [win.nbox, win.nitem, view.value], () => { if (desk.value) { browsing.value = false; trashOpen.value = false; } });
// typing a search shows the notes it finds, so Files makes way for them (R: "search isn't working" on the Files page)
watch(() => q.value.trim(), (v) => { if (v) browsing.value = false; });

// Printing the open note, or saving it as a PDF.
const print = usePrint({ screen, noteActions, win, open });
const { loadWhole } = print;
watch(() => win.nnew, (v) => { if (v) { win.nnew = false; add(); } }, { immediate: true });
// (audit E-6) a box ticked in a Markdown note's preview: its "[ ]" / "[x]" in the text, and nothing else, changes (lines
// inside a fenced code block aren't boxes)
function mdTick(k, checked, id) {
  const n = noteById(id); if (!n || n.type !== "plain" || n.readonly) return;
  let i = 0, fence = null;
  const lines = n.body.split("\n").map((l) => {
    const f = /^\s*(`{3,}|~{3,})/.exec(l); if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; return l; }
    if (fence) return l;
    // (review 2) k counts the boxes that were in the other state (the preview's order within each state is the text's)
    return l.replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/, (m, a, c, b) => ((c !== " ") === !checked && i++ === k ? `${a}${checked ? "x" : " "}${b}` : m));
  });
  editNote(id, { body: lines.join("\n") });
}

// Writing Markdown: the spelling's red lines and corrections, and [[ for a link to another note.
const mdHelp = useMdHelp({ screen, folderList, search, openTabs, pages, win });
const { mdText, mdPop, mdSoon, mdTap, mdUse, mdAdd, mdIgnore, mdLink, mdLinkLook, mdLinkUse, mdLinkKey, mdLinkBlur } = mdHelp;
const vFocus = { mounted: (el) => el.focus({ preventScroll: true }) };

// About the open note: its details beside it or in a window, and whether it's saved.
const noteInfo = useNoteInfo({ screen, panes, folderList, noteList, noteActions, win, offlineOf });
const { setDetailsPanel, detailsPanel, noteStateKey, detailsPop, detailsOf, detBox, detSwipe, popNote, detsIn,
  detsOut, state, saveSay, blankNote, LINKSTATE } = noteInfo;
// (on the phone the file's state stands under the folder's name; a book that has none to say keeps its own line)
const lineOfFile = (n) => !!n.link && (n.type !== "book" || ["reading", "failed", "away"].includes(linked.state[n.id]));

// The outline, like Google Docs: the open note's headings beside it, and where you are in them.
const outline = useOutline({ screen, panes, noteList });
const { heads, outlineRoom, setOutline, outlineOn, outlineMenu, showOutline, outAt, goHead, trackHead, olIn, olOut } = outline;

// Find and replace in the open note (FindBar.vue).
const find = useFind({ screen, noteList, openTabs, noteBar, outline, win });
const { openFind, findOpen, closeFind, findReplacing, findStart, findBar, findBtn, findInfo, canReplace, phoneBook,
  bookChrome, bookSize, liveBooks, setBookEl, bookEl, findFromHere, onFind, onFindStep, onReplace, onFindUndo } = find;

// Pictures in a Markdown note: put in the text where the cursor is.
async function insertPictures(files) {
  for (const f of [...files].filter((x) => x.type.startsWith("image/"))) {
    const id = note.value?.id, src = await addPicture(f), el = area.value;
    if (!src || !el || note.value?.id !== id) continue;
    const at = el.selectionStart, md = `![${(f.name || "Picture").replace(/\.[^.]+$/, "").replace(/[[\]()\\]/g, " ").trim()}](${src})`;
    el.focus(); el.replace(at, el.selectionEnd, md);
  }
}
const hasPictures = (d) => [...(d?.files ?? [])].some((f) => f.type.startsWith("image/"));
function onPaste(e) { if (hasPictures(e.clipboardData) && !e.clipboardData.getData("text/plain")) { e.preventDefault(); insertPictures(e.clipboardData.files); } }
function onDrop(e) { if (hasPictures(e.dataTransfer)) { e.preventDefault(); insertPictures(e.dataTransfer.files); } }

// Where you are, along the top: the path and the list's name, and what gives way when there isn't room.
const { bookLine, hereEdited, here, hereShown, countText, xPathEl, xPath, xPathMenu } = useHeads({ screen, panes, folderList, noteList, noteActions, shutHere, boxName, pick });
// one click opens a closed folder and closes an open one, selected or not (and selects it either way)
async function treePick(f) {
  const open = treeOpen.value.has(f.id) && !folderShut(f.id); // as the row shows it now (a locked folder shows closed)
  keepDrawer = drawer.value;
  await pick(f.id);
  keepDrawer = false;
  if (inFolder.value !== f.id) return; // (locked, and not opened)
  treeToggle(f.id, !open);
}
// the open note's folders stay open in the tree, so it can be seen there
watch(() => tree.value && note.value?.folder, (id) => { if (id) for (const x of folderPath(id)) if (!treeOpen.value.has(x.id)) treeToggle(x.id, true); }, { immediate: true });

// Dragging a note, a folder or files onto a folder.
const { noteDrag, rowCls, dropping, onListDrop, dropAt, dropPlace, dropProps, noteDrop, dropCls, dragProps } = useDrag({ screen, folderList, noteList, sideTree, noteActions, folderActions, bringIn });
// A double click on empty space makes something new there: a folder in the sidebar, a note in the list.
const BLANK_SKIP = "button, a, input, textarea, select, label, [role=button], .n-src, .nb-tnote, .n-item, .nb-tile, .upd, .nb-navend";
function navDbl(e) { if (desk.value && !e.target.closest(BLANK_SKIP)) { drawer.value = false; newFolder(null); } }
function listDbl(e) { if (desk.value && !e.target.closest(BLANK_SKIP)) add(null, inFolder.value); }
// (R) All notes in the Tree: switch to Panels, with all your notes beside the folders
function allNotesRow() { if (tree.value) { switchView("panel"); nextTick(() => pick(null)); } else pick(null); }
const VIEWS = [["tree", "list", "Tree: folders with their notes, in one column"], ["panel", "sidebar", "Panels: folders, then their notes beside them"], ["browse", "grid", "Explorer: folders and notes as tiles, one folder at a time"]];
// No note open: a few notes to go back to
const lately = computed(() => [...visible.value].filter((n) => !shut(n)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, 5));
const refreshing = computed(() => pull.value.held);

// All actions (Ctrl+P).
const commands = usePalette({ screen, panes, noteList, pullDown, search, newNotes, pages, noteActions, folderActions, noteInfo,
  outline, find, kindIn, emit });
const { palette, palCommands, palRun } = commands;

// A note's menu: its ⋮, a right-click or a long press on it.
const noteMenus = useNoteMenu({ screen, folderList, noteList, rename, noteBar, pages, noteActions, selection, folderActions, print,
  noteInfo, outline, find, win, setOffline, props, open, openBeside, openWindow });
const { noteMenu } = noteMenus;

// The app's own menus: the list's, the theme's, and the right-click and long press on everything without one of its own.
const { themeIcon, themeMenu, pickMenu, listMenu, sortMenu } = useAppMenus({ screen, panes, folderList, noteList, rename, search, newNotes, pages, folderActions, mdHelp, outline,
  noteMenus, commands, pick, newItems, openFiles, emit });

// The keyboard shortcuts.
const { xUp } = useKeys({ screen, panes, folderList, noteList, search, openTabs, newNotes, noteActions, noteInfo, outline, find,
  commands, sideBox, pick, win, props, newTabNote, shows });
onMounted(() => watch(() => [width.value, win.nitem, lvl.value, recentCount.value, heads.value.length, viewing.value, note.value?.at, note.value?.folder, noteStateKey.value, nowAt.value, note.value ? shut(note.value) : false], () => { if (stack.value) fitBar(); }, { immediate: true }));
</script>

<template>
  <div ref="root" class="panes nb" :class="{ 'nb-anim': gliding, peek: peeking || peekHold, 'bar-hold': barHold > 0, 'list-in': listIn, stack, 'm-push': stack, 'is-phone': phone, desk, float, tree, 'side-off': desk && !shows(0), reading: !!note, browse, solo: !!solo, split: !!beside }" :style="listStyle" tabindex="-1">
    <!-- a computer: one bar across the top, which is also the window's title bar (its buttons sit at its end) -->
    <h1 class="sr-only">Notes</h1>
    <span class="sr-only" role="status" aria-live="polite">{{ saveSay }}</span>
    <button v-if="desk" ref="topSideBtn" class="ib nb-top-side" :aria-label="shows(0) ? 'Hide the sidebar' : 'Show the sidebar'" :aria-expanded="shows(0)" :data-tip="`Sidebar · ${MOD}+\\`" @click="toggleSide"><Icon name="sidebar" :size="20" /></button>
    <div v-if="desk" id="nb-notebar" class="nb-notebar"></div>
    <header v-if="desk" class="nb-top" :class="{ many: tabs.length >= 3 }">
      <!-- (R) a hole in the window's drag area where the sidebar button lies over this bar: the window's drag regions are
           read in page order, so a control that comes before this bar can't take a click from it; this comes after -->
      <span class="nb-top-hole" aria-hidden="true" />
      <!-- (R) a computer: every open note is a tab, on the top row (one tab too). To a screen reader it's a list: each has
           a Close button beside it, which a list of tabs can't hold -->
      <div class="nb-tabwrap" @pointerenter="rowIn(true)" @pointerleave="rowIn(false)">
      <Transition name="nb-strip"><TransitionGroup v-if="(tabs.length || outs.length) && desk && !solo" tag="div" name="nb-tab" class="nb-tabs" role="list" aria-label="Open notes">
        <div v-for="(t, ti) in tabs" :key="slotOf(t)" :data-tab="t" role="listitem" class="nb-tab" :class="{ 'tab-off': !tabShown(ti), preview: t === previewTab, on: t === win.nitem && !outside, dragging: tabDrag === t, 'drop-before': tabOver?.id === t && tabOver.before, 'drop-after': tabOver?.id === t && !tabOver.before }" draggable="true"
             @dragstart="tabDragStart($event, t)" @dragover="tabDragOver($event, t)" @drop="tabDrop($event, t)" @dragend="tabDrag = null; tabOver = null"
             @auxclick.prevent="$event.button === 1 && closeTab(t)" @contextmenu="tabMenu($event, t)">
          <button class="nb-tab-b" :aria-current="t === win.nitem && !outside ? 'true' : undefined" :aria-description="t === previewTab ? 'Preview: the next note you click shows here. Click in the note to keep it' : undefined" @click="outside = null; open(t)" @dblclick="keepTab(t)"><bdi>{{ titleOf(noteById(t)) }}</bdi></button>
          <button class="ib nb-tab-x" :aria-label="`Close ${titleOf(noteById(t))}`" data-tip="Close" @click="closeTab(t)"><Icon name="close" :size="13" /></button>
        </div>
        <!-- (review) books opened from outside: their own tabs, marked as not in Notes yet -->
        <div v-for="o in outs" :key="o.id" :data-tab="o.id" role="listitem" class="nb-tab nb-tab-out" :class="{ on: outside?.id === o.id }" @auxclick.prevent="$event.button === 1 && closeOut(o)">
          <button class="nb-tab-b" :aria-current="outside?.id === o.id ? 'true' : undefined" :data-tip="`${outName(o)} · not in Notes yet`" @click="showOut(o)"><Icon name="book" :size="13" /><bdi>{{ outName(o) }}</bdi></button>
          <button class="ib nb-tab-x" :aria-label="`Close ${outName(o)}`" data-tip="Close" @click="closeOut(o)"><Icon name="close" :size="13" /></button>
        </div>
      </TransitionGroup></Transition>
        <!-- (review) + and ▾ sit outside the strip that scrolls, so they stay in view however many tabs there are -->
        <button v-if="tabs.length && desk && !solo" class="ib nb-tab-new" aria-label="New note in a new tab" :data-tip="`New note in a new tab · ${MOD}+T`" @click="newTabNote"><Icon name="noteplus" :size="15" /></button>
        <button v-if="tabsOver" class="ib nb-tab-list" :aria-label="`All open notes (${tabs.length})`" data-tip="All open notes" aria-haspopup="menu" @click="tabList"><Icon name="chevron" :size="15" class="nb-down" /></button>
      </div>
      <div class="nb-topfind">
        <button ref="dqBtn" class="ib nb-top-searchbtn" :class="{ on: dqShow }" aria-label="Search notes, folders and tags" aria-haspopup="dialog" :aria-expanded="dqShow" :data-tip="`Search notes, folders and tags · ${MOD}+K`" @click="openDq"><Icon name="search" :size="18" /></button>
        <Teleport to="body"><Transition name="nb-spanel" :css="false" @enter="spanelIn" @leave="spanelOut">
          <div v-if="dqShow" class="nb-spanel-catch" @mousedown.self="closeDq()">
            <div v-trap class="nb-spanel glass-pop" role="dialog" aria-label="Search notes, folders and tags" :style="{ transformOrigin: dqFrom }" @mousedown.stop>
              <label class="n-search nb-spanel-in"><Icon name="search" :size="18" /><input ref="topSearchEl" v-model="dq" type="search" placeholder="Search notes, folders and tags" aria-label="Search notes, folders and tags" role="combobox" aria-autocomplete="list" :aria-expanded="dqOpen" aria-controls="nb-sres" :aria-activedescendant="dqOpen && dqRows[dqAt] ? 'sr-' + dqRows[dqAt].id : undefined" @keydown="dqKey" /><kbd aria-hidden="true">Esc</kbd></label>
              <div v-if="dq.trim()" id="nb-sres" class="nb-sres" role="listbox" aria-label="Found" @mousedown.prevent>
            <template v-if="dqRows.length">
              <template v-for="(r, i) in dqRows" :key="r.k + r.id">
                <div v-if="i === 0 && r.k === 'n'" class="nb-sres-h">Notes · {{ dqNotes }}</div>
                <div v-if="r.k === 'f' && (i === 0 || dqRows[i - 1].k !== 'f')" class="nb-sres-h">Folders · {{ dqRows.filter((x) => x.k === 'f').length }}</div>
                <div v-if="r.k === 't' && (i === 0 || dqRows[i - 1].k !== 't')" class="nb-sres-h">Tags · {{ dqRows.filter((x) => x.k === 't').length }}</div>
                <button :id="'sr-' + r.id" class="nb-sres-r" :class="{ on: i === dqAt }" role="option" :aria-selected="i === dqAt" tabindex="-1" @mousedown.prevent @mousemove="dqAt = i" @click="dqPick(r)">
                  <template v-if="r.k === 'n'"><span class="nb-sres-t" dir="auto"><template v-for="(w, k) in markWords(titleOf(r.n), dq)" :key="k"><mark v-if="w.m">{{ w.t }}</mark><template v-else>{{ w.t }}</template></template></span><span class="nb-sres-s" dir="auto"><template v-for="(w, k) in markWords([pathName(r.n.folder), r.n.thin || shut(r.n) ? '' : hitText(r.n, dq) ?? snippet(r.n)].filter(Boolean).join(' · '), dq)" :key="k"><mark v-if="w.m">{{ w.t }}</mark><template v-else>{{ w.t }}</template></template></span></template>
                  <template v-else-if="r.k === 't'"><span class="nb-sres-t" dir="auto"><Icon name="tag" :size="15" />#<template v-for="(w, k) in markWords(r.t.path, dq.replace(/^#/, ''))" :key="k"><mark v-if="w.m">{{ w.t }}</mark><template v-else>{{ w.t }}</template></template></span><span class="nb-sres-s">{{ r.t.count }} {{ r.t.count === 1 ? "note" : "notes" }}</span></template>
                  <template v-else><span class="nb-sres-t" dir="auto"><Icon name="folder" :size="15" /><template v-for="(w, k) in markWords(r.f.name, dq)" :key="k"><mark v-if="w.m">{{ w.t }}</mark><template v-else>{{ w.t }}</template></template></span><span class="nb-sres-s" dir="auto">{{ pathName(parentOf(r.f.id)) || whereName }} · {{ countIn(r.f.id) }} {{ countIn(r.f.id) === 1 ? "note" : "notes" }}</span></template>
                </button>
              </template>
              <div class="nb-sres-k" aria-hidden="true">↑↓ to move · Enter to open · Esc to close</div>
            </template>
            <p v-else class="nb-sres-none">No notes, folders or tags with “{{ dq.trim() }}”.</p>
              </div>
              <p v-else class="nb-spanel-hint">Type to find notes by their words, folders by name, and #tags.</p>
            </div>
          </div>
        </Transition></Teleport>
      </div>
      <div class="nb-top-acts">
        <button class="ib" :class="{ spin: refreshing }" aria-label="Refresh, and look for a newer Notes" data-tip="Refresh" @click="holdPull"><Icon name="refresh" :size="18" /></button>
        <div class="nb-newbtn">
          <button class="btn filled sm" aria-label="New note" data-tip="New note · N" @click="add()"><Icon name="noteplus" :size="16" />New note</button>
          <button class="btn filled sm nb-newmore" aria-label="More things to make" data-tip="Markdown note, folder or files" aria-haspopup="menu" @click="kinds"><Icon name="chevron" :size="15" class="nb-down" /></button>
        </div>
      </div>
    </header>

    <Transition v-if="!stack" name="nb-fade" :css="!quietLeave"><div v-if="overlay && drawer" class="nb-scrim" aria-hidden="true" @click="drawer = false" /></Transition>
    <!-- (review) a phone: the dim is the same element through every open and close, so a close turned around mid-way
         carries on from where it is (drawerIn / drawerOut move it with the sidebar) -->
    <div v-else v-show="drawerDim" ref="scrimEl" class="nb-scrim" aria-hidden="true" @click="drawer = false" />
    <!-- (R) the view switch: one switch over the sidebar's top left, the same in every view and never drawn again, so its
         highlight glides the moment it's pressed, with the sidebar's change; the views leave its room free (.nb-navtop) -->
    <div v-if="desk && !overlay" v-show="!hideSide" ref="viewbarEl" class="nb-viewbar">
      <div class="seg nb-viewseg" role="radiogroup" aria-label="Sidebar">
        <button v-for="[v, ic, tip] in VIEWS" :key="v" role="radio" :class="{ on: viewShown === v }" :aria-checked="viewShown === v" :aria-label="tip.split(':')[0]" :data-tip="tip" @click="switchView(v)"><Icon :name="ic" :size="16" /></button>
      </div>
    </div>
    <Transition v-bind="drawerHooks">
    <nav v-show="overlay ? shows(0) : true" ref="navEl" class="n-nav" :class="{ 'nb-drawer': overlay, gone: !overlay && !shows(0) }" :inert="!overlay && !shows(0) ? true : undefined" aria-label="Folders"
         :role="overlay ? 'dialog' : undefined" :aria-modal="overlay ? 'true' : undefined"
         @pointerdown="overlay && swipeStart($event)" @pointermove="overlay && swipeMove($event)" @pointerup="overlay && swipeEnd($event)" @pointercancel="overlay && swipeEnd($event)"
         @dblclick="navDbl">
      <div v-if="desk && !overlay" class="nb-resize nb-navsize" role="separator" aria-orientation="vertical" aria-valuemin="240" aria-valuemax="440" :aria-valuenow="navW || (width < 1280 ? 248 : 280)" :aria-valuetext="`${navW || (width < 1280 ? 248 : 280)} pixels`" aria-label="Width of the folders. Arrow keys change it; a double click puts it back." tabindex="0"
           @pointerdown.stop="navSizeStart" @pointermove="navSizeMove" @pointerup="navSizeEnd" @pointercancel="navSizeEnd" @keydown="navSizeKey" @dblclick.stop="navSizeReset" />
      <!-- a computer: how the sidebar shows things, here beside what it changes -->
      <div v-if="!stack" class="nb-navtop">
        <div v-if="overlay" class="seg nb-viewseg" role="radiogroup" aria-label="Sidebar">
          <button v-for="[v, ic, tip] in VIEWS" :key="v" role="radio" :class="{ on: view === v }" :aria-checked="view === v" :aria-label="tip.split(':')[0]" :data-tip="tip" @click="switchView(v)"><Icon :name="ic" :size="16" /></button>
        </div>
      </div>
      <!-- (R) the folders scroll in their own area; the view switch above and Files/Settings below stay put -->
      <div ref="navScroll" class="nb-navscroll">
      <!-- (R) All notes is the first row in every view; in the Tree it opens Panels with all your notes (the tree has a
           Pinned group of its own, so Pinned shows here only outside the Tree) -->
      <div class="n-boxes">
        <button class="n-box" :class="[{ on: allLit && !tree }, dropCls(null)]" :aria-current="allLit && !tree ? 'true' : undefined" v-bind="dropProps(null)" @click="allNotesRow">
          <span class="n-bi"><Icon name="inbox" :size="18" /></span><span class="n-bn">All notes</span><span v-if="all.length" class="n-count">{{ all.length }}</span>
        </button>
        <button v-if="pinnedCount && !tree" class="n-box" :class="{ on: pinnedBox && !browsing }" :aria-current="pinnedBox && !browsing ? 'true' : undefined" @click="pick('pinned')">
          <span class="n-bi"><Icon name="pin" :size="18" /></span><span class="n-bn">Pinned</span><span class="n-count">{{ pinnedCount }}</span>
        </button>
      </div>
      <div v-if="!stack" class="nb-navsec" :class="dropCls(null, 'head')" v-bind="tree ? dropProps(null, false, 'head') : {}"><span>Folders</span>
        <span class="nb-navsec-acts"><button class="ib sm" aria-label="New folder" data-tip="New folder" @click="newFolder(null)"><Icon name="folderplus" :size="17" /></button><button v-if="tree" class="ib sm" aria-label="New note" :data-tip="`New note · N`" @click="add(null, null)"><Icon name="noteplus" :size="17" /></button></span></div>
      <!-- the tree: each folder opens to its folders and notes; notes in no folder come after the folders -->
      <TransitionGroup v-if="tree" tag="ul" :name="rowMotion" move-class="nbl-still" :css="!rowsQuick && !treeQuick" class="nb-tree" @before-leave="pinLeave" :class="{ ramp: treePage.ramping.value }" role="tree" aria-label="Folders and notes">
        <li v-for="r in treeRows.slice(0, treeShown)" :key="r.k + r.id" :data-k="r.k + r.id" role="none" :style="{ '--lvl': r.lvl }">
          <button v-if="r.k === 'p'" class="nb-tpin" role="treeitem" :aria-level="1" :aria-expanded="r.open" :aria-label="`Pinned notes, ${pinnedCount}`" @click="treeToggle('pinned')">
            <span>Pinned</span><span class="nb-tpin-n">{{ pinnedCount }}</span><Icon name="chevron" :size="13" class="nb-tchev" :class="{ open: r.open }" />
          </button>
          <div v-else-if="r.k === 's'" class="nb-tsep" role="presentation" />
          <div v-else-if="r.k === 'h'" class="nb-navsec nb-linksec" role="presentation"><span>Linked folders</span></div>
          <div v-else-if="r.k === 'f'" :data-fid="r.f.id" :style="{ '--cw': countIn(r.f.id) && !folderShut(r.f.id) ? String(countIn(r.f.id)).length : 0 }" class="nb-trow" :class="[{ on: inFolder === r.f.id && !note && !browsing, flash: flashed === r.f.id }, rowCls(r.f.id, true)]" v-bind="dropProps(r.f.id, true)" @contextmenu="folderMenu($event, r.f)">
            <button class="nb-tfold" role="treeitem" :aria-level="r.lvl + 1" :aria-expanded="r.open" v-bind="dragProps(r.f)" @click="treePick(r.f)">
              <span class="n-bi" :style="colorOf(r.f) && { color: colorOf(r.f) }"><Icon name="folder" :size="17" /></span><span class="n-bn" dir="auto" :data-rn="'f:' + r.f.id" @pointerenter="fullName">{{ r.f.name }}</span>
              <Icon v-if="lockedHere(r.f)" :name="folderShut(r.f.id) ? 'lock' : 'unlock'" :size="13" class="nb-lk" />
              <span v-if="countIn(r.f.id) && !folderShut(r.f.id)" class="n-count">{{ countIn(r.f.id) }}</span>
              <Icon v-if="subsOf(r.f.id).length || countIn(r.f.id)" name="chevron" :size="13" class="nb-tchev" :class="{ open: r.open }" />
            </button>
            <span class="nb-tacts"><button class="ib nb-tadd" :aria-label="`New note in ${r.f.name}`" data-tip="New note here" @click="add(null, r.f.id)"><Icon name="noteplus" :size="15" /></button><button class="ib n-more" :aria-label="`More for ${r.f.name}`" aria-haspopup="menu" @click="folderMenu($event, r.f, below($event))"><Icon name="more" :size="15" /></button></span>
          </div>
          <button v-else class="nb-tnote" role="treeitem" :aria-level="r.lvl + 1" :class="{ on: r.n.id === win.nitem }" v-bind="noteDrop(r.n)" draggable="true" @dragstart="noteDrag($event, r.n)" @click="itemClick($event, r.n.id)" @dblclick="itemFull(r.n.id)" @contextmenu="noteMenu($event, r.n)">
            <Icon :name="shut(r.n) ? 'lock' : 'file'" :size="15" /><bdi dir="auto" :data-rn="'n:' + r.n.id">{{ titleOf(r.n) }}</bdi><Icon v-if="r.n.pinned" name="pin" :size="12" class="nb-pinmark" aria-label="Pinned" /><span v-if="r.n.type === 'plain'" class="nb-mark-t">MD</span></button>
        </li>
        <li v-if="treeRows.length > treeShown" key="tree-more" ref="treeMore" class="n-more-row" role="none" aria-hidden="true"></li>
      </TransitionGroup>
      <template v-for="{ f, lvl } in (tree ? [] : navRows)" :key="f.id">
          <div v-if="!lvl && f.id === firstLinked" class="nb-navsec nb-linksec"><span>Linked folders</span></div>
          <div class="n-src nb-fold" :data-k="'f' + f.id" :class="[{ sub: lvl }, rowCls(f.id, true)]" :style="{ '--lvl': lvl, '--cw': countIn(f.id) && !folderShut(f.id) ? String(countIn(f.id)).length : 0 }" v-bind="{ ...dropProps(f.id, true), ...longPress((e) => folderMenu(e, f)) }" @contextmenu="folderMenu($event, f)">
            <button class="n-box" :class="{ on: inFolder === f.id && !browsing }" v-bind="dragProps(f)" :aria-current="inFolder === f.id && !browsing ? 'true' : undefined" @click="pick(f.id)">
              <span class="n-bi" :style="colorOf(f) && { color: colorOf(f) }"><Icon name="folder" :size="18" /></span><span class="n-bn" dir="auto" :data-rn="'f:' + f.id" @pointerenter="fullName">{{ f.name }}</span>
              <Icon v-if="lockedHere(f)" :name="folderShut(f.id) ? 'lock' : 'unlock'" :size="13" class="nb-lk" :aria-label="folderShut(f.id) ? 'Locked' : 'Unlocked'" />
              <span v-if="countIn(f.id) && !folderShut(f.id)" class="n-count">{{ countIn(f.id) }}</span>
                </button>
            <button v-if="subsOf(f.id).length" class="ib sm nb-twist" :class="{ shut: closed.has(f.id) }" :aria-expanded="!closed.has(f.id)" :aria-label="`${closed.has(f.id) ? 'Show' : 'Hide'} the folders in ${f.name}`" @click.stop="toggleOpen(f.id)"><Icon name="chevron" :size="14" /></button>
            <button class="ib n-more" :aria-label="`More for ${f.name}`" aria-haspopup="menu" data-tip="More" @click="folderMenu($event, f, below($event))"><Icon name="more" :size="16" /></button>
          </div>
      </template>
      <!-- (R, Round B) Tags: every #tag in the notes, a tag's tags under it; a tag shows its notes (in the tree: under it) -->
      <template v-if="tagTop.length">
        <!-- (R) the whole header row opens and closes the section (a click, Enter or Space), not only its arrow -->
        <div class="nb-navsec nb-tagsec nb-secrow" role="button" tabindex="0" :aria-expanded="!tagsHidden" :aria-label="tagsHidden ? 'Show the tags' : 'Hide the tags'" :data-tip="tagsHidden ? 'Show the tags' : 'Hide the tags'" @click="toggleTags" @keydown.enter.prevent="toggleTags" @keydown.space.prevent="toggleTags"><span>Tags</span>
          <span class="nb-navsec-acts"><span class="ib sm nb-tagfold" :class="{ shut: tagsHidden }" aria-hidden="true"><Icon name="chevron" :size="15" /></span></span></div>
        <template v-if="!tagsHidden">
          <template v-for="t in tagRows" :key="'tag-' + t.path">
            <div class="n-src nb-fold nb-tag" :data-k="'tg:' + t.path" :class="{ sub: t.depth }" :style="{ '--lvl': t.depth, '--cw': String(t.count ?? '').length }" v-bind="longPress((e) => tagMenu(e, t))" @contextmenu.prevent="tagMenu($event, t)">
              <button class="n-box" :class="{ on: tagOn(t.path) && !browsing }" :aria-current="tagOn(t.path) && !browsing ? 'true' : undefined" :aria-expanded="tree ? t.open : undefined" @click="tagClick(t)">
                <span class="n-bi"><Icon name="tag" :size="17" /></span><span class="n-bn" dir="auto" @pointerenter="fullName">{{ t.name }}</span><span class="n-count">{{ t.count }}</span>
                <Icon v-if="tree" name="chevron" :size="13" class="nb-tchev" :class="{ open: t.open }" />
              </button>
              <button v-if="t.kids.length && !tree" class="ib sm nb-twist" :class="{ shut: !t.open }" :aria-expanded="t.open" :aria-label="`${t.open ? 'Hide' : 'Show'} the tags in #${t.path}`" @click.stop="tagToggle(t.path)"><Icon name="chevron" :size="14" /></button>
              <button class="ib n-more" :aria-label="`More for #${t.path}`" aria-haspopup="menu" data-tip="More" @click="tagMenu($event, t, below($event))"><Icon name="more" :size="16" /></button>
            </div>
            <template v-if="tree && t.open">
              <button v-for="n in tagNotes(t.path)" :key="'tn-' + t.path + n.id" :data-k="'tn:' + t.path + '/' + n.id" class="nb-tnote nb-tagnote" :style="{ '--lvl': t.depth + 1 }" :class="{ on: n.id === win.nitem }" @click="itemClick($event, n.id)" @dblclick="itemFull(n.id)" @contextmenu="noteMenu($event, n)"><Icon name="file" :size="15" /><bdi dir="auto">{{ titleOf(n) }}</bdi></button>
            </template>
          </template>
        </template>
      </template>
      <p v-if="!folders.length" class="nb-hint">Folders keep notes together, like Recipes or Work.</p>
      </div>
      <div v-if="stack" class="nb-drawfoot">
        <button class="nb-drawact" @click="drawer = false; newFolder(null)"><Icon name="folderplus" :size="19" /><span>New folder</span></button>
        <button class="nb-drawact" @pointerdown="fetchPage('files')" @click="drawer = false; showFiles()"><Icon name="linkfile" :size="19" /><span>Files</span></button>
        <button class="nb-drawact" @pointerdown="fetchPage('trash')" @click="drawer = false; trashOpen = true"><Icon name="trash" :size="19" /><span>Recently deleted</span></button>
        <button class="nb-drawact" @click="drawer = false; emit('settings')"><Icon name="settings" :size="19" /><span>Settings</span></button>
      </div>
      <!-- a newer Notes, in the apps: here at the foot of the folders, or a bar along the bottom where they're hidden -->
      <UpdateNotice v-if="stack" class="nb-upd" @settings="emit('settings', 'about')" />
      <!-- a computer: Files and Settings at the foot, as in Calendar -->
      <div v-else class="nb-navend">
        <UpdateNotice class="nb-upd" @settings="emit('settings', 'about')" />
        <!-- (R) on a computer: one row of icons, each named on hover and on keyboard focus; the theme is a small menu -->
        <div v-if="desk" class="nb-footicons" role="toolbar" aria-label="Sidebar tools">
          <button class="ib nb-footbtn" :class="{ on: browsing }" :aria-current="browsing ? 'page' : undefined" aria-label="Files" data-tip="Files" @pointerenter="fetchPage('files')" @pointerdown="fetchPage('files')" @focus="fetchPage('files')" @click="showFiles()"><Icon name="linkfile" :size="18" /></button>
          <button class="ib nb-footbtn" :class="{ on: trashOpen }" aria-label="Recently deleted" data-tip="Recently deleted" @pointerenter="fetchPage('trash')" @pointerdown="fetchPage('trash')" @focus="fetchPage('trash')" @click="trashOpen = true"><Icon name="trash" :size="18" /></button>
          <button class="ib nb-footbtn" aria-haspopup="menu" aria-label="Theme" data-tip="Theme" @click="themeMenu"><Icon :name="themeIcon" :size="18" /></button>
          <button class="ib nb-footbtn" aria-label="Settings" :aria-keyshortcuts="MOD === '⌘' ? 'Meta+,' : 'Control+,'" :data-tip="`Settings · ${MOD}+,`" @click="emit('settings')"><Icon name="settings" :size="18" /></button>
        </div>
        <template v-else>
        <button class="n-box" :class="{ on: browsing }" :aria-current="browsing ? 'page' : undefined" @pointerdown="fetchPage('files')" @click="drawer = false; showFiles()"><span class="n-bi"><Icon name="linkfile" :size="18" /></span><span class="n-bn">Files</span></button>
        <button class="n-box" :class="{ on: trashOpen }" @pointerdown="fetchPage('trash')" @click="drawer = false; trashOpen = true"><span class="n-bi"><Icon name="trash" :size="18" /></span><span class="n-bn">Recently deleted</span></button>
        <button class="n-box" @click="drawer = false; emit('settings')"><span class="n-bi"><Icon name="settings" :size="18" /></span><span class="n-bn">Settings</span><kbd aria-hidden="true">{{ MOD }}+,</kbd></button>
        </template>
      </div>
    </nav>
    </Transition>

    <Transition :name="push" :css="stack" :duration="pushMs()" @enter="groundTop" @after-enter="groundGone" @before-leave="barGo" @after-leave="barGone" @leave-cancelled="barGone">
    <section v-show="desk || shows(1)" ref="listEl" class="n-list" :class="[paneClass(1), { dropping, gone: desk && !shows(1) }]" :inert="desk && !shows(1) ? true : undefined" :aria-label="boxName"
             @touchstart.passive="pullStart" @touchmove="pullMove" @touchend="pullEnd" @touchcancel="pullEnd"
             @dragover="hasFiles($event) && ($event.preventDefault(), (dropping = true))" @dragleave.self="dropping = false" @drop="onListDrop" @dblclick="listDbl">
      <div v-if="stack" class="nb-pull" :class="{ spin: pull.held && pull.at === 'list' }" :style="pull.at === 'list' ? pullStyle : { opacity: 0 }" aria-hidden="true"><Icon name="refresh" :size="18" /></div>
      <div ref="pullBody" class="nb-pullbody" :class="{ 'nb-pulling': !!bodyShift, 'nb-pull-ease': pullEase && pull.at === 'list' }" :style="bodyShift">
      <!-- a computer: the list's own row, plain text with its buttons: what it is, how many, the order, the folder's menu -->
      <!-- the explorer is the whole sidebar: the view switch on its own top row, in the very place the other views have it -->
      <div v-if="browse && !stack" class="nb-navtop nb-xtop">
        <div v-if="overlay" class="seg nb-viewseg" role="radiogroup" aria-label="Sidebar">
          <button v-for="[v, ic, tip] in VIEWS" :key="v" role="radio" :class="{ on: view === v }" :aria-checked="view === v" :aria-label="tip.split(':')[0]" :data-tip="tip" @click="switchView(v)"><Icon :name="ic" :size="16" /></button>
        </div>
      </div>
      <div v-if="!stack" ref="lheadEl" class="n-lhead nb-lhead-d" :class="{ tight: lheadLevel >= 1, tighter: lheadLevel >= 2, tightest: lheadLevel >= 3, 'tight-more': lheadLevel >= 4, 'tight-most': lheadLevel >= 5 }">
        <button v-if="browse && (inFolder || sideBox()) && !q.trim()" class="ib sm nb-up" :aria-label="`Up to ${inFolder ? folderName(parentOf(inFolder)) ?? 'All notes' : 'All notes'}`" :data-tip="`Up to ${inFolder ? folderName(parentOf(inFolder)) ?? 'All notes' : 'All notes'}`" @click="xUp()"><Icon name="chevron" :size="16" class="flip" /></button>
        <!-- the name and its count: side by side, or (short of room) the count on a line under the name -->
        <div class="nb-ltt"><nav v-if="browse && inFolder && !q.trim()" ref="xPathEl" class="nb-lname nb-lpath" aria-label="Where you are">
          <button v-if="xPath.root" class="nb-lcrumb" dir="auto" @click="pick(null)">{{ xPath.root.name }}</button>
          <template v-if="xPath.hidden.length"><Icon v-if="xPath.root" name="chevron" :size="12" class="nb-lsep" /><button class="nb-lcrumb nb-lmore" aria-label="Folders on the way" aria-haspopup="menu" data-tip="Folders on the way" @click="xPathMenu">…</button></template>
          <template v-for="c in xPath.shown" :key="c.id"><Icon name="chevron" :size="12" class="nb-lsep" /><button v-if="c.id !== inFolder" class="nb-lcrumb" dir="auto" @click="pick(c.id)">{{ c.name }}</button><h2 v-else class="nb-lcrumb cur" :class="{ 'nb-canrn': canRenameHere }" dir="auto" aria-current="page" :data-rn="canRenameHere ? 'f:' + c.id : undefined" :tabindex="canRenameHere ? 0 : undefined" :data-tip="canRenameHere ? 'Rename' : undefined" @click="canRenameHere && startRename('f', c.id, $event.currentTarget)" @keydown.enter.prevent="canRenameHere && startRename('f', c.id, $event.currentTarget)">{{ c.name }}</h2></template>
        </nav><h2 v-else class="nb-lname" :class="{ 'nb-canrn': canRenameHere }" dir="auto" :data-rn="canRenameHere ? 'f:' + inFolder : undefined" :tabindex="canRenameHere ? 0 : undefined" :data-tip="canRenameHere ? 'Rename' : undefined" @click="canRenameHere && startRename('f', inFolder, $event.currentTarget)" @keydown.enter.prevent="canRenameHere && startRename('f', inFolder, $event.currentTarget)">{{ q.trim() ? "Search" : boxName }}</h2>
        <span class="nb-count" aria-live="polite">{{ countText }}</span></div>
        <span class="grow" />
        <!-- (R) a folder (or all your notes): a new folder in it, beside the new note -->
        <button v-if="!q.trim() && !pinnedBox && !tagBox && (inFolder ? canHold(inFolder) : true)" class="ib sm nb-lfold" :aria-label="inFolder ? `New folder in ${boxName}` : 'New folder'" :data-tip="inFolder ? 'New folder inside' : 'New folder'" @click="newFolder(inFolder || null)"><Icon name="folderplus" :size="17" /></button>
        <button v-if="!q.trim()" class="ib sm nb-ladd" :aria-label="inFolder ? `New note in ${boxName}` : 'New note'" :data-tip="inFolder ? 'New note here' : 'New note · N'" @click="add(null, inFolder)"><Icon name="noteplus" :size="17" /></button>
        <button v-if="!q.trim() && !pinnedBox" class="nb-sortbtn" aria-haspopup="menu" :aria-label="`Sort: ${sortLabel[sortBy] ?? 'Last edited'}, ${dirWords[sortDir].toLowerCase()}`" :data-tip="'Sort'" @click="sortMenu"><Icon name="sort" :size="14" /><span class="nb-sortlbl">{{ sortLabel[sortBy] ?? "Last edited" }}</span><Icon name="chevron" :size="13" class="nb-down" /></button>
        <!-- (review 4) shortest of room: New folder, the sort and the folder's own menu go into one ⋮, so the name keeps room -->
        <button v-if="!q.trim()" class="ib sm nb-xmore" :aria-label="`More for ${boxName}`" aria-haspopup="menu" data-tip="More" @click="explorerMenu"><Icon name="more" :size="16" /></button>
        <button v-if="inFolder && !q.trim()" class="ib sm nb-fmore" :aria-label="`More for ${boxName}`" aria-haspopup="menu" data-tip="This folder" @click="folderMenu($event, folderOf(inFolder), below($event))"><Icon name="more" :size="16" /></button>
      </div>
      <div v-else class="n-lhead">
        <!-- the browser: where you are, each step a way back to it -->
        <nav v-if="browse && !stack && inFolder" class="nb-crumbs" aria-label="Where you are">
          <template v-for="(c, i) in crumbs" :key="c.id ?? 'top'">
            <Icon v-if="i" name="chevron" :size="13" class="nb-crumb-sep" />
            <button v-if="i < crumbs.length - 1" class="nb-crumb" @click="pick(c.id)">{{ c.name }}</button>
            <span v-else class="nb-crumb here" aria-current="page">{{ c.name }}</span>
          </template>
        </nav>
        <div class="n-ltitle">
          <!-- (R) "There should always be a sidebar button in mobile": the folders first, then Back up a folder where there is one -->
          <button v-if="stack" ref="sideBtn" class="ib nb-side-btn" aria-label="Folders" :aria-expanded="drawer" data-tip="Folders" @click="drawer = true"><Icon name="sidebar" :size="20" /></button>
          <button v-if="stack && inFolder && (browse || parentOf(inFolder))" class="ib nb-side-btn nb-upbtn" :aria-label="`Back to ${folderName(parentOf(inFolder)) ?? 'Notes'}`" @click="pick(parentOf(inFolder))"><Icon name="chevron" :size="20" class="flip" /></button>
          <button v-if="slim && !browse" class="nb-pick" aria-haspopup="menu" @click="pickMenu"><h2 dir="auto">{{ boxName }}</h2><Icon name="chevron" :size="16" class="nb-down" /></button>
          <h2 v-else dir="auto" :class="{ 'nb-canrn': canRenameHere }" :data-rn="canRenameHere ? 'f:' + inFolder : undefined" :tabindex="canRenameHere ? 0 : undefined" @click="canRenameHere && startRename('f', inFolder, $event.currentTarget)" @keydown.enter.prevent="canRenameHere && startRename('f', inFolder, $event.currentTarget)">{{ boxName }}</h2>
          <button v-if="inFolder && !stack" class="ib sm nb-fmore" :aria-label="`More for ${boxName}`" aria-haspopup="menu" data-tip="Folder" @click="folderMenu($event, folderOf(inFolder), below($event))"><Icon name="more" :size="16" /></button>
          <button v-if="stack" class="ib nb-listmore" :class="{ on: searching }" aria-label="Search notes, folders and tags" data-tip="Search notes, folders and tags" :aria-expanded="searching" @click="toggleSearch"><Icon name="search" :size="20" /></button>
          <!-- (R "the open notes button should always show in the top bar"): on every list page too, in the same place as
               in a note's bar (second from the right), so going in and out of a note moves nothing -->
          <button v-if="stack && !solo" class="ib nb-recent" :aria-label="`Open notes (${recentCount})`" data-tip="Open notes" aria-haspopup="dialog" @click="openNotesOn = true"><Icon name="opennotes" :size="22" /><span v-if="recentCount" class="nb-recent-n" aria-hidden="true">{{ recentCount > 9 ? "9+" : recentCount }}</span></button>
          <button v-if="stack" class="ib nb-listmore" :aria-label="`View, sort and more for ${boxName}`" aria-haspopup="menu" @click="listMenu"><Icon name="more" :size="20" /></button>
          <div v-else class="n-ltools nb-new">
            <button class="btn tonal sm" data-tip="New note · N" @click="add()"><Icon name="noteplus" :size="16" />New note</button>
            <button class="ib sm" aria-label="More things to make" data-tip="Rich or Markdown note, or a folder" aria-haspopup="menu" @click="kinds"><Icon name="chevron" :size="16" class="nb-down" /></button>
            <button v-if="browse || slim || stack" class="ib sm" :aria-label="browse ? 'Show folders down the side' : 'Show as tiles, like a file browser'" :data-tip="browse ? 'Side view' : 'Browser view'" @click="switchView(browse ? 'panel' : 'browse')"><Icon :name="browse ? 'list' : 'grid'" :size="18" /></button>
            <button v-if="slim || browse" class="ib sm" aria-label="Settings" :data-tip="`Settings · ${MOD}+,`" @click="emit('settings')"><Icon name="settings" :size="18" /></button>
          </div>
        </div>
        <!-- (audit L-5) the field and the places to search come in together, and the rows below move to make room -->
        <Transition :css="false" @enter="psIn" @leave="psOut"><div v-if="stack && searching" class="nb-psearch"><label class="n-search"><Icon name="search" :size="16" /><input ref="searchEl" v-model="q" type="search" placeholder="Search notes, folders and tags" aria-label="Search notes, folders and tags" @keydown.esc.stop="q ? (q = '') : $event.target.blur()" /></label>
        <div class="nb-qscope" role="radiogroup" aria-label="Search in">
          <button role="radio" :aria-checked="qScope === 'all'" :class="{ on: qScope === 'all' }" @click="qScope = 'all'">Everywhere</button>
          <button v-if="qHere" role="radio" :aria-checked="qScope === 'here'" :class="{ on: qScope === 'here' }" @click="qScope = 'here'"><bdi dir="auto">{{ qHere }}</bdi></button>
          <button role="radio" :aria-checked="qScope === 'titles'" :class="{ on: qScope === 'titles' }" @click="qScope = 'titles'">Titles only</button>
        </div></div></Transition>
      </div>
      <!-- encrypted notes from another device, and this one doesn't have the key yet -->
      <div v-if="sealedCount && (!vault.key || notebook.past.length)" class="nb-sealed" role="status"><Icon name="lock" :size="16" /><span>{{ sealedCount === 1 ? "A note is" : `${sealedCount} notes are` }} encrypted. Unlock them with your Notes password.</span><button class="btn tonal sm" @click="needKey()">Unlock</button></div>
      <!-- (N-4) the list's pane hidden: its rows aren't kept (they come back in steps when it shows again) -->
      <div v-if="!listLive" class="nb-listgone" aria-hidden="true" />
      <div v-else-if="!notebook.loaded || (notebook.firstPull && !list.length && !subList.length)" class="n-wait w-loading" aria-label="Loading notes" role="status"><span v-for="i in 4" :key="i" class="sk" /></div>
      <!-- the browser: the folders in here, then the notes, as tiles -->
      <div v-else-if="browse && (subList.length || list.length || xTop)" class="nb-tiles">
        <template v-if="xTop">
          <div class="nb-tile-w nb-fold-w"><button class="nb-tile fold nb-tile-all" :class="{ drop: dropPlace === 'tile' && dropAt === null }" v-bind="dropProps(null, false, 'tile')" @click="pick('every')"><span class="nb-tile-ic"><Icon name="inbox" :size="22" /></span><span class="nb-tile-n">All notes</span><span class="nb-tile-s">{{ all.length }} {{ all.length === 1 ? "note" : "notes" }}, every folder</span></button></div>
          <div v-if="pinnedCount" class="nb-tile-w nb-fold-w"><button class="nb-tile fold" @click="pick('pinned')"><span class="nb-tile-ic"><Icon name="pin" :size="22" /></span><span class="nb-tile-n">Pinned</span><span class="nb-tile-s">{{ pinnedCount }} {{ pinnedCount === 1 ? "note" : "notes" }}</span></button></div>
        </template>
        <h3 v-if="tileFolders.length" class="nb-tsec"><Icon name="folder" :size="13" />Folders</h3>
        <div v-for="f in tileFolders" :key="f.id" class="nb-tile-w nb-fold-w" @contextmenu="folderMenu($event, f)" v-bind="longPress((e) => folderMenu(e, f))">
          <button class="nb-tile fold" :class="rowCls(f.id)" v-bind="{ ...dropProps(f.id), ...dragProps(f) }" @click="pick(f.id)">
            <span class="nb-tile-ic" :style="colorOf(f) && { color: colorOf(f) }"><Icon name="folder" :size="22" /></span>
            <span class="nb-tile-n" dir="auto" :data-rn="'f:' + f.id">{{ f.name }}<Icon v-if="lockedHere(f)" :name="folderShut(f.id) ? 'lock' : 'unlock'" :size="13" class="nb-lk" /></span><span class="nb-tile-s">{{ folderShut(f.id) ? "Locked" : summary(f) }}</span>
          </button>
        </div>
        <h3 v-if="list.length && (tileFolders.length || xTop)" class="nb-tsec"><Icon name="file" :size="13" />{{ xTop ? "Notes not in a folder" : "Notes" }}</h3>
        <div v-for="n in list.slice(0, tilesShown)" :key="n.id" class="nb-tile-w" @contextmenu="noteMenu($event, n)" v-bind="longPress((e) => noteMenu(e, n))">
          <button class="nb-tile" :class="{ on: !stack && n.id === win.nitem }" :dir="textDir(titleOf(n))" :aria-current="!stack && n.id === win.nitem ? 'true' : undefined" :draggable="desk" @dragstart="noteDrag($event, n)" @click="itemClick($event, n.id)" @dblclick="itemFull(n.id)" @auxclick.prevent="$event.button === 1 && open(n.id, { tab: true })">
            <BookCover v-if="n.type === 'book' && !shut(n)" :cover="bookShown(n)?.cover" :kind="bookShown(n)?.kind" size="tile" />
            <span class="nb-tile-n"><bdi :data-rn="'n:' + n.id">{{ titleOf(n) }}</bdi><Icon v-if="n.pinned" name="pin" :size="14" class="nb-pinmark" aria-label="Pinned" /></span>
            <span class="nb-tile-b" dir="auto">{{ n.thin || shut(n) ? "" : snippet(n) }}</span>
            <span class="n-meta"><bdi class="n-when">{{ ago(n.at, nowAt) }}</bdi><template v-if="q && pathName(n.folder)"><span aria-hidden="true">·</span><bdi>{{ pathName(n.folder) }}</bdi></template>
              <span v-if="marks(n).length" class="nb-marks"><template v-for="m in marks(n)" :key="m.label"><span v-if="m.text" class="nb-mark-t" :aria-label="m.label">{{ m.text }}</span><Icon v-else :name="m.icon" :size="13" :aria-label="m.label" /></template></span></span>
          </button>
        </div>
        <div v-if="list.length > tilesShown" ref="tilesMore" class="nb-tile-more" aria-hidden="true" />
        <h3 v-if="tileLinked.length" class="nb-tsec nb-linksec"><Icon name="linkfile" :size="13" />Linked folders</h3>
        <div v-for="f in tileLinked" :key="f.id" class="nb-tile-w nb-fold-w" @contextmenu="folderMenu($event, f)" v-bind="longPress((e) => folderMenu(e, f))">
          <button class="nb-tile fold" :class="rowCls(f.id)" v-bind="{ ...dropProps(f.id), ...dragProps(f) }" @click="pick(f.id)">
            <span class="nb-tile-ic" :style="colorOf(f) && { color: colorOf(f) }"><Icon name="folder" :size="22" /></span>
            <span class="nb-tile-n" dir="auto" :data-rn="'f:' + f.id">{{ f.name }}<Icon v-if="lockedHere(f)" :name="folderShut(f.id) ? 'lock' : 'unlock'" :size="13" class="nb-lk" /></span><span class="nb-tile-s">{{ folderShut(f.id) ? "Locked" : summary(f) }}</span>
          </button>
        </div>
        
      </div>
      <component :is="rowMotion ? TransitionGroup : 'ul'" v-else-if="list.length || subList.length" :key="boxKey" v-bind="rowMotion ? { tag: 'ul', name: rowMotion, moveClass: 'nbl-still', onBeforeLeave: pinLeave, ...(rowsQuick ? { css: false, onLeave: quickLeave, onEnter: quickEnter } : {}) } : {}" class="n-items" :class="{ ramp: rowsRamping }" :data-fdir="fdir">
        <li v-if="subList.length" key="h-folders" class="nb-sechead" role="presentation"><Icon name="folder" :size="13" />Folders</li>
        <li v-for="f in subList" :key="f.id" @contextmenu="folderMenu($event, f)" v-bind="longPress((e) => folderMenu(e, f))">
          <button class="n-item nb-subrow" :class="rowCls(f.id)" v-bind="{ ...dropProps(f.id), ...dragProps(f) }" @click="pick(f.id)">
            <span class="nb-subrow-ic" :style="colorOf(f) && { color: colorOf(f) }"><Icon name="folder" :size="18" /></span><span class="n-title"><bdi :data-rn="'f:' + f.id">{{ f.name }}</bdi><Icon v-if="lockedHere(f)" :name="folderShut(f.id) ? 'lock' : 'unlock'" :size="13" class="nb-lk" /></span><span class="n-meta">{{ folderShut(f.id) ? "Locked" : summary(f) }}</span><Icon name="chevron" :size="16" class="n-chev" />
          </button>
        </li>
        <template v-if="rowMotion">
        <template v-for="r in noteRows" :key="r.key">
        <li v-if="r.head" class="nb-sechead" role="presentation"><Icon v-if="r.head === 'Pinned'" name="pin" :size="13" />{{ r.head }}</li>
        <NoteRow v-else :key="r.n.id" :n="r.n" :ver="r.n.at" :on="!stack && r.n.id === win.nitem" :pin-sec="r.pinSec" :show-path="!inFolder || !!q.trim()" :query="qFind.trim()" :desk="desk" :stack="stack" :now-at="nowAt" :fx="rowFx" />
        </template>
        </template>
        <template v-for="b in blocksShown" v-else :key="b.key">
        <li v-if="b.head" class="nb-sechead" role="presentation"><Icon v-if="b.head === 'Pinned'" name="pin" :size="13" />{{ b.head }}</li>
        <NoteBlock v-else :rows="b.rows" :on="!stack && b.rows.some((r) => r.key === win.nitem) ? win.nitem : undefined" :show-path="!inFolder || !!q.trim()" :query="qFind.trim()" :desk="desk" :stack="stack" :now-at="nowAt" :fx="rowFx" />
        </template>
        <li v-if="moreRows" key="more" ref="moreEl" class="n-more-row" aria-hidden="true"></li>
      </component>
      <div v-else-if="shutHere" class="n-empty"><Icon name="lock" :size="28" /><p>This folder is locked</p><div class="n-empty-go"><button class="btn tonal sm" @click="openLock(folderLock(inFolder), quoted(folderName(inFolder)))"><Icon name="unlock" :size="16" />Unlock</button></div></div>
      <div v-else class="n-empty"><Icon :name="q ? 'search' : 'file'" :size="28" /><p v-if="q">No notes with “{{ q.trim() }}”</p><p v-else-if="pinnedBox">No pinned notes</p><p v-else-if="win.nbox.kind === 'tag'">No notes with #{{ win.nbox.tag }}</p><p v-else>{{ inFolder ? "This folder is empty" : browse ? "No notes here yet" : "No notes yet" }}</p>
        <!-- (audit N-10) an emptied Pinned or tag says so, and offers the way back, not a new note that wouldn't show here -->
        <div v-if="!q && (pinnedBox || win.nbox.kind === 'tag')" class="n-empty-go"><button class="btn tonal sm" @click="pick(null)"><Icon name="inbox" :size="16" />Show all notes</button></div>
        <div v-else-if="!q" class="n-empty-go"><button v-if="!inFolder || canHold(inFolder)" class="btn ghost sm" @click="newFolder(inFolder || null)"><Icon name="folderplus" :size="16" />{{ inFolder ? "New folder here" : "New folder" }}</button><button class="btn tonal sm" @click="add(null, inFolder)"><Icon name="noteplus" :size="16" />{{ inFolder ? "New note here" : "New note" }}</button></div></div>
      </div>
      <div v-if="browse && !stack" class="nb-navend nb-xend">
        <div class="nb-footicons" role="toolbar" aria-label="Sidebar tools">
          <button class="ib nb-footbtn" :class="{ on: browsing }" :aria-current="browsing ? 'page' : undefined" aria-label="Files" data-tip="Files" @pointerenter="fetchPage('files')" @pointerdown="fetchPage('files')" @focus="fetchPage('files')" @click="showFiles()"><Icon name="linkfile" :size="18" /></button>
          <button class="ib nb-footbtn" :class="{ on: trashOpen }" aria-label="Recently deleted" data-tip="Recently deleted" @pointerenter="fetchPage('trash')" @pointerdown="fetchPage('trash')" @focus="fetchPage('trash')" @click="trashOpen = true"><Icon name="trash" :size="18" /></button>
          <button class="ib nb-footbtn" aria-haspopup="menu" aria-label="Theme" data-tip="Theme" @click="themeMenu"><Icon :name="themeIcon" :size="18" /></button>
          <button class="ib nb-footbtn" aria-label="Settings" :aria-keyshortcuts="MOD === '⌘' ? 'Meta+,' : 'Control+,'" :data-tip="`Settings · ${MOD}+,`" @click="emit('settings')"><Icon name="settings" :size="18" /></button>
        </div>
      </div>
      <!-- the phone's New note, in reach of the thumb; its arrow (or a hold) offers the other kinds -->
      <Transition name="nb-selbar"><div v-if="selecting" class="nb-selbar" role="toolbar" :aria-label="`${sel.size} chosen`">
        <button class="ib" aria-label="Close" data-tip="Close" @click="selDone"><Icon name="close" :size="20" /></button><b>{{ sel.size }} chosen</b>
        <button class="ib" aria-label="Pin or unpin" @click="selPin"><Icon name="pin" :size="20" /></button>
        <button class="ib" aria-label="Move to…" data-tip="Move to…" @click="selMove"><Icon name="folder" :size="20" /></button>
        <button class="ib" :aria-label="selKill.label" :title="selKill.label" @click="selDelete"><Icon :name="selKill.icon" :size="20" /></button>
      </div></Transition>
      <!-- (R) a phone, in a folder or all your notes: New folder beside New note, smaller, so New note stays the main one -->
      <!-- (R) on a phone only New note floats; New folder is in the list's ⋮ menu -->
      <button v-if="stack && !solo && !pinnedBox && !tagBox && !selecting" class="nb-fab" :class="{ away: fabAway }" aria-label="New note" @click="add()" @contextmenu.prevent="kinds($event)" v-bind="longPress((e) => kinds(e))"><Icon name="noteplus" :size="24" /></button>
    </section>
    </Transition>
    <div v-if="desk && shows(1)" class="nb-resize" role="separator" aria-orientation="vertical" aria-valuemin="260" aria-valuemax="560" :aria-valuenow="listW || (width < 1280 ? 264 : 300)" :aria-valuetext="`${listW || (width < 1280 ? 264 : 300)} pixels`" aria-label="Width of the list of notes. Arrow keys change it; a double click puts it back." tabindex="0"
         @pointerdown="sizeStart" @pointermove="sizeMove" @pointerup="sizeEnd" @keydown="sizeKey" @dblclick="sizeReset" />

    <Transition :name="push" :css="stack" :duration="pushMs()" @enter="groundTop" @after-enter="groundGone" @before-leave="barGo" @after-leave="barGone" @leave-cancelled="barGone">
    <section v-show="shows(2)" ref="readEl" role="main" class="n-read" :class="[paneClass(2), { 'has-outline': showOutline, 'nb-pulling': !!noteShift, 'nb-pull-ease': pullEase && pull.at === 'note', 'nb-book': note?.type === 'book', 'bk-immersive': note?.type === 'book' && stack && !bookChrome }]" :style="noteShift" :aria-label="note ? nameOf(note) : 'Note'" @scroll.passive="trackHead" @click.capture="noteUsed" @input="noteUsed"
             @touchstart.passive="pullStart($event, 'note'); peekStart($event)" @touchmove="peeking || peekOn() ? peekMove($event) : null; !peeking && pullMove($event)" @touchend="pullEnd(); peekEnd()" @touchcancel="pullEnd(); peekEnd()">
      <div v-if="stack" class="nb-peekground" aria-hidden="true" />
      <div v-if="stack && note" class="nb-pull nb-pull-note" :class="{ spin: pull.held && pull.at === 'note' }" :style="pull.at === 'note' ? pullStyle : { opacity: 0 }" aria-hidden="true"><Icon name="refresh" :size="18" /></div>
      <template v-if="note">
        <Teleport defer to="#nb-notebar" :disabled="!desk || solo">
        <div class="n-rbar">
          <!-- (R) "There should always be a sidebar button in mobile": the folders, then Back to the list -->
          <button v-if="stack && !solo" class="ib nb-side-btn nb-note-side" aria-label="Folders" :aria-expanded="drawer" data-tip="Folders" @click="drawer = true"><Icon name="sidebar" :size="20" /></button>
          <button v-if="stack && !solo" class="s-back nb-backonly" :aria-label="`Back to ${boxName}`" @click="win.nlevel = 1"><Icon name="chevron" :size="20" class="flip" /></button>
          <!-- a phone: where the note is and when it changed, in its own bar (the title stays clean) -->
          <div v-if="!desk" class="nb-nwhere">
            <span class="nb-nwhere-f"><Icon v-if="lockOf(note).value !== 'none'" name="lock" :size="12" aria-label="Locked" /><Icon v-else-if="note.enc" name="shield" :size="12" aria-label="Encrypted" /><Icon v-if="!note.link && !noServer() && !offlineOf(note).value" name="cloud" :size="12" aria-label="Online only" /><bdi dir="auto">{{ pathName(note.folder) ?? "All notes" }}</bdi></span>
            <span class="nb-nwhere-s" :class="lineOfFile(note) ? linked.state[note.id] : noteStateKey"><!-- (audit P-L10) one state at a time: "Saving…" or when it was edited, never both --><template v-if="lineOfFile(note)"><WhyNote v-if="linked.why[note.id]" :text="LINKSTATE[linked.state[note.id]] ?? note.link.name" :why="linked.why[note.id]" /><template v-else>{{ LINKSTATE[linked.state[note.id]] ?? note.link.name }}</template></template><template v-else-if="note.type === 'book' && noteStateKey !== 'file'">{{ bookLine(note) }}</template><template v-else-if="noteStateKey === 'file'">Not sent yet<!-- (the whole line is cut off here: it's in the details) --></template><template v-else-if="noteStateKey !== 'saved'">{{ state[1] }}</template><template v-else>Edited {{ ago(note.at, nowAt).replace(/^Just/, "just") }}</template></span>
          </div>
          <!-- (R) a computer: the open note's place in the note bar, under the tabs -->
          <!-- where you are: the server's nickname (a click goes to the top), then the folders; with a note open, its own place and when it changed -->
          <nav v-if="desk" ref="hereEl" class="nb-here" aria-label="Where you are">
            <template v-for="(c, i) in hereShown" :key="c.id ?? (c.more ? 'more' : 'top')">
              <Icon v-if="i" name="chevron" :size="14" class="nb-here-sep" />
              <button v-if="c.more" class="nb-here-b nb-here-more" :aria-label="`${c.more.length} more folders`" aria-haspopup="menu" @click="openMenu($event, c.more.map((m) => ({ label: m.name, icon: 'folder', run: () => pick(m.id) })), { at: $event.currentTarget.getBoundingClientRect() })">…</button>
              <button v-else-if="c.only" class="nb-here-b last nb-here-only" :data-tip="here.map((h) => h.name).join(' › ')" :aria-label="`${c.name}, in ${here.slice(0, -1).map((h) => h.name).join(', ')}`" aria-haspopup="menu" @click="openMenu($event, here.filter((h) => !h.note).map((h) => ({ label: h.name, icon: h.top ? (noServer() ? 'devices' : 'server') : 'folder', run: () => (h.top ? goTop() : pick(h.id)) })))"><Icon name="folder" :size="14" /><bdi dir="auto">{{ c.name }}</bdi><Icon name="chevron" :size="12" class="nb-down" /></button>
          <span v-else-if="c.note" class="nb-here-b last nb-here-note" aria-current="page"><bdi dir="auto">{{ c.name }}</bdi></span>
              <button v-else class="nb-here-b" :class="{ drop: c.top && dropPlace === 'top' && dropAt === null, last: i === hereShown.length - 1, top: c.top && !c.all, ico: c.top && !c.all && hereTopIcon && i !== hereShown.length - 1 }" :aria-label="c.top && !c.all && hereTopIcon ? c.name : undefined" :aria-current="i === hereShown.length - 1 && !note ? 'page' : undefined" :data-tip="c.top && !c.all ? (noServer() ? 'All your notes' : 'All your notes · right-click to nickname this server') : undefined" v-bind="c.top ? dropProps(null, false, 'top') : {}" @click="c.top ? goTop() : goTo(c.id)" @contextmenu.prevent="c.top && !c.all && topMenu($event)">
                <Icon v-if="c.top && !c.all" :name="noServer() ? 'devices' : 'server'" :size="15" /><bdi>{{ c.name }}</bdi></button>
            </template>
            
          </nav>
          <span v-if="note.link && desk" class="nb-state nb-linkstate" :class="linked.state[note.id]" :data-tip="linked.why[note.id] || note.link.name"><Icon name="linkfile" :size="14" /><span class="nb-state-t">{{ LINKSTATE[linked.state[note.id]] ?? note.link.name }}</span></span>
          <!-- (R) a book isn't written in: its bar says what it is, not when it was saved (only when its file isn't on the server yet) -->
          <span v-else-if="desk && note.type === 'book' && noteStateKey !== 'file'" class="nb-state nb-bookstate"><span class="nb-state-t">{{ bookLine(note) }}</span></span>
          <span v-else-if="!note.link && noteStateKey === 'failed'" class="nb-state failed"><WhyNote :text="state[1]" :why="state[2]" /></span>
          <span v-else-if="desk && !blankNote(note)" class="nb-state" :class="noteStateKey" :data-tip="phone ? state[2] ? `${state[1]}. ${state[2]}` : state[1] : state[2]"><Icon :name="state[0]" :size="14" /><span class="nb-state-t">{{ state[1] }}</span></span>
          <!-- a computer: when the note changed, in its own bar beside its saved state (R: not in the app's top bar) -->
          <span v-if="desk && hereEdited && !hereNoEdit && noteStateKey === 'saved' && note.type !== 'book'" class="nb-edited">{{ hereEdited }}</span>
          <template v-if="desk">
            <span v-if="lockOf(note).value !== 'none'" class="nb-chip"><Icon name="lock" :size="12" />Locked</span>
            <span v-else-if="note.enc" class="nb-chip"><Icon name="shield" :size="12" />Encrypted</span>
            <span v-if="note.link" class="nb-chip"><Icon name="linkfile" :size="12" />Linked file</span>
            <span v-else-if="!noServer() && !offlineOf(note).value" class="nb-chip"><Icon name="cloud" :size="12" />Online only</span>
          </template>
          <span class="grow" />
          <button v-if="desk && note.type === 'plain' && !preview && !note.link" class="ib" aria-label="Add a picture" data-tip="Add a picture" @click="picker.click()"><Icon name="image" :size="18" /></button>
          <button v-if="source" class="btn tonal sm" @click="source = false">Back to the note</button>
          <button v-if="desk && !shut(note) && !note.sealed && note.type !== 'book'" class="ib nb-copybtn" :class="{ done: copiedId === note.id }" :aria-label="copiedId === note.id ? 'Copied' : 'Copy note'" :data-tip="copiedId === note.id ? 'Copied' : desk ? `Copy note · ${MOD}+Shift+C` : 'Copy note'" @click="copyNote(note)"><Transition name="nb-swap" mode="out-in"><Icon :key="copiedId === note.id ? 'c' : 'p'" :name="copiedId === note.id ? 'check' : 'copy'" :size="18" /></Transition></button>
          <button v-if="!source && !shut(note) && note.type !== 'book' && !(stack && barFold >= 3)" class="ib nb-viewbtn" :class="{ on: viewing }" :aria-pressed="viewing" :aria-label="viewing ? 'Viewing. Edit this note' : 'View this note'" :data-tip="`${viewing ? 'Edit' : 'View'} · ${MOD}+E`" @click="setViewing(!viewing)"><Icon :name="viewing ? 'edit' : 'eye'" :size="18" /></button>
          <button v-if="!source && !(stack && barFold >= 2)" class="ib nb-pinbtn" :class="{ on: note.pinned }" :aria-pressed="!!note.pinned" :aria-label="note.pinned ? 'Pinned. Unpin this note' : 'Pin this note to the top'" :data-tip="note.pinned ? 'Unpin' : 'Pin to the top'" @click="editNote(note.id, { pinned: !note.pinned }, { touch: false })"><Icon name="pin" :size="18" /></button>
          <button v-if="desk && !overlay" class="ib nb-detbtn" :class="{ on: detailsPanel }" :aria-pressed="detailsPanel" aria-label="Details" :data-tip="`Details · ${MOD}+.`" @click="setDetailsPanel(!detailsPanel)"><Icon name="info" :size="18" /></button>
          <button v-if="note.type === 'book' && !shut(note)" class="ib nb-olbtn" aria-label="Contents" data-tip="Contents" @click="bookEl?.openPanel('contents')"><Icon name="toc" :size="18" /></button>
          <button v-if="!shut(note) && note.type !== 'book' && !(stack && barFold >= 1)" class="ib nb-olbtn" :class="{ on: showOutline }" :aria-pressed="desk && outlineRoom ? showOutline : null" :aria-haspopup="desk && outlineRoom ? null : 'menu'" :aria-label="desk && outlineRoom ? (showOutline ? 'Hide the outline' : 'Show the outline') : 'Outline'" :data-tip="desk ? `Outline · ${MOD}+Shift+O` : 'Outline'" @click="desk && outlineRoom && heads.length ? setOutline(!outlineOn) : outlineMenu($event)"><Icon name="toc" :size="18" /></button>
          <button v-if="!source && !shut(note) && !note.sealed" ref="findBtn" class="ib nb-findbtn" :class="{ on: findOpen }" :aria-expanded="note.type === 'book' ? null : findOpen" :aria-label="note.type === 'book' ? 'Search in the book' : findOpen ? 'Close find' : 'Find in this note'" :data-tip="note.type === 'book' ? 'Search in the book' : `Find · ${MOD}+F`" @pointerdown="findFromHere" @click="findOpen ? closeFind(true) : openFind(false)"><Icon name="find" :size="18" /></button>
          <button v-if="stack && !solo" class="ib nb-recent" :aria-label="`Open notes (${recentCount})`" data-tip="Open notes" aria-haspopup="dialog" @click="openNotesOn = true"><Icon name="opennotes" :size="22" /><span v-if="recentCount" class="nb-recent-n" aria-hidden="true">{{ recentCount > 9 ? "9+" : recentCount }}</span></button>
          <button class="ib" aria-label="More for this note" data-tip="More" aria-haspopup="menu" @click="noteMenu($event, note, below($event))"><Icon name="more" :size="18" /></button>
          <input ref="picker" type="file" accept="image/*" multiple hidden @change="insertPictures($event.target.files); $event.target.value = ''" />
          <!-- (R) find in the note: a small box under its button, over the note (it pushes and moves nothing) -->
          <Transition name="findpop"><FindBar v-if="findOpen && !shut(note) && note.type !== 'book'" ref="findBar" :key="note.id" :info="findInfo" :replacing="findReplacing" :can-replace="canReplace" :start="findStart"
                 @find="onFind" @step="onFindStep" @replace="(r) => onReplace(r)" @replace-all="(r) => onReplace(r, true)" @close="closeFind(true)" @replacing="(v) => (findReplacing = v)" @undo="onFindUndo" /></Transition>
        </div>
        </Teleport>
        <div v-if="desk" class="nb-oldock"><Transition :css="false" @enter="olIn" @leave="olOut">
          <nav v-if="showOutline" class="nb-outline" aria-label="Outline">
            <p class="nb-outline-h">Outline</p>
            <button v-for="h in heads" :key="h.i + ':' + h.text" class="nb-outline-i" :class="['l' + h.depth, { on: h.i === outAt }]" :aria-current="h.i === outAt ? 'location' : null" :data-tip="h.text.length > 28 ? h.text : null" @click="goHead(h)"><bdi>{{ h.text }}</bdi></button>
          </nav>
        </Transition></div>
        <div v-if="shut(note)" class="n-empty nb-thin"><Icon name="lock" :size="28" /><p><b>This note is locked.</b></p>
          <button class="btn tonal sm" @click="open(note.id)"><Icon name="unlock" :size="15" />Unlock</button></div>
        <div v-else-if="note.link && note.thin" class="n-empty nb-thin"><Icon :name="linked.state[note.id] === 'reading' ? 'linkfile' : 'info'" :size="28" />
          <p><b>{{ note.link.name }}</b></p><p>{{ linked.state[note.id] === "reading" ? "Opening it…" : linked.why[note.id] || "It opens from where it's kept." }}</p>
          <button v-if="linked.state[note.id] === 'failed'" class="btn tonal sm" @click="openLinked(note.id, { again: true })">Try again</button></div>
        <!-- (R) a book: the reader, in the note's place -->
        <template v-else-if="note.type === 'book' && !note.sealed && desk"><!-- the book's page: in the live books below --></template>
        <div v-else-if="note.type === 'book' && !note.sealed" :key="'bk' + note.id" class="nb-bookpage">
          <BookReader v-if="bookOf(note.body)?.kind" :key="bookOf(note.body).file" ref="phoneBook" :file="() => bookFile(note)" :kind="bookOf(note.body).kind" :place="note.id" :label="nameOf(note)" @chrome="(v) => (bookChrome = v)" @cant="bookCant" @broken="note.link && forgetFile(note)">
            <template #cant="{ missing }"><AddBookFile v-if="missing && !note.link" :id="note.id" /><button v-if="!missing" class="btn tonal sm" @click="saveBookFile(note)"><Icon name="download" :size="15" />Save the file</button><button class="btn ghost sm" @click="closeBook(note.id)">Close</button></template>
          </BookReader>
          <div v-else class="n-empty nb-thin"><Icon name="info" :size="28" /><p><b>This book can't be read here.</b></p></div>
        </div>
        <div v-else-if="note.thin" class="n-empty nb-thin"><Icon name="cloud" :size="28" /><p><b>{{ nameOf(note) }}</b> isn't kept on this device.</p><p>It opens when the server can be reached. To have it here without a connection, turn on Keep offline for it or its folder.</p></div>
        <div v-else :key="note.id" class="nb-page">
          <textarea ref="titleEl" class="nb-title" rows="1" :value="note.title" :readonly="viewing" :tabindex="viewing ? -1 : undefined" maxlength="200" placeholder="Title" aria-label="Title" dir="auto" enterkeyhint="next"
                    @beforeinput="titleKey" @input="onTitle" />

          <!-- (R, decision 11) a Markdown note: one editor holds and draws its text (marks dimmed, code tinted, a code block's
               lines in a code font, misspelt words underlined) -->
          <div v-if="note.type === 'plain' && !preview" class="nb-plainwrap">
          <MdEditor :key="note.id" ref="area" class="nb-plain" :value="note.body" :readonly="!!note.readonly" placeholder="Write in Markdown…" label="Note, in Markdown" :spellcheck="!ownChecker()"
                    @click="mdTap" @keydown="mdLinkKey" @blur="mdLinkBlur" @input="(v) => { mdText = v; save({ body: v }); mdSoon(); mdLinkLook(); }" @paste="onPaste" @dragover="$event.dataTransfer?.types.includes('Files') && $event.preventDefault()" @drop="onDrop" /></div>
          <textarea v-if="!(note.type === 'plain' && !preview) && source" class="nb-plain" :value="sourceText" readonly aria-label="This note's Markdown" dir="auto" @focus="$event.target.select()" />
          <NoteEditor v-else-if="!(note.type === 'plain' && !preview)" :key="note.id + note.type + (note.readonly ? 'r' : '')" :id="note.id" ref="editor" :body="note.body" :readonly="note.type === 'plain' || !!note.readonly" :viewing="viewing" :tickable="!note.readonly && !shut(note)" :pictures="!note.link" :label="nameOf(note)" @change="(body, id) => editNote(id, { body })" @tick="mdTick" @ready="nextTick(onReady)" />
        </div>
        <!-- (review) a computer: each book open in a tab stays open, so going back to its tab shows the page at once. The one
             shown is in its place; the others wait off the screen at the size they had, so nothing is laid out again -->
        <div v-if="liveBooks.length" class="nb-books">
          <div v-for="b in liveBooks" :key="'bk' + b.id" class="nb-bookpage" :class="{ asleep: b.id !== note.id }" :style="b.id !== note.id && bookSize[b.id] ? { width: bookSize[b.id].w + 'px', height: bookSize[b.id].h + 'px' } : null" :aria-hidden="b.id !== note.id ? 'true' : null" :inert="b.id !== note.id || null">
            <BookReader :key="bookOf(b.body).file" :ref="(el) => setBookEl(b.id, el)" :file="() => bookFile(b)" :kind="bookOf(b.body).kind" :place="b.id" :label="nameOf(b)" @cant="bookCant" @broken="b.link && forgetFile(b)">
              <template #cant="{ missing }"><AddBookFile v-if="missing && !b.link" :id="b.id" /><button v-if="!missing" class="btn tonal sm" @click="saveBookFile(b)"><Icon name="download" :size="15" />Save the file</button><button class="btn ghost sm" @click="closeBook(b.id)">Close</button></template>
            </BookReader>
          </div>
        </div>
      </template>
      <template v-else>
        <div class="n-rbar nb-emptybar" aria-hidden="true"></div>
        <div v-if="!desk" class="n-empty nb-none"><Icon name="edit" :size="28" /><p>Choose a note, or start a new one.</p></div>
        <div v-else class="nb-hello">
          <Icon name="edit" :size="26" class="nb-hello-ic" />
          <p class="nb-hello-t">No note open</p>
          <!-- (audit L-7) with nothing in the list, it doesn't ask for a pick there, and leaves the buttons to the list -->
          <p class="nb-hello-s">{{ listEmpty ? "Your notes will show in the list. Start one there, or with New note at the top." : "Pick one from the list, or start a new one." }}</p>
          <div v-if="!listEmpty" class="nb-hello-go"><button class="btn tonal sm" @click="add()"><Icon name="noteplus" :size="16" />New note</button><button class="btn ghost sm" @click="add('plain')"><Icon name="code" :size="16" />Markdown note</button></div>
          <p class="nb-hello-k"><kbd>N</kbd> new note <span aria-hidden="true">·</span> <kbd>{{ MOD }}+K</kbd> search <span aria-hidden="true">·</span> <kbd>{{ MOD }}+\</kbd> folders</p>
          <div v-if="lately.length && width >= 1100" class="nb-lately">
            <p>Lately</p>
            <button v-for="n in lately" :key="n.id" class="nb-lately-b" @click="open(n.id)"><Icon name="file" :size="15" /><bdi>{{ titleOf(n) }}</bdi><span>{{ ago(n.at, nowAt) }}</span></button>
          </div>
        </div>
      </template>
    </section>
    </Transition>
    <NoteSide v-if="beside" :id="beside" @close="win.split = null" @main="swapBeside" />
    <Transition :css="false" @enter="detsIn" @leave="detsOut">
      <aside v-if="desk && !overlay && detailsPanel && note && !beside" class="nb-detpanel"><NoteDetails v-bind="detailsOf(note)" panel @close="setDetailsPanel(false)" @open="open" /></aside>
    </Transition>
    <Teleport to="body"><Transition name="nb-spellpop">
      <div v-if="mdPop" class="nb-spellpop glass-pop" role="menu" :aria-label="`Spelling of ${mdPop.word}`" :style="{ left: mdPop.left + 'px', top: mdPop.top != null ? mdPop.top + 'px' : null, bottom: mdPop.bottom != null ? mdPop.bottom + 'px' : null }" @mousedown.prevent>
        <div class="nb-spell-list">
          <span v-if="mdPop.list === null" class="nb-spell-note">Looking…</span>
          <span v-else-if="!mdPop.list.length" class="nb-spell-note">No suggestions</span>
          <button v-for="x in mdPop.list ?? []" :key="x" type="button" role="menuitem" class="nb-spell-s" dir="auto" @click="mdUse(x)">{{ x }}</button>
        </div>
        <div class="nb-spell-acts">
          <button type="button" role="menuitem" class="nb-spell-a" @click="mdAdd"><Icon name="plus" :size="15" />Add word</button>
          <button type="button" role="menuitem" class="nb-spell-a" @click="mdIgnore">Ignore</button>
        </div>
      </div>
    </Transition></Teleport>
    <Teleport to="body">
      <div v-if="mdLink && mdLink.items.length" class="nb-slash nb-linkpick glass-pop" role="listbox" aria-label="Link to a note" :style="{ top: mdLink.top != null ? mdLink.top + 'px' : null, bottom: mdLink.bottom != null ? mdLink.bottom + 'px' : null, left: mdLink.left + 'px', maxHeight: mdLink.max + 'px' }" @mousedown.prevent>
        <p class="nb-slash-h">Link to a note</p>
        <button v-for="(x, i) in mdLink.items" :key="x.k" type="button" role="option" class="nb-slash-i" :class="{ on: i === mdLink.at, new: x.make }" :aria-selected="i === mdLink.at" @pointermove="mdLink.at = i" @click="mdLinkUse(x)"><Icon :name="x.icon" :size="17" /><span class="nb-lp-t" dir="auto">{{ x.label }}</span><small v-if="x.sub" class="nb-lp-f" dir="auto">{{ x.sub }}</small></button>
      </div>
    </Teleport>
    <Teleport to="body"><Transition name="nb-detpop">
      <div v-if="popNote" class="nb-detpop" :class="{ sheet: phone }" @pointerdown.self="detailsPop = null" @keydown.esc.stop="detailsPop = null">
        <div v-trap ref="detBox" class="nb-detpop-box glass-pop" role="dialog" aria-modal="true" aria-label="Details" tabindex="-1" v-focus @touchstart="detSwipe.onStart" @touchmove="detSwipe.onMove" @touchend="detSwipe.onEnd" @touchcancel="detSwipe.onEnd"><NoteDetails v-bind="detailsOf(popNote)" @close="detailsPop = null" @open="(id) => { detailsPop = null; open(id); }" /></div>
      </div>
    </Transition></Teleport>
    <UpdateNotice v-if="!solo && !shows(0) && !(stack && lvl === 2)" bar @settings="emit('settings', 'about')" />
    <Transition name="nb-fset"><FolderSettings v-if="editing && folderOf(editing)" :id="editing" @close="editing = null" /></Transition>
    <Transition name="nb-files"><RecentlyDeleted v-if="trashOpen && pageReady.trash" @close="trashOpen = false" /></Transition>
    <Transition name="nb-files"><OpenNotes v-if="openNotesOn" :ids="openIds" :current="lvl === 2 || !stack ? win.nitem : null" :title="(id) => titleOf(noteById(id))" :where="(id) => pathName(noteById(id)?.folder) || 'All notes'" :shut="(id) => shut(noteById(id))"
      @close="openNotesOn = false" @open="(id) => { openNotesOn = false; open(id); }" @shut="shutNote" @shut-all="shutAll" @menu="openRowMenu" /></Transition>
    <Transition name="nb-files"><VersionHistory v-if="versionsOf && pageReady.versions" :id="versionsOf" @close="versionsOf = null" /></Transition>
    <Transition name="nb-files"><SaveShared v-if="shared" :key="shared.key" :item="shared" :folder="inFolder ?? null" :next="afterShared" @close="sharedDone" @saved="sharedSaved" /></Transition>
    <Palette v-if="palette" :commands="palCommands" @close="palette = null" @run="palRun" />
    <Transition name="nb-files"><OutsideBook v-if="outside" :key="outside.id" :file="outside.file" :kind="outside.kind" :folders="outsideFolders" :saving="outsideSaving" :tabbed="desk" @close="closeOut()" @save="saveOutside" /></Transition>
    <Transition name="nb-files"><FileBrowser v-if="browsing && pageReady.files" :folder="filesFor" @close="browsing = false" @open="(id) => { browsing = false; open(id); }" @folder="(id) => { browsing = false; pick(id); }" /></Transition>
    <!-- (R, decision 18) rename in place: an edit box right over the name, in the name's own font -->
    <input v-if="renaming.kind" ref="renameEl" v-model="renaming.value" class="nb-rename" :dir="renaming.dir" :maxlength="renaming.kind === 'f' ? 80 : 200" spellcheck="false" autocomplete="off"
      :aria-label="renaming.kind === 'f' ? 'Folder name' : 'Note name'" :placeholder="renaming.kind === 'f' ? 'Folder name' : 'Untitled'"
      :style="{ left: renaming.box.left + 'px', top: renaming.box.top + 'px', width: renaming.box.width + 'px', height: renaming.box.height + 'px', ...renaming.font }"
      @keydown.enter.prevent="endRename(true)" @keydown.esc.stop.prevent="endRename(false)" @keydown.stop @blur="endRename(true)" @pointerdown.stop @contextmenu.stop />
    <div v-if="warmEd" class="nb-warm" aria-hidden="true" inert><NoteEditor id="warm" body="<p>Warm</p>" :readonly="true" @ready="warmDone" /></div>
  </div>
</template>
