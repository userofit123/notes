<script setup>
import { computed, defineAsyncComponent, markRaw, nextTick, onMounted, onUnmounted, reactive, ref, shallowRef, toRaw, watch, TransitionGroup, effect } from "vue";
import Icon from "../Icon.vue";
import WhyNote from "../WhyNote.vue";
import UpdateNotice from "../app/UpdateNotice.vue";
import { phone } from "../../core/device.js";
import { isAndroidApp, isWeb, MOD } from "../../core/platform.js";
import { lazy } from "../../core/stale.js";
import { useDrawer } from "./useDrawer.js";
import { useRowGlide } from "./useRowGlide.js";
import { useBack } from "../../core/back.js";
import { popupRules, leaveScreen } from "../../core/popups.js";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";
import { ask, askText, askChoice } from "../../core/ask.js";
import { longPress, openMenu, groups, menu, justOpened } from "../../core/menu.js";
import { haptic } from "../../core/haptic.js";
import { forApp, typing } from "../../lib/appKeys.js";
import { ago } from "../../lib/when.js";
import { byEdited, findNotes, losesWords, nameOf, snippet, textDir, hitText, markWords } from "../../lib/notebook.js";
import { finder, fold } from "../../lib/fold.js";
import { linkChoices, linksTo, mdLinkQuery, nameRank } from "../../lib/noteLinkFind.js";
import { tagsOf, tagTree, under, retag } from "../../lib/tags.js";
import { toast, notes, dismissToast } from "../../stores/notes.js";
import { saveSettings, setNoteHere, accountNow } from "../../stores/notebook.js";
import { refreshUpdate } from "../../core/update.js";
import { accounts, activeAccount, thisDevice } from "../../core/accounts.js";
import { animate, moves, motionMs, EASE } from "../../core/motion.js";
import { ownChecker, spelling, mistakes, suggestions, addWord, ignoreWord, WORD } from "../../core/spell.js";
import { sheetSpelling, spellSheet } from "../../lib/spellSheet.js";
import { unlinkNote, unlinkFolder, notebook, ensureNotebook, syncNotebook, liveNotes, noteById, editNote, newNote, wordless, unwritten, dropEmpty, deleteNote, undelete, forUndo, waitsOn, saveFolder, deleteFolder, addPicture, templateNotes, noteFromTemplate, saveAsTemplate, todayName, reviveFolder, reviveDeleted } from "../../stores/notebook.js";
import { noServer } from "../../core/server.js";
import { setPref, serverName } from "../../core/prefs.js";
import { ancestors, canNest, descendants, roomInside, canTakeFolders } from "../../lib/folders.js";
import { effective, ownSet, DIRS, dirLabels } from "../../lib/settings.js";
import FolderSettings from "./FolderSettings.vue";
import NoteDetails from "./NoteDetails.vue";
import NoteSide from "./NoteSide.vue";
import OpenNotes from "./OpenNotes.vue";
import SaveShared from "./SaveShared.vue";
import { onIncoming, fileFromApp, arrivals, arrived, nextTurn, heldFor } from "../../core/incoming.js";
import OutsideBook from "./OutsideBook.vue";
import Palette from "./Palette.vue";
import FindBar from "./FindBar.vue";
import NoteRow from "./NoteRow.vue";
import NoteBlock from "./NoteBlock.vue";
import { rowBlocks } from "../../lib/rowBlocks.js";
import { scrollPane } from "../../lib/scrollPane.js";
import BookCover from "./BookCover.vue";
import { bookOf, bookShown, KINDS, sizeText, pickAccept, isBookName, cantSay } from "../../lib/books.js";
import { bookFile, addBook, bookHere, bookState, bookWaits, bookKind, addNote } from "../../stores/notebook.js";
// (R) the reader loads only when a book is opened (foliate-js, PDF.js)
const BookReader = defineAsyncComponent(() => import("./BookReader.vue"));
const AddBookFile = defineAsyncComponent(() => import("./AddBookFile.vue"));
import { linked, openLinked, refreshFolder, copyIntoNotes, forgetFile } from "../../core/linked.js";
import { isShut, lockOf, lockToOpen, mayAsk, maySoon } from "../../stores/notebook.js";
import { theme } from "../../core/theme.js";
import { ownFor, vault } from "../../core/vault.js";
import { openLock, quoted, setLock, needKey } from "../../core/locks.js";
import { importFiles, pickFiles } from "../../core/importFiles.js";
import { arriving } from "../../core/arrive.js";
import { saveFile, fileName } from "../../lib/saveFile.js";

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
const blankId = ref(null); // the blank note Notes opened on (startBlank)

const root = ref(null), width = ref(1200), searchEl = ref(null), titleEl = ref(null), editor = ref(null), area = ref(null), picker = ref(null);
let ro, tick;
const nowAt = ref(Date.now());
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

const stack = computed(() => phone.value || width.value < 720);
// A computer: one top bar across the window (where you are, search, the view, Settings, New note, the window's
// buttons), the folders down the side, then the notes and the open note. Under 1200px the folders slide over the
// notes from the top bar's ☰ instead of taking room beside them; wider, ☰ shows or hides them (this device remembers).
const desk = computed(() => !stack.value && !props.solo);
// (R2) under 900px the folders slide over the notes; wider, each view's sidebar sits beside the note
const float = computed(() => desk.value && width.value < 900);
const overlay = computed(() => stack.value || float.value);
const SIDE = "notes:side";
const sideHidden = ref(localStorage.getItem(SIDE) === "hidden");
// (R3) The sidebar is one block: the tree; the folders and their notes; the explorer. ☰ slides the whole block out to
// the left and back in, as one piece: what's in it never moves, fades or redraws, and the note beside only gets wider
// or narrower. A keyboard shortcut is instant. (Each pane is pushed out by its margin in turn, first one then the next,
// along one shared timing, so together they move as one block.)
let animTimer = null, sliding = [];
const gliding = ref(false), sideSlide = ref(false);
// (R) while the panes slide, sizes read from the page (the note's width, the list header's, the tab row's) wait until the
// slide ends: each change redrew the whole notes screen under the moving panes, on every frame, which stalled the slide
const afterGlide = new Map();
const glideSet = (r, v) => { if (gliding.value) afterGlide.set(r, v); else r.value = v; };
watch(gliding, (g) => { if (g) return; for (const [r, v] of afterGlide) typeof r === "function" ? r() : (r.value = v); afterGlide.clear(); });
const PANE_MS = 220, PANE_EASE = EASE.inOut2; // (audit C-3) the motion tokens' on-screen move
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off";
const sidePanes = () => [...(root.value?.querySelectorAll(":scope > :is(.n-nav, .n-list)") ?? [])].filter((el) => !el.classList.contains("gone") && !el.classList.contains("nb-drawer") && el.getBoundingClientRect().width > 0);
function settle(ms) { clearTimeout(animTimer); gliding.value = true; animTimer = setTimeout(() => (gliding.value = false), ms + 60); }
async function slideSide(instant = false) {
  for (const a of sliding) a.cancel();
  sliding = [];
  root.value?.classList.remove("sliding");
  const hiding = !sideHidden.value;
  if (instant || still()) { sideSliding = false; return flipSide(); }
  // (review) what waits for the slide (the tabs' fit, the widths the bars read, the list's wide layout) waits for its
  // real end, not a fixed time: the slide can start a few frames late and take longer on a slow computer
  clearTimeout(animTimer); gliding.value = true; sideSlide.value = true; sideSliding = true;
  if (!hiding) {
    flipSide(); await nextTick();
    // (review) everything takes its final layout now, while the panes are still out of view (the list's header on one
    // line or two, the note bar's widths, the tabs' fit), so nothing changes after the slide's last frame
    slimSide.value = false; await nextTick();
    settleSizes(); await nextTick();
  }
  const panes = sidePanes(), ws = panes.map((el) => el.getBoundingClientRect().width), W = ws.reduce((t, w) => t + w, 0) || 1;
  let at = 0;
  sliding = panes.map((el, i) => {
    const a = at / W, b = (at + ws[i]) / W, off = `${-ws[i]}px`;
    at += ws[i];
    // the margin pulls the pane (and the panes after it) in; once a pane is fully out of view it keeps going left
    // with the block (translate), so every pane stays joined to its neighbour the whole way, both ways
    // (R) all of it moves by layout (margin and left), none by the compositor's own moves (translate): on a real
    // screen those two run apart, which let the tabs start before the sidebar; this way every part moves in one step
    const rest = `${-(W - at)}px`;
    let kf = [{ marginInlineStart: "0px", left: "0px", offset: 0 }, { marginInlineStart: "0px", left: "0px", offset: a }, { marginInlineStart: off, left: "0px", offset: b }, { marginInlineStart: off, left: rest, offset: 1 }];
    if (!hiding) kf = kf.reverse().map((k) => ({ ...k, offset: 1 - k.offset }));
    return el.animate(kf, { duration: motionMs(PANE_MS), easing: PANE_EASE, fill: "both" });
  });
  // the view switch over the leftmost column goes and comes with it
  const vb = viewbarEl.value;
  if (vb && panes.length) {
    const b0 = ws[0] / W, off = `${-ws[0]}px`;
    let kf = [{ marginLeft: "0px", offset: 0 }, { marginLeft: off, offset: b0 }, { marginLeft: off, offset: 1 }];
    if (!hiding) kf = kf.reverse().map((k) => ({ ...k, offset: 1 - k.offset }));
    if (!hiding) vb.style.display = "";
    sliding.push(vb.animate(kf, { duration: motionMs(PANE_MS), easing: PANE_EASE, fill: "both" }));
  }
  // the tab row: with the sidebar away it starts after ☰ (52px), with it in view at 8px. It moves there along the
  // same slide, in the last 44px of it, so the tabs glide to their place and never jump at the end
  const top = root.value?.querySelector(":scope > .nb-top");
  if (top && panes.length && W > 44) {
    const c = (W - 44) / W;
    let kf = [{ paddingInlineStart: "8px", offset: 0 }, { paddingInlineStart: "8px", offset: c }, { paddingInlineStart: "52px", offset: 1 }];
    if (!hiding) kf = kf.reverse().map((k) => ({ ...k, offset: 1 - k.offset }));
    sliding.push(top.animate(kf, { duration: motionMs(PANE_MS), easing: PANE_EASE, fill: "both" }));
  }
  const run = sliding;
  // (review) showing it, the panes are drawn first where the slide starts (that first frame can take a while: the list
  // is drawn then), and only then do all the parts set off together: started at once, the slide was most of the way
  // done by the time that frame showed, so it looked like a snap
  // (review) while it slides, the panes are layers of their own and the note keeps its drawing to itself, so each frame
  // costs less and more of them reach the screen
  root.value?.classList.add("sliding");
  for (const a of run) a.pause();
  if (!hiding) {
    // (three frames: the screen can show a frame a step after it's made, and the panes' first drawing is the slow one)
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
    if (run !== sliding) return;
  }
  // (review) every part is moved together, frame by frame, by the time gone, but never more than an eighth of the way in
  // one frame: on a slow computer (or a busy moment) each frame takes longer, and the slide still shows at least 8 steps
  // (a little slower) instead of jumping most of the way at once. At full speed nothing changes (each step is about a 13th)
  await new Promise((done) => {
    let t = 0, last = performance.now();
    const step = (now) => {
      if (run !== sliding) return done();
      t = Math.min(PANE_MS, t + Math.min(now - last, PANE_MS / 8)); last = now;
      for (const a of run) a.currentTime = t;
      if (t >= PANE_MS) done(); else requestAnimationFrame(step);
    };
    requestAnimationFrame((now) => { last = now; requestAnimationFrame(step); });
  });
  if (run !== sliding) return; // (pressed again meanwhile: that one carries on from here)
  // (review) the last step is drawn first; the work that waited for the slide (the list's wide layout, the tabs' fit)
  // comes in the frame after it, so the slide never stands still just short of its end
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  if (run !== sliding) return;
  if (hiding) { flipSide(); await nextTick(); }
  for (const a of run) a.cancel();
  sliding = [];
  root.value?.classList.remove("sliding");
  // (the sizes read while it moved were in-between ones: they're dropped, and the final ones read now, the same as
  // what showing already set, so nothing changes now)
  afterGlide.clear();
  sideSliding = false; sideSlide.value = false; gliding.value = false;
  if (!sideHidden.value) slimSide.value = false;
  settleSizes();
}
// the sizes the bars and the list header are laid out by, read from the page at once (the same as the watchers read)
function settleSizes() {
  const box = (el) => { if (!el) return null; const cs = getComputedStyle(el), r = el.getBoundingClientRect(); return r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth); };
  const rw = box(readEl.value); if (rw != null) readW.value = rw;
  const he = hereEl.value && (desk.value && hereEl.value.parentElement ? hereEl.value.parentElement : hereEl.value); const hw = box(he); if (hw != null) hereW.value = Math.round(hw);
  const lw = box(lheadEl.value); if (lw != null) lheadW.value = Math.round(lw);
  // (R) the tabs follow the room they have on every frame of the slide, so they're read as it goes, not ahead of it
  if (!sideSliding) tabsFit();
}
function toggleSide(e) {
  if (overlay.value) { drawer.value = !drawer.value; return; }
  slideSide(!e?.type || e.type === "keydown");
}
// A view switch changes what's in the block, in place: the new view's panes are there at once and what's in them fades
// in; the switch itself, the foot (Files, Settings) and the top bar don't change. Where the block's width changes (the
// tree is narrower), its edge moves to the new width, with the note beside it; nothing comes in from a side.
// (audit L15/L16) The sidebar's right edge moves by moving a pane, never by changing its width, so what's in it never
// reflows. The notes' column beside the leftmost one slides in from under it, or back under it. Explorer (one pane)
// keeps its width and is cut along its right edge, with the note beside it following that edge. (The sliding column
// is cut where the leftmost one ends, so it never shows through the frosted column above it.)
function moveEdge(pane, dx, closing) {
  const under = pane.previousElementSibling?.classList.contains("n-nav") && !pane.previousElementSibling.classList.contains("gone");
  let kf = under
    ? [{ marginInlineStart: "0px", clipPath: "inset(0 0 0 0)" }, { marginInlineStart: `${-dx}px`, clipPath: `inset(0 0 0 ${dx}px)` }]
    : [{ marginInlineEnd: "0px", clipPath: "inset(0 0 0 0)" }, { marginInlineEnd: `${-dx}px`, clipPath: `inset(0 ${dx}px 0 0)` }];
  if (!closing) kf = kf.reverse();
  if (under) { const nav = pane.previousElementSibling; nav.style.zIndex = "4"; nav.style.position = "relative"; setTimeout(() => { nav.style.zIndex = ""; nav.style.position = ""; }, PANE_MS + 40); }
  return pane.animate(kf, { duration: motionMs(PANE_MS), easing: PANE_EASE, fill: closing ? "forwards" : "none" });
}
async function switchDesk(v) {
  if (sideHidden.value) { setView(v); slideSide(); return; }
  // (R "just do it like when i go from tab 2 to tab 1, the sidebar adjusts but shows") every switch is the one from
  // Panels to Tree: the sidebar stays in view the whole time, its left edge and the view switch over it never move, and
  // only its right edge moves when the width changes (Tree is the leftmost column alone; Panels is it plus the notes'
  // column; Explorer is one pane as wide as those two). What's inside changes in place, with no fade: nothing in the
  // sidebar goes blank or comes back. Narrower: the edge folds in first, then the new view is there; wider: the new view
  // is there at once and the edge opens out to the right
  const total = (els) => els.reduce((t, el) => t + el.getBoundingClientRect().width, 0);
  const was = sidePanes(), Tb = total(was);
  const listPx = listW.value || parseFloat(getComputedStyle(root.value).getPropertyValue("--nb-listw")) || 300;
  const Ta = v === "tree" ? navPx() : navPx() + listPx;
  if (!still() && was.length && Ta < Tb - 1) {
    settle(PANE_MS * 2);
    const last = was.at(-1), w = last.getBoundingClientRect().width, to = Math.max(0, w - (Tb - Ta));
    await moveEdge(last, w - to, true).finished.catch(() => {});
    setView(v); await nextTick();
    for (const a of last.getAnimations()) a.cancel();
    return;
  }
  setView(v);
  await nextTick();
  if (still()) return;
  const panes = sidePanes(), Tn = total(panes);
  settle(PANE_MS);
  // wider than before (from Tree): the sidebar's right edge glides out from where it was
  if (Tn > Tb + 1 && panes.length) {
    const last = panes.at(-1), w = last.getBoundingClientRect().width, from = Math.max(0, w - (Tn - Tb));
    moveEdge(last, w - from, false);
  }
}
function flipSide() {
  sideHidden.value = !sideHidden.value; localStorage.setItem(SIDE, sideHidden.value ? "hidden" : "shown");
}
// the folders aren't beside the notes (a phone, a narrower window, or hidden): a folder's subfolders show above its notes
// (the list's own layout for a hidden sidebar changes once the slide that shows the sidebar has ended, not as it starts:
// changing it then redraws the list under the moving panes and stalls the slide)
const slimSide = ref(sideHidden.value);
// (review) while the sidebar slides in, the list keeps its slim layout; it widens when the slide has really ended (a fixed
// timer fired in the middle of the slide once the slide started later and ran longer, and that relayout stalled it)
let sideSliding = false;
watch(sideHidden, (h) => { if (h) slimSide.value = true; else if (!sideSliding) slimSide.value = false; });
const slim = computed(() => desk.value && (float.value || slimSide.value));
// The view, this device's own: the folders down the side ("panel"), or folders and notes as tiles, one folder at a time
// ("browse", like a file browser), with the path to it along the top.
const VIEW = "notes:view";
const view = ref(["browse", "tree"].includes(localStorage.getItem(VIEW)) ? localStorage.getItem(VIEW) : "panel");
const browse = computed(() => view.value === "browse");
// A computer's sidebar can also be one column, a tree of folders with their notes in them ("tree"); then there is no
// list of notes beside it, except while searching. (A phone, or a narrow window, shows the list as usual.)
const tree = computed(() => view.value === "tree" && desk.value);
function setView(v, from) {
  view.value = v; localStorage.setItem(VIEW, v); if (v !== "panel" && win.nlevel === 0) win.nlevel = 1;
}
const onView = (e) => setView(e.detail);
addEventListener("notes:view", onView); // (Settings, Notes)
onUnmounted(() => removeEventListener("notes:view", onView));
// a link to another note (a [[link]] from Obsidian): it opens here
const openNoteLink = (e) => { if (noteById(e.detail)) open(e.detail); else toast("That note isn't here any more", { level: "warn" }); };
addEventListener("notes:open-note", openNoteLink);
// (review) a #tag tapped in a note: that tag's notes (on a phone, the list comes back into view)
const openTagLink = (e) => showTag(e.detail);
addEventListener("notes:open-tag", openTagLink);
onUnmounted(() => removeEventListener("notes:open-tag", openTagLink));
onUnmounted(() => removeEventListener("notes:open-note", openNoteLink));
// From the sidebar's switch. A computer: the panes change width into their new places (glide), the open note stays as
// it is. A phone: the whole list cross-fades from one look to the other (M-7).
const viewbarEl = ref(null);
const pendingView = ref(null); // (R) the switch's highlight moves on the press, with the change, not after it
const viewShown = computed(() => pendingView.value ?? view.value);
function switchView(v) {
  if (v === view.value) return;
  if (overlay.value && desk.value) drawer.value = false; // (D-11) the drawer makes way for the new view
  if (desk.value) { pendingView.value = v; return switchDesk(v).finally(() => { if (pendingView.value === v) pendingView.value = null; }); }
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off";
  setView(v);
  if (still) return;
  // (audit P-L3) a phone: the new look fades in where the old one was (a page cross-fade wasn't run while the menu
  // closed, so the list just swapped). The list's place doesn't move; only its contents change.
  nextTick(() => {
    const body = root.value?.querySelector(".n-list .nb-pullbody") ?? root.value?.querySelector(".n-list");
    body?.animate([{ opacity: 0, transform: "scale(.985)" }, { opacity: 1, transform: "none" }], { duration: motionMs(200), easing: EASE.out });
  });
}
const note = computed(() => noteById(win.nitem));
// A note opened beside the list comes in from just below, once: only when another note is opened, never on a save,
// a view switch or the sidebar showing or hiding (the note stays where it is; only its pane changes size).
watch(() => desk.value && note.value?.id, async (id, was) => {
  if (!id || id === was || was) return; // (one note to another: swapped, no motion)
  await nextTick();
  const page = root.value?.querySelector(".n-read:not(.nb-side) .nb-page");
  if (page && !still()) animate(page, [{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: EASE.out });
});
// On a phone the folders are a sidebar that slides over the notes (the button at the top left), not a page of their own.
const drawer = ref(false);
const lvl = computed(() => { const l = win.nlevel === 2 && !note.value ? 1 : win.nlevel; return browse.value || stack.value ? Math.max(1, l) : l; });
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
const dir = ref("fwd");
watch(() => win.nlevel, (n, o) => (dir.value = n > o ? "fwd" : "back"));
/* (R) the page that leaves must be gone when the move ends: end the move on a timer, not on the browser's own
   "transition ended" signal, which the Android WebView can skip (the old page then stayed on screen, half faded) */
const pushMs = () => { const ms = motionMs(dir.value === "fwd" ? 320 : 256) + 30; return { enter: ms, leave: ms }; };
const push = computed(() => (stack.value && !peeking.value && !peekQuiet.value ? (dir.value === "fwd" ? "m-push-fwd" : "m-push-back") : "n-none"));
// (R) A phone: swipe an open note to the right to go back. The note follows the finger with the list showing under
// it (a little to the left and dimmed, coming forward as the note goes), the same picture as the Back button's slide.
// Let go past a third of the way, or with a flick, and the note slides out; otherwise it springs back. Not while
// typing (the keyboard is up), selecting text, or in something that scrolls sideways (a table, code, a diagram).
const peeking = ref(false), peekQuiet = ref(false), peekHold = ref(false);
// (R) while a page leaves, the bar that comes stays unseen under the one going (which stays solid): they swap in the one
// task that takes the leaving page away, so no frame shows both bars, or neither
const barHold = ref(0);
// only for the Back and open slides: a swipe's end swaps the bars itself (peekEnd)
// (R: only the note moves) a note sliding in over the list, or away off it, carries its own ground under its page, as in
// a swipe, so the list under it never shows through the note: the ground starts under the bar, which stays put
function groundTop(el) {
  const g = el?.querySelector?.(":scope > .nb-peekground"), bar = el?.querySelector?.(":scope > .n-rbar"); if (!g || !bar) return;
  g.style.top = `${Math.round(bar.getBoundingClientRect().bottom)}px`;
  const t = getComputedStyle(document.body, "::before"); g.style.setProperty("--peek-tex", t.display === "none" ? "0" : t.opacity);
}
const groundGone = (el) => { const g = el?.querySelector?.(":scope > .nb-peekground"); if (g && !peekEls) g.style.top = ""; };
// (review 2b) on Back the bars swap when the note's slide really starts: the slide waits a frame or more for the screen
// to take it over, and until then the note's bar stays on top, so the list's bar never shows before the note moves
function barGo(el) {
  groundTop(el); if (push.value === "n-none") return;
  el.dataset.barHold = "1";
  const on = () => { if (el.dataset.barHold === "1" && !el.dataset.barOn) { el.dataset.barOn = "1"; barHold.value++; } };
  if (push.value !== "m-push-back" || still()) return on();
  requestAnimationFrame(() => {
    const a = [...el.children].filter((c) => !c.matches(".n-rbar, .nb-peekground")).flatMap((c) => c.getAnimations()).find((x) => x.playState !== "finished");
    if (a && a.pending) { a.ready.then(on, on); setTimeout(on, 200); } else on();
  });
}
function barGone(el) { if (el.dataset.barHold !== "1") return; delete el.dataset.barHold; if (el.dataset.barOn) { delete el.dataset.barOn; barHold.value = Math.max(0, barHold.value - 1); } }
let peek = null;
const NOSWIPE = "pre, table, .nb-tools, input:focus, textarea:focus, select, .nb-drawn, .ctx, [data-noswipe], .tableWrapper, .nb-find";
function peekStart(e) {
  if (!stack.value || lvl.value !== 2 || peeking.value || e.touches.length !== 1) return;
  const t = e.touches[0];
  if (e.target.closest?.(NOSWIPE) || document.documentElement.classList.contains("kb-open") || (window.visualViewport && window.visualViewport.height < innerHeight - 120)) return;
  peek = { x: t.clientX, y: t.clientY, dx: 0, on: false, v: 0, lt: performance.now(), lx: t.clientX };
}
function peekMove(e) {
  if (!peek) return;
  const t = e.touches[0], rtl = document.documentElement.dir === "rtl";
  const dx = (t.clientX - peek.x) * (rtl ? -1 : 1), dy = t.clientY - peek.y;
  if (!peek.on) {
    if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { peek = null; return; }
    if (dx < 14 || dx < Math.abs(dy) * 1.6) return;
    const sel = getSelection(); if (sel && !sel.isCollapsed) { peek = null; return; }
    peek.on = true; peek.x += 14 * (rtl ? -1 : 1); peeking.value = true;
  }
  e.preventDefault();
  const now = performance.now(), W = root.value.clientWidth;
  peek.v = ((t.clientX - peek.lx) * (rtl ? -1 : 1)) / Math.max(1, now - peek.lt); peek.lt = now; peek.lx = t.clientX;
  peek.dx = Math.max(0, Math.min(W, (t.clientX - peek.x) * (rtl ? -1 : 1)));
  peekPaint(peek.dx / W, rtl);
}
// (R "only the note swipes away, not the top bar") the finger moves the note's page only, as the Back button does: the
// panes stay where they are, the one top bar stays put (the note's fades as the list's comes in, in the same place), the
// list's page comes in from under the note, and the note's page carries its own ground so nothing shows through it
// Each frame sets only what moves or fades, on the few elements that do (a value set on the whole app made every frame
// restyle the whole note: a long note's swipe ran at a few frames a second on a slow phone)
let peekEls = null;
function peekFind() {
  const r = readEl.value, l = listEl.value; if (!r || !l) return null;
  const body = l.querySelector(":scope > .nb-pullbody"), lhead = body?.querySelector(":scope > .n-lhead");
  const ground = r.querySelector(":scope > .nb-peekground"), rbar = r.querySelector(":scope > .n-rbar");
  const els = {
    read: [...r.children].filter((x) => x !== rbar && x !== ground), rbar, ground,
    list: [...l.children].filter((x) => x !== body && !x.matches(".nb-fab, .nb-fab2")).concat(body ? [...body.children].filter((x) => x !== lhead) : []),
    lhead, lheadKids: lhead ? [...lhead.children] : [], fabs: [...l.querySelectorAll(":scope > :is(.nb-fab, .nb-fab2)")],
  };
  if (ground) {
    if (rbar) ground.style.top = `${Math.round(rbar.getBoundingClientRect().bottom)}px`;
    // the note's own ground is the wallpaper and its texture, as they are behind it at rest (the texture's strength comes
    // from the page's own layer, so it matches in every look)
    const t = getComputedStyle(document.body, "::before"); ground.style.setProperty("--peek-tex", t.display === "none" ? "0" : t.opacity);
  }
  return els;
}
function peekPaint(p, rtl = document.documentElement.dir === "rtl") {
  const el = root.value; if (!el) return;
  peekEls ??= peekFind(); if (!peekEls) return;
  const W = el.clientWidth, s = rtl ? -1 : 1, x = `${s * p * W}px 0`, clamp = (v) => String(Math.max(0, Math.min(1, v)));
  for (const e of peekEls.read) e.style.translate = x;
  // (R; layout audit L-1) the list under it stays put, full width and solid: only the note moves
  // (R) the top bar never fades, and it changes with the move, not after: it shows what letting go now would give, the
  // list's once the note is a third of the way out (letting go there closes it), the note's again if the finger goes back
  const toList = p >= 1 / 3;
  if (peekEls.lhead) peekEls.lhead.style.visibility = toList ? "" : "hidden";
  if (peekEls.rbar) peekEls.rbar.style.visibility = toList ? "hidden" : "";
  for (const e of peekEls.fabs) e.style.opacity = clamp((p - 0.4) * 1.7);
  const g = peekEls.ground;
  if (g) { g.style[rtl ? "right" : "left"] = `${p * W}px`; g.style.setProperty("--peek-sh", `${Math.round((1 - p) * 22)}%`); }
}
const peekClear = () => {
  const els = peekEls; peekEls = null; if (!els) return;
  for (const e of [...els.read, ...els.list, ...els.lheadKids, ...els.fabs, els.rbar, els.lhead, els.ground].filter(Boolean)) { e.style.translate = ""; e.style.opacity = ""; }
  if (els.lhead) els.lhead.style.visibility = "";
  if (els.rbar) els.rbar.style.visibility = "";
  if (els.ground) for (const k of ["left", "right", "top"]) els.ground.style[k] = "";
};
// the rest of the way (or back), on the finger's own curve, frame by frame
function peekTo(from, to, ms) {
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  return new Promise((res) => {
    if (!ms) { peekPaint(to); return res(); }
    const t0 = performance.now();
    const step = (now) => { const t = Math.min(1, (now - t0) / ms); peekPaint(from + (to - from) * ease(t)); if (t < 1) requestAnimationFrame(step); else res(); };
    requestAnimationFrame(step);
  });
}
async function peekEnd() {
  if (!peek) return;
  const { on, dx, v } = peek; peek = null;
  if (!on) return;
  const W = root.value.clientWidth, p = dx / W;
  const go = p > 1 / 3 || v > 0.5;
  const ms = still() ? 0 : Math.round((go ? 1 - p : p) * 300 + 80);
  await peekTo(p, go ? 1 : 0, ms);
  if (go) {
    // the note is off the screen: the bars swap in this one frame (the list's shows, the note's goes)
    if (peekEls?.lhead) peekEls.lhead.style.visibility = "";
    if (peekEls?.rbar) peekEls.rbar.style.visibility = "hidden";
    // the note is gone: the list takes its place with no second move, and the panes stay as they are (full width) until
    // the note's pane has gone (it left the list at half the screen for a frame or two: the two panes side by side)
    peekQuiet.value = true; dir.value = "back";
    win.nlevel = 1;
    // the panes stay as they are until the note's pane is really gone from the screen (on a slow phone its leave can end
    // after a fixed wait, and for that one frame the two panes sat side by side)
    await nextTick();
    await new Promise((res) => { const t0 = performance.now(); const step = () => { const r = readEl.value; if (!r || !r.getClientRects().length || performance.now() - t0 > 2000) res(); else requestAnimationFrame(step); }; requestAnimationFrame(step); });
    peeking.value = false; peekClear();
    await nextTick(); peekQuiet.value = false;
  } else {
    // sprung back: the list goes away under the note at once, with no leave of its own (it played one, its title fading
    // out over the note's)
    // (the panes stay laid over each other, and the note's ground stays under it, until the list has gone: side by side
    // for a frame, the list showed at half the screen)
    peekQuiet.value = true; peekHold.value = true; peeking.value = false;
    await nextTick();
    await new Promise((res) => { const t0 = performance.now(); const step = () => { const l = listEl.value; if (!l || !l.getClientRects().length || performance.now() - t0 > 2000) res(); else requestAnimationFrame(step); }; requestAnimationFrame(step); });
    peekHold.value = false; peekClear();
    await nextTick(); peekQuiet.value = false;
  }
}
const paneClass = (lv) => stack.value && lv > 0 && { "m-push-top": lvl.value === lv, "m-push-under": lvl.value === lv + 1 };
watch(overlay, (on) => { if (!on) drawer.value = false; });
// (in the tree, opening a folder only opens it there: the sidebar stays until a note is picked)
let keepDrawer = false;
watch(() => [lvl.value, win.nbox], () => { if (keepDrawer) { keepDrawer = false; return; } drawer.value = false; });
useBack(() => drawer.value, () => { drawer.value = false; });
const navScroll = ref(null);
// (audit P-L18, P-L20) the floating + steps aside while the list scrolls down, so it doesn't sit on rows being read or
// held, and comes back as soon as the list scrolls up or stops at the top
const fabAway = ref(false);
let fabY = 0;
function fabScroll(e) {
  const el = e.target; if (!(el instanceof Element) || !el.closest?.(".n-list")) return;
  const y = el.scrollTop; if (Math.abs(y - fabY) < 6) return;
  fabAway.value = y > fabY && y > 40; fabY = y;
}
onMounted(() => document.addEventListener("scroll", fabScroll, { capture: true, passive: true }));
// (audit P-M4) a phone: a tap on the empty part of a top bar scrolls that page back to its top
function barToTop(e) {
  if (!stack.value) return;
  const bar = e.target.closest?.(".n-lhead, .n-rbar"); if (!bar || e.target.closest("button, input, a, label, [role=button]")) return;
  const pane = bar.closest(".n-list, .n-read"); if (!pane) return;
  const sc = [pane, ...pane.querySelectorAll("*")].find((x) => x.scrollHeight > x.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(x).overflowY) && x.scrollTop > 0);
  sc?.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}
onMounted(() => root.value?.addEventListener("click", barToTop));
onUnmounted(() => document.removeEventListener("scroll", fabScroll, { capture: true }));
const navEl = ref(null), sideBtn = ref(null), topSideBtn = ref(null);
watch(drawer, async (on) => {
  await nextTick();
  if (on) navEl.value?.querySelector(".n-box[aria-current], .n-box")?.focus({ preventScroll: true });
  else if (overlay.value && navEl.value?.contains(document.activeElement)) (stack.value ? sideBtn : topSideBtn).value?.focus({ preventScroll: true });
});
// The sidebar's slide, drag and flick: useDrawer.js
const { swipeStart, swipeMove, swipeEnd, quietLeave, scrimEl, drawerDim, drawerMoving, drawerHooks, shownPart, moveDrawer } = useDrawer({ drawer, navEl, root, stack, overlay });

// ---- folders ----
// Folders, and subfolders one level down (a subfolder's parent is a top folder).
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
// folders in the order they were dragged into (order), then by name
const byOrder = (a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || byName(a, b);
const folders = computed(() => notebook.folders.filter((f) => !f.gone).sort(byOrder));
const folderOf = (id) => folders.value.find((f) => f.id === id);
const folderName = (id) => folderOf(id)?.name;
const parentOf = (id) => folderOf(id)?.parent ?? null;
const subsOf = (id) => folders.value.filter((f) => (f.parent ?? null) === id && (id === null || folderOf(id)));
// (R) your own folders first, then the folders linked from a disk, under their own heading: a folder copied into Notes
// and the same folder linked from the disk read as one folder twice when they were mixed together
const tops = computed(() => { const t = folders.value.filter((f) => !f.parent || !folderOf(f.parent)); return [...t.filter((f) => !f.link), ...t.filter((f) => f.link)]; });
const firstLinked = computed(() => tops.value.find((f) => f.link)?.id ?? null);
// Explorer's top level: your own folders, then the notes in no folder, then the linked folders under their heading
const tileFolders = computed(() => (xTop.value ? subList.value.filter((f) => !f.link) : subList.value));
const tileLinked = computed(() => (xTop.value ? subList.value.filter((f) => f.link) : []));
// "Work › Clients": a subfolder named with its folder
// a folder and the folders it's in, top first (folders go up to 8 levels deep: src/lib/folders.js)
const chainUp = (id) => (folderOf(id) ? [...ancestors(folders.value, id).reverse(), id] : []);
const canHold = (id) => roomInside(folders.value, id);
const pathName = (id) => (folderOf(id) ? chainUp(id).map((x) => folderName(x)).join(" › ") : null);
const inFolder = computed(() => (win.nbox.kind === "folder" && folderOf(win.nbox.id) ? win.nbox.id : null));
const pinnedBox = computed(() => win.nbox.kind === "pinned");
// (R, Round B) a tag's notes (lib/tags.js): every note with that #tag, or a tag inside it, wherever it's kept
const tagBox = computed(() => (win.nbox.kind === "tag" && win.nbox.tag ? win.nbox.tag : null));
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
// (Explorer) every note, whatever folder: its "All notes" tile. (Its top level is the notes in no folder.)
const everyBox = computed(() => browse.value && win.nbox.kind === "every");
// (Explorer) its top level: All notes and Pinned first, then the folders, then the notes in no folder
const xTop = computed(() => browse.value && !inFolder.value && !pinnedBox.value && !everyBox.value && !tagBox.value && !q.value.trim());
const boxName = computed(() => folderName(inFolder.value) ?? (tagBox.value ? `#${tagBox.value}` : pinnedBox.value ? "Pinned" : everyBox.value ? "All notes" : browse.value && !stack.value ? whereName.value : "All notes"));
// (D-9) one place lit in the sidebar at a time: All notes isn't, while Files is open or a note is lit in the tree
const allLit = computed(() => !inFolder.value && !pinnedBox.value && !tagBox.value && !browsing.value && !(tree.value && note.value));
// the path along the top of the browser: Notes › Work › Clients
const crumbs = computed(() => [{ id: null, name: "Notes" }, ...chainUp(inFolder.value).map((id) => ({ id, name: folderName(id) }))]);
// The notes as the list shows them (D-1): read without tracking each note, and taken in again when something that
// changes the list happens (a note added, deleted, moved, pinned, locked) at once, and a moment after typing stops for
// an edit (its time and words), so typing in a note doesn't redraw the whole list on every key.
const listTick = ref(0);
const bumpList = () => { listTick.value++; };
let softTimer = null;
// (every note's time and name are looked through again only after the pause, not on each key: with thousands of notes
// that was a good part of what a key cost. Nothing changed in them: the list isn't drawn again)
let editKey = "";
const edits = effect(() => { editKey = ""; for (const n of notebook.notes) editKey += `${n.at}${n.title?.length ?? 0}${n.title?.slice(0, 40) ?? ""}|`; },
  { scheduler: () => { clearTimeout(softTimer); softTimer = setTimeout(() => { const was = editKey; edits(); if (editKey !== was) bumpList(); }, 450); } });
onUnmounted(() => { clearTimeout(softTimer); edits.effect.stop(); });
watch(() => { let k = notebook.notes.length + ":"; for (const n of notebook.notes) k += `${n.id}${n.gone ? 1 : 0}${n.folder ?? ""}${n.pinned ? 1 : 0}${n.type}${n.enc ?? ""}${n.thin ? 1 : 0}${n.missing ? 1 : 0}${n.link ? 1 : 0}${n.sealed ? 1 : 0}${n.set?.lock ?? ""}|`; return k; }, () => { clearTimeout(softTimer); edits(); bumpList(); });
// (R2) The note being written in keeps its place in the lists and the tree while it's open: in "last edited" order it
// would jump to the top on every save. It takes its new place when another note is opened (or it's closed).
const held = ref({ id: null, at: 0 });
const atOf = (n) => (n.id === held.value.id ? held.value.at : n.at ?? 0);
watch(() => win.nitem, (id) => { const n = id && noteById(id); held.value = { id: n ? id : null, at: n?.at ?? 0 }; }, { immediate: true });
// (the blank note Notes opened on isn't listed before it's written in: the click that replaces it would move the rows
// under the pointer, and a double click then opened the next note)
const all = computed(() => { listTick.value; held.value; return toRaw(notebook.notes).filter((n) => !n.gone && !(n.id === blankId.value && unwritten(n))).sort((a, b) => (!!b.pinned - !!a.pinned) || atOf(b) - atOf(a) || (a.id < b.id ? -1 : 1)); });
// how many notes each folder holds, its folders' included: counted once per change, in one pass (D-1)
// (R2) One way of counting everywhere: a folder's number is the notes directly in it (its folders show as folders:
// "2 folders · 3 notes" in the headers, the folder rows and the tiles)
const counts = computed(() => {
  const m = new Map();
  for (const n of all.value) if (n.folder) m.set(n.folder, (m.get(n.folder) ?? 0) + 1);
  return m;
});
const countIn = (id) => counts.value.get(id) ?? 0;
// every folder in order, each with how deep it is (0: a top folder); `skipClosed` leaves out those in a closed folder
function folderRows(skipClosed) {
  const out = [];
  const walk = (f, lvl) => { out.push({ f, lvl }); if (!(skipClosed && closed.value.has(f.id))) for (const c of subsOf(f.id)) walk(c, lvl + 1); };
  for (const f of tops.value) walk(f, 0);
  return out;
}
const navRows = computed(() => folderRows(true));
// Motion for rows coming and going (a search, a folder opened in the tree): FLIP, short; none for very long lists,
// where measuring every row would cost more than it shows
const boxKey = computed(() => (win.nbox?.kind ?? "all") + ":" + (win.nbox?.id ?? ""));
// (layout audit L-1) the phone list's own arrival plays when what it holds changes in view (another folder, up a level),
// on the render that brings the new rows; not when the list comes back into view from a note
const listIn = ref(false); let listInT = 0, listInSkip = false;
watch(boxKey, () => { if (!stack.value || note.value || listInSkip) return; listIn.value = true; clearTimeout(listInT); listInT = setTimeout(() => { listIn.value = false; }, 600); });
// which way a folder change goes (M-6): into a folder inside ("in"), back up to one around it ("out"), or another ("swap")
const fdir = ref("swap");
watch(() => win.nbox?.id ?? null, (now, was) => {
  fdir.value = now && was && ancestors(folders.value, now).includes(was) ? "in" : was && (!now || ancestors(folders.value, was).includes(now)) ? "out" : "swap";
}, { flush: "sync" });
// (M-4) a row going out is held where it was (out of the flow), so the rows under it glide up as it fades
// The rows' glides: useRowGlide.js
const { readRows, glideRows, pinLeave } = useRowGlide({ root, navScroll });
const listEmpty = computed(() => !q.value.trim() && !list.value.length && !subList.value.length);
const rowMotion = computed(() => (list.value.length + subList.value.length > 150 ? "" : "nbl"));

const colorOf = (f) => { const c = f ? ownSet("folder", f).color : null; return Number.isInteger(c) ? `var(--fc${c})` : null; };
// Folders opened or closed in the side (which top folders show their subfolders), this device's own
const CLOSED = "notes:closed";
const closed = ref(new Set((() => { try { return JSON.parse(localStorage.getItem(CLOSED)) ?? []; } catch { return []; } })()));
function toggleOpen(id) { const s = new Set(closed.value), opening = s.has(id); unfold("f" + id, opening, () => { opening ? s.delete(id) : s.add(id); closed.value = s; localStorage.setItem(CLOSED, JSON.stringify([...s])); }); }
// a folder's lock (its own, or its folder's): asked before it opens
const folderLock = (id) => lockOf({ folder: id, set: {} });
const folderShut = (id) => { const l = folderLock(id); return (l.value === "app" && !vault.open.has(l.owner)) || (l.value === "own" && !ownFor(l)); };
// (N-60, N-61) Notes under a password of their own go somewhere else, or something goes where there is one: the passwords
// are asked for first, so the notes can be locked the new way. false: one wasn't given, and nothing moves.
// (fs: the folders that move; out: they stay or go, and only what's in them moves)
async function openToMove(ns, to = null, fs = [], out = false) {
  const live = ns.filter(Boolean), what = out ? "the notes" : fs.length ? quoted(folderName(fs[0])) : live.length > 1 ? `these ${live.length} notes` : live.length && !shut(live[0]) ? quoted(titleOf(live[0])) : "the locked note";
  for (const id of [...fs, ...(to ? [to] : [])]) { const l = folderLock(id); if (l.value === "own" && !(await openLock(l, quoted(folderName(l.owner) ?? folderName(id)), id === to ? `Type its password to move ${what} there.` : out ? "Type its password to move its notes." : l.owner === fs[0] ? "Type its password to move it." : `Type its password to move ${what}.`))) return false; }
  for (const n of live) {
    if (n.sealed && n.enc === 1 && !(await needKey("Type your Notes password to move it."))) return false;
    for (let k = 0; k < 3 && n.sealed && n.enc === 2; k++) if (!(await openLock(lockToOpen(n), lockOf(n).owner === n.id || !folderName(n.folder) ? "a note" : quoted(folderName(n.folder)), live.length > 1 ? "Type its password to move the notes." : "Type its password to move it."))) return false;
  }
  return true;
}
const lockedHere = (f) => f?.set?.lock === "app" || f?.set?.lock === "own";
async function pick(id) {
  const tag = typeof id === "string" && id.startsWith("tag:");
  if (!tag && id && id !== "pinned" && folderShut(id) && !(await openLock(folderLock(id), quoted(folderName(id))))) return;
  // (audit L-6) picked in a phone's sidebar: the new list is built and drawn under the sidebar first, then the sidebar
  // slides away over a list that's ready (no list building in the slide's frames, and no list fade the slide would hide)
  const fromDrawer = stack.value && overlay.value && drawer.value;
  if (fromDrawer) { keepDrawer = true; listInSkip = true; drawerMoving.value = true; }
  if (tag) { win.nbox = { kind: "tag", tag: id.slice(4) }; q.value = ""; win.nlevel = 1; }
  else {
    win.nbox = id === "pinned" ? { kind: "pinned" } : id === "every" ? { kind: "every" } : id ? { kind: "folder", id } : { kind: "all" }; q.value = ""; win.nlevel = 1; if (id && id !== "pinned") for (const a of ancestors(folders.value, id)) if (closed.value.has(a)) toggleOpen(a);
    if (id && id !== "pinned" && folderOf(id)?.link) refreshFolder(id);
  }
  if (fromDrawer) { await nextTick(); requestAnimationFrame(() => requestAnimationFrame(() => { keepDrawer = false; listInSkip = false; drawer.value = false; })); }
}
// locked again (Notes was away): a locked folder that's open goes back to All notes, a locked note closes
// (the folder that's open got its password on another device: it isn't empty, it's locked)
const shutHere = computed(() => !!inFolder.value && !q.value.trim() && folderShut(inFolder.value));
const onRelock = () => { if (inFolder.value && folderShut(inFolder.value)) win.nbox = { kind: "all" }; };
addEventListener("notes:relock", onRelock);
onUnmounted(() => removeEventListener("notes:relock", onRelock));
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
// (R, decision 18) Rename in place: a click on the open folder's name (or Rename, or F2 on a row) puts an edit box right
// over the name, in its own font and place; Enter or a click elsewhere keeps it, Esc puts it back. Nothing around moves.
const renaming = reactive({ kind: null, id: null, value: "", box: null, font: null, dir: "auto" });
const renameEl = ref(null);
let renameFrom = null; // the row a menu was opened from, so the box goes over that row's name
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
  renameFrom = null;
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
  const where = f.parent && folderOf(f.parent) ? folderName(f.parent) : "All notes";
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
const rowCls = (id, place) => [dropCls(id, place), menuFor.value === id && "menu-on"];
function folderMenu(e, f, opts) {
  if (!opts && e.type === "contextmenu" && !e.at && e.currentTarget?.getBoundingClientRect) {
    const r = e.currentTarget.getBoundingClientRect();
    opts = { at: { left: e.clientX, right: e.clientX, width: 0, top: r.top, bottom: r.bottom - 6, height: r.height } };
  }
  renameFrom = e?.currentTarget?.closest?.(".nb-fold, .nb-trow, .nb-tile, .nb-subrow, li, button") ?? null;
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
  { label: "Rename folder", icon: "edit", hint: desk.value ? "F2" : undefined, run: () => startRename("f", f.id, renameFrom) },
  "-",
  f.link ? { label: "Unlink folder…", icon: "unlink", danger: true, run: () => removeFolder(f) } : { label: "Delete folder…", icon: "trash", danger: true, run: () => removeFolder(f) },
].filter(Boolean), opts);
const below = (e) => ({ at: e.at ?? e.currentTarget?.getBoundingClientRect() ?? e.target?.getBoundingClientRect?.() }); // (M-13) a hold gives the button's place as e.at
// the folders as a menu, where there's no room for their own pane (subfolders under theirs)
// (R) the sidebar foot's theme menu: this device's light or dark look (Settings > Appearance has the same choice)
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
// (audit C-16d, CS-12) the same four choices, in the same words and order, as Settings › Appearance › Mode
const THEME_MODES = [["auto", "Auto", "auto"], ["light", "Light", "sun"], ["dark", "Dark", "moon"], ["schedule", "By the clock", "clock"]];
const themeIcon = computed(() => (THEME_MODES.find(([v]) => v === theme.mode)?.[2] ?? "clock"));
const themeMenu = (e) => openMenu(e, [
  ...THEME_MODES.map(([v, label, icon]) => ({ label, icon: theme.mode === v ? "check" : icon, run: () => (theme.mode = v) })),
], below(e));
const pickMenu = (e) => openMenu(e, [
  { label: "All notes", icon: inFolder.value ? "inbox" : "check", run: () => pick(null) },
  ...folderRows(false).map(({ f, lvl }) => ({ label: "   ".repeat(lvl) + f.name, icon: inFolder.value === f.id ? "check" : "folder", run: () => pick(f.id) })),
  "-",
  { label: "New folder…", icon: "folderplus", run: () => newFolder(null) },
  ...(inFolder.value ? [{ label: "This folder's settings…", icon: "settings", run: () => (editing.value = inFolder.value) },
    { label: "Rename folder", icon: "edit", hint: desk.value ? "F2" : undefined, run: () => startRename("f", inFolder.value) },
    { label: folderOf(inFolder.value)?.link ? "Unlink folder…" : "Delete folder…", icon: folderOf(inFolder.value)?.link ? "unlink" : "trash", danger: true, run: () => removeFolder(folderOf(inFolder.value)) }] : []),
].filter(Boolean), below(e));

// ---- the list ----
const q = ref("");
// Sorted as the folder (or the account) says: last edited, created, or by name. Pinned notes first.
const sortBy = computed(() => effective("sort", { folder: inFolder.value, folders: notebook.folders, account: notebook.settings }).value);
// (R, decision 18) and which way: newest first (A to Z by name), or the other way round. Pinned notes stay on top.
const sortDir = computed(() => (effective("dir", { folder: inFolder.value, folders: notebook.folders, account: notebook.settings }).value === "up" ? "up" : "down"));
const SORT_BY = {
  edited: (a, b) => atOf(b) - atOf(a),
  created: (a, b) => (b.created ?? 0) - (a.created ?? 0),
  name: (a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true }),
};
const sorter = (key, dir) => { const by = SORT_BY[key] ?? SORT_BY.edited, k = dir === "up" ? -1 : 1; return (a, b) => (!!b.pinned - !!a.pinned) || k * by(a, b); };
const sortOf = (folder) => { const o = { folder, folders: notebook.folders, account: notebook.settings }; return sorter(effective("sort", o).value, effective("dir", o).value); };
// the order and its direction, for the folder that's open (or every note)
const setOrder = (key, v) => (inFolder.value ? saveFolder(folderName(inFolder.value), inFolder.value, { set: { ...ownSet("folder", folderOf(inFolder.value)), [key]: v } }) : saveSettings({ [key]: v }));
const dirWords = computed(() => dirLabels(sortBy.value));
const orderItems = () => [
  ...Object.entries(sortLabel).map(([k, l]) => ({ label: l, icon: sortBy.value === k ? "check" : "blank", run: () => setOrder("sort", k) })),
  "-",
  ...DIRS.map((d) => ({ label: dirWords.value[d], icon: sortDir.value === d ? "check" : "blank", run: () => setOrder("dir", d) })),
];
// The notes shown: a search looks through every note. In the browser, only what's in the open folder (at the top:
// the notes in no folder); in the side view, All notes is every note, and a folder its own notes.
// what a locked note shows while it's shut: no name, no words
const shut = (n) => isShut(n);
const titleOf = (n) => (shut(n) ? "Locked note" : nameOf(n));
// (CS-17) the encrypted notes in what's shown (this folder's, or every note in All notes), not every one in Notes;
// while searching, the ones the search can't look into (in the open folder, if it searches there);
// rest: kept locked on this device, which doesn't remember the key (stores/notebook.js)
const sealedCount = computed(() => (!q.value.trim() ? list.value : qScope.value === "here" && inFolder.value ? visible.value.filter((n) => inTree(n.folder, inFolder.value)) : visible.value)
  .filter((n) => n.sealed && (n.enc === 1 || n.rest) && !n.gone).length);
const visible = computed(() => all.value.filter((n) => !(n.folder && folderShut(n.folder))));
// (audit P-M3) a search can stay in the open folder (and its folders) or tag, or look at titles only
const qScope = ref("all"); // "all" | "here" | "titles"
const qHere = computed(() => (inFolder.value ? folderName(inFolder.value) : tagBox.value ? "#" + tagBox.value : null));
watch(() => [inFolder.value, tagBox.value], () => { if (qScope.value === "here" && !qHere.value) qScope.value = "all"; });
function inTree(fid, top) { for (let f = fid, i = 0; f && i < 20; i++) { if (f === top) return true; f = notebook.folders.find((x) => x.id === f)?.parent ?? null; } return false; }
// (audit P-H3) in a big notebook the list waits for a short pause in typing before it searches again, so each key shows
// at once in the box; a small notebook searches on every key as before
const qFind = ref("");
let qWait = 0;
watch(q, (v) => { clearTimeout(qWait); if (!v.trim() || !qFind.value.trim() || visible.value.length < 400) qFind.value = v; else qWait = setTimeout(() => { qFind.value = q.value; }, 140); }, { flush: "sync" });
const list = computed(() => {
  const q = qFind;
  if (q.value.trim()) {
    let pool = visible.value.filter((n) => !shut(n));
    if (qScope.value === "here" && inFolder.value) pool = pool.filter((n) => inTree(n.folder, inFolder.value));
    else if (qScope.value === "here" && tagBox.value) pool = pool.filter((n) => under(tagsOf(n.body), tagBox.value));
    if (qScope.value === "titles") { const ws = fold(q.value).trim().split(/\s+/); return pool.filter((n) => ws.every((w) => fold(titleOf(n)).includes(w))); }
    return findNotes(pool, q.value);
  }
  const mine = tagBox.value ? (x) => !shut(x) && under(tagsOf(x.body), tagBox.value) : pinnedBox.value ? (x) => x.pinned : everyBox.value ? () => true : browse.value ? (x) => (x.folder && folderOf(x.folder) ? x.folder : null) === inFolder.value : (x) => !inFolder.value || x.folder === inFolder.value;
  return visible.value.filter(mine).sort(sorter(sortBy.value, sortDir.value));
});
// Pinned notes come first under their own heading, so pinning is something you can see; the rest under "Notes".
const pinnedCount = computed(() => all.value.filter((n) => n.pinned).length);
const sections = computed(() => {
  if (q.value.trim() || pinnedBox.value || tagBox.value) return [{ head: null, notes: list.value }];
  const pin = list.value.filter((n) => n.pinned), rest = list.value.filter((n) => !n.pinned);
  // (a folder with folders in it: its folders, then "Notes", so the two read as their own sections)
  return pin.length ? [{ head: "Pinned", notes: pin }, { head: "Notes", notes: rest }].filter((x) => x.notes.length) : [{ head: subList.value.length && rest.length ? "Notes" : null, notes: rest }];
});
// the sections as one flat list of rows, each with a key that stays the same whichever section it's in, so a search
// moves rows rather than replacing them (TransitionGroup)
const noteRowsAll = computed(() => sections.value.flatMap((sec) => [...(sec.head ? [{ key: "h-" + sec.head, head: sec.head }] : []), ...sec.notes.map((n) => ({ key: n.id, n, ver: n.at, pinSec: sec.head === "Pinned" || pinnedBox.value }))]));
// (D-1, N-4) Long lists (the list, the explorer's tiles, the tree) are drawn in steps: a screenful first, then the rest
// up to STEP once the panes stop moving, then more as they're scrolled near their end (a marker row). So opening
// a folder or switching views never makes one long frame, and the panes' glide stays smooth.
const STEP = 120, FIRST = 24;
function paged(reset, step = STEP) {
  const shown = ref(STEP), more = ref(null), ramping = ref(false);
  let raf = 0, seen = null;
  const ramp = () => {
    cancelAnimationFrame(raf);
    shown.value = FIRST; ramping.value = true;
    // the rest in one step once the panes have stopped moving: a list that moves its rows measures every row each
    // time it's drawn, so drawing it again on each frame of the glide is what made the long frames
    let calm = 0;
    const go = () => { if (gliding.value || drawerMoving.value) calm = 0; else if (++calm > 1) { shown.value = Math.min(STEP, shown.value + 32); if (shown.value >= STEP) { requestAnimationFrame(() => { ramping.value = false; }); return; } } raf = requestAnimationFrame(go); };
    raf = requestAnimationFrame(go);
  };
  watch(reset, ramp);
  watch(more, (el) => {
    seen?.disconnect();
    if (!el) return;
    // (looked for from the pane that scrolls: from the window, the margin doesn't count inside a pane, and the next rows
    // came only once the last one was in sight, which stopped the scroll there)
    const by = seen = new IntersectionObserver((e) => {
      if (!e.at(-1).isIntersecting) return;
      shown.value += step;
      nextTick(() => { by.unobserve(el); if (by === seen && more.value === el) by.observe(el); }); // still near: the next step
    }, { root: scrollPane(el), rootMargin: "1200px 0px" });
    seen.observe(el);
  });
  onUnmounted(() => { seen?.disconnect(); cancelAnimationFrame(raf); });
  return { shown, more, ramp, ramping };
}
// (paged in when a pane appears or a folder opens; never when a search changes the rows of a pane that's showing,
// so those rows keep their motion)
const rowsPage = paged(() => [boxKey.value, view.value, listLive.value], 20);
const shownRows = rowsPage.shown, moreEl = rowsPage.more, rowsRamping = rowsPage.ramping;
const tilesPage = paged(() => [boxKey.value, view.value, listLive.value]);
const tilesShown = tilesPage.shown, tilesMore = tilesPage.more;
const noteRows = computed(() => noteRowsAll.value.slice(0, shownRows.value));
// a list too long to move its rows (rowMotion) is drawn in blocks: drawn flat, each step of scrolling laid out every row
// so far, up to a second with 5,000 notes on a slow phone
const blocks = computed((was) => (rowMotion.value ? [] : rowBlocks(noteRowsAll.value, was)));
const blocksShown = computed(() => blocks.value.filter((b) => b.at < shownRows.value));
const moreRows = computed(() => (rowMotion.value ? noteRowsAll.value.length > noteRows.value.length : blocks.value.length > blocksShown.value.length));
// What a note is, at a glance: small marks after its time (each with words for screen readers)
function marks(n) {
  const out = [];
  if (n.type === "plain") out.push({ text: "MD", label: "Markdown" });
  // (R) a book: its kind (EPUB, PDF, CBZ…)
  if (n.type === "book") { const b = bookShown(n); if (b?.kind) out.push({ text: KINDS[b.kind].badge, label: KINDS[b.kind].label }); }
  if (lockOf(n).value !== "none") out.push({ icon: shut(n) ? "lock" : "unlock", label: shut(n) ? "Locked" : "Lock open" });
  else if (n.enc) out.push({ icon: "shield", label: "Encrypted" });
  if (n.link) out.push({ icon: "linkfile", label: `Linked: ${n.link.name}` });
  else if (!offlineOf(n).value && !noServer()) out.push({ icon: "cloud", label: "Online only: not kept on this device" });
  return out;
}
// Pull to refresh (phone, as in Calendar): a pull down from the top of the list draws it down after the finger, with the
// refresh icon turning in the room above; let go far enough and the list springs back while the icon spins until the
// notes are fetched again and a newer Notes has been looked for (and taken, when there is one).
const listEl = ref(null), pullBody = ref(null);
const PULL_AT = 64;
const pull = ref({ y: 0, on: false, held: false, turn: 0, at: "list" });
let pullFrom = null;
// (R) the same pull works on an open note: from its top, with the keyboard closed and nothing picked in its text (a
// drag there is choosing words, not pulling), so it never fires while scrolling the note or dragging over its text
const keyboardUp = () => { const a = document.activeElement, vv = window.visualViewport; return !!a?.closest?.("input, textarea, [contenteditable=true], [contenteditable='']") && (!vv || vv.height < window.innerHeight * 0.85); };
function pullStart(e, at = "list") {
  pullFrom = null;
  if (!stack.value || e.touches.length !== 1 || drawer.value) return;
  const sc = at === "note" ? readEl.value : listEl.value;
  if (sc && sc.scrollTop > 0) return;
  if (at === "note" && (keyboardUp() || !(window.getSelection()?.isCollapsed ?? true) || e.target.closest?.(".n-rbar, .nb-find, button, a"))) return;
  pullFrom = { x: e.touches[0].clientX, y: e.touches[0].clientY, sc, at, bar: sc?.querySelector(at === "note" ? ":scope > .n-rbar" : ".n-lhead")?.offsetHeight ?? 0 };
}
function pullMove(e) {
  if (!pullFrom) return;
  const t = e.touches[0], dx = t.clientX - pullFrom.x, dy = t.clientY - pullFrom.y;
  if (!pull.value.on) {
    // (M-9) a move down at the top is the pull's from the first pixel, before the browser starts its own scroll
    if (dy > 0 && dy >= Math.abs(dx) && (pullFrom.sc?.scrollTop ?? 0) <= 0 && e.cancelable) e.preventDefault();
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    if (dy <= 0 || dy < Math.abs(dx) * 1.2 || (pullFrom.sc?.scrollTop ?? 0) > 0 || (pullFrom.at === "note" && !(window.getSelection()?.isCollapsed ?? true))) { pullFrom = null; return; }
    pull.value = { ...pull.value, on: true, at: pullFrom.at, bar: pullFrom.bar }; pullFrom.y = t.clientY; return;
  }
  if (e.cancelable) e.preventDefault();
  const d = Math.max(0, t.clientY - pullFrom.y);
  pull.value = { ...pull.value, y: Math.round(d < PULL_AT * 1.5 ? d * 0.55 : PULL_AT * 0.825 + (d - PULL_AT * 1.5) * 0.25) };
}
// (review) let go far enough: the page settles a little lower and stays there, the spinner turning in the room above it
// (never over the title), until the refresh is done; then both glide back up together. Not far enough: it glides back.
const PULL_HOLD = 52;
const pullEase = ref(false);
let easeT = 0;
const easeFor = (ms) => { clearTimeout(easeT); pullEase.value = true; easeT = setTimeout(() => { pullEase.value = false; }, ms); };
function pullEnd() {
  if (!pull.value.on) { pullFrom = null; return; }
  const from = pull.value.y, go = from >= PULL_AT * 0.75;
  pullFrom = null;
  easeFor(go ? 60_000 : 400);
  pull.value = { ...pull.value, y: go ? PULL_HOLD : 0, on: false, turn: Math.round(from * 4) };
  if (go) holdPull();
}
async function holdPull() {
  if (pull.value.held) return;
  pull.value = { ...pull.value, held: true };
  const t0 = Date.now();
  try { refreshUpdate().catch(() => {}); await syncNotebook(); }
  catch { toast("Couldn't refresh your notes", { message: "The server isn't answering. You're seeing the notes kept on this device.", level: "warn" }); }
  finally { setTimeout(() => { easeFor(400); pull.value = { ...pull.value, held: false, y: 0 }; }, Math.max(0, 700 - (Date.now() - t0))); }
}
// (R) the bars stay where they are: only what is under them follows the finger, and the mark turns just under the bar
const pullStyle = computed(() => {
  const p = pull.value, k = Math.min(1, p.y / (PULL_AT * 0.75)), top = { top: (p.bar ?? 0) + "px" };
  // (R "only the icon should spin") the disc and its shadow never turn: the turn is the icon's alone (--pull-turn)
  if (p.on) return { ...top, opacity: k, transform: `translate(-50%, ${p.y / 2 - 19}px) scale(${0.6 + 0.4 * k})`, transition: "none", "--pull-turn": `${Math.round(p.y * 4)}deg` };
  return p.held ? { ...top, opacity: 1, transform: `translate(-50%, ${PULL_HOLD / 2 - 19}px)`, "--pull-turn": `${p.turn}deg` } : { ...top, opacity: 0, transform: "translate(-50%, -19px) scale(.6)", "--pull-turn": `${p.turn}deg` };
});
const bodyShift = computed(() => (pull.value.y && pull.value.at === "list" ? { "--pull-y": pull.value.y + "px" } : null));
const noteShift = computed(() => (pull.value.y && pull.value.at === "note" ? { "--pull-y": pull.value.y + "px" } : null));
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
const sortLabel = { edited: "Last edited", created: "Created", name: "Name" };
// The list's ⋮: how it looks and in what order, and the open folder's own things
const listMenu = (e) => openMenu(e, [
  { label: "View", seg: [{ label: "List", on: !browse.value, run: () => switchView("panel") }, { label: "Tiles", on: browse.value, run: () => switchView("browse") }] },
  { label: "Sort by", seg: Object.entries(sortLabel).map(([k, l]) => ({ label: l, on: sortBy.value === k, run: () => setOrder("sort", k) })) },
  { label: "Order", seg: DIRS.map((d) => ({ label: dirWords.value[d], on: sortDir.value === d, run: () => setOrder("dir", d) })) },
  "-",
  { label: inFolder.value && canHold(inFolder.value) ? "New folder here…" : "New folder…", icon: "folderplus", run: () => newFolder(inFolder.value && canHold(inFolder.value) ? inFolder.value : null) },
  ...newItems(inFolder.value, inFolder.value ? " here" : ""),
  { label: "Import files or books…", icon: "import", run: () => openFiles(inFolder.value) },
  ...(inFolder.value ? [bringItem(inFolder.value), "-", { label: "Folder settings…", icon: "sliders", run: () => (editing.value = inFolder.value) },
  ] : []),
  "-",
  { label: "Settings", icon: "settings", run: () => emit("settings") },
], { at: e.currentTarget?.getBoundingClientRect?.() });
// The folders inside the open one, shown above its notes where the side doesn't list them (the browser, a narrow window)
// A folder's own folders, above its notes: in every view (R: "I should see all subfolders in it, and all the notes in it,
// both in their own section"), except the tree, which shows them in the sidebar.
// (R) the phone's search looks in folders too: the folders whose names match come first, above the notes
const qFolders = computed(() => { const t = fold(q.value).trim(); return t ? folders.value.filter((f) => !f.gone && !folderShut(f.id) && fold(f.name).includes(t)).slice(0, 8) : []; });
const subList = computed(() => (q.value.trim() ? qFolders.value : pinnedBox.value || everyBox.value || tagBox.value ? [] : browse.value ? (inFolder.value ? subsOf(inFolder.value) : tops.value) : inFolder.value && !tree.value ? subsOf(inFolder.value) : []));
const summary = (f) => { const n = countIn(f.id), s = subsOf(f.id).length; return [s ? `${s} ${s === 1 ? "folder" : "folders"}` : "", `${n} ${n === 1 ? "note" : "notes"}`].filter(Boolean).join(" · "); };
// Kept on this device or not: the note's own choice, else its folder's, else the account's (Settings, Notes)
const offlineOf = (n) => effective("offline", { note: n, folder: n.folder, folders: notebook.folders, account: notebook.settings });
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
let nextInTab = false;
function newTabNote() { nextInTab = true; Promise.resolve(add()).finally(() => { nextInTab = false; }); }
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
let tabHoldRaf = 0, tabCap = null, tabOverRow = false, tabCapT = 0;
// the tabs still waiting in ▾ come back (sliding in, the row moving with them) once the pointer isn't on the row
function freeCap() { if (tabCap == null || tabOverRow) return; const before = tabPlaces(), ends = endPlaces(); tabCap = null; nextTick(() => slideRow(before, ends)); }
function rowIn(on) { tabOverRow = on; if (!on) freeCap(); }
function freeCapSoon() { clearTimeout(tabCapT); tabCapT = setTimeout(freeCap, motionMs(TAB_MS) + 400); }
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
const itemClick = (e, id) => { if (selecting.value) return selToggle(id); const own = e.ctrlKey || e.metaKey || e.button === 1; return open(id, { tab: own, preview: !own && desk.value }); };
// (R) a double click on a note in the list opens it fully, in a tab of its own
const itemFull = (id) => { if (!selecting.value && desk.value) open(id, { tab: true }); };
function keepTab(id) { if (previewTab.value === id) previewTab.value = null; }
// (R) a click in the note, or writing in it, makes its preview tab a tab of its own (a blank note: only writing does)
const noteUsed = () => { if (!unwritten(note.value)) keepTab(win.nitem); };
// and so does a change made from the bar or a menu
watch(() => [previewTab.value, previewTab.value && noteById(previewTab.value)?.at], ([id, at], [was, wasAt] = []) => { if (id && id === was && wasAt && at !== wasAt) previewTab.value = null; });
// what a row of the list asks of the page (one object, so a row's props stay the same between draws: NoteRow.vue)
const rowFx = { click: (e, id) => itemClick(e, id), full: (id) => itemFull(id), tab: (id) => open(id, { tab: true }), menu: (e, n) => noteMenu(e, noteById(n.id) ?? n), drag: (e, n) => noteDrag(e, n),
  title: (n) => titleOf(n), shut: (n) => shut(n), path: (id) => pathName(id), marks: (n) => marks(n),
  // (audit P-M1) a phone: swipe a row right to pin or unpin it, left to delete it (with Undo)
  pin: (n) => editNote(n.id, { pinned: !n.pinned }, { touch: false }), del: (n) => remove(noteById(n.id) ?? n),
  picked: (n) => selecting.value && sel.value.has(n.id), selecting: () => selecting.value };
// beside: a second note next to the open one, where there's room
win.split ??= null;
const besideRoom = computed(() => !stack.value && !props.solo && width.value >= 1100);
const beside = computed(() => (besideRoom.value && win.split && win.split !== win.nitem && noteById(win.split) ? win.split : null));
function openBeside(id) { if (!win.nitem || win.nitem === id) open(id); else win.split = id; }
function swapBeside() { const was = win.nitem; open(win.split); win.split = was; }
// a window of its own: the desktop app opens one; a browser, a new tab with only that note
function openWindow(id) {
  if (window.notesApp?.noteWindow) window.notesApp.noteWindow(id);
  else window.open(`${location.pathname}#note=${id}`, "_blank", "noopener");
}
// (R) Open notes: a phone keeps the notes you opened (the list behind its Open notes button), a computer its tabs.
// Close one (its ✕, a swipe on a phone, middle-click or Ctrl+W on a tab), Close others, Close all. Closing only takes a
// note off the list: it stays in its folder, with everything typed in it. Closing the note on screen shows the next
// open note, or the list when none is left.
const openNotesOn = ref(false);
// (review, R) the phone's note bar has the same buttons on every note: which ones fit is decided by the screen's width
// alone, never by how long the note's place or edit time is (those are cut with … instead). On narrower screens the
// least-used buttons move into ⋮, one at a time: Outline, then Pin, then View, then Open notes.
const barFold = ref(0);
// (review) the widths below were set for the edit time as it is drawn with the app's own fonts (BAR_REF px for the longest
// one). A computer or phone whose fonts draw it wider (another font setting, or its own fallback fonts) needs that much
// more room before a button stays on the bar, so the time is never cut. Measured once per font, never per note.
const BAR_REF = 100;
let barFont = "", barText = 0;
function barLongest() {
  const cs = getComputedStyle(document.documentElement);
  const font = `400 ${cs.getPropertyValue("--fs-label").trim() || "12px"} ${cs.fontFamily}`;
  if (font === barFont) return barText;
  const c = (barLongest.c ??= document.createElement("canvas").getContext("2d")); c.font = font;
  const day = new Date(2026, 8, 30).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  barFont = font; barText = Math.max(...["Edited 59 min ago", "Edited 23 h ago", "Edited Yesterday", `Edited ${day}`].map((t) => c.measureText(t).width));
  return barText;
}
function fitBar() {
  const w = root.value?.clientWidth ?? innerWidth, more = Math.max(0, Math.ceil(barLongest() - BAR_REF)) + 84; // (R) + the find button (its 44px, and the room the place and edit time keep)
  barFold.value = !stack.value ? 0 : w >= 412 + more ? 0 : w >= 372 + more ? 1 : w >= 300 + more ? 2 : w >= 270 + more ? 3 : 4;
}
const fontsCame = () => { barFont = ""; if (stack.value) fitBar(); };
document.fonts?.addEventListener?.("loadingdone", fontsCame);
onUnmounted(() => document.fonts?.removeEventListener?.("loadingdone", fontsCame));
watch(() => theme.fnt, () => { barFont = ""; nextTick(() => { if (stack.value) fitBar(); }); });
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

watch(() => [lvl.value, win.nitem], ([l], [was, id]) => { if (stack.value && was === 2 && l < 2 && id) dropEmpty(id); });
watch(() => win.nitem, () => { source.value = false; }, { flush: "sync" });
// A new note. type: the kind asked for (null: the folder's or Settings' kind); a folder's default template, if it has one
// (Folder settings › New notes start from), fills it in, unless a kind was asked for; template: start from this one.
// (R) "the general new note buttons should always add the new note to the root": it goes in a folder only when that
// folder's own button or menu asks (folder), never because a folder is being looked at. The list then shows where the
// note is: its folder, or All notes. blank: the one Notes opens on, always empty (no template), in the preview tab.
async function add(type = null, folder = null, template = null, { blank = false } = {}) {
  if (!blank) toStart = false;
  await ensureNotebook();
  if (!blank && !coming) keepEarly();
  q.value = "";
  if (folder && folder !== inFolder.value && !tree.value) await pick(folder);
  if (folder && tree.value) treeToggle(folder, true);
  if (!folder && !tree.value && !everyBox.value) win.nbox = { kind: "all" };
  const tid = template?.id ?? (type || blank ? "" : effective("template", { folder, folders: notebook.folders, account: notebook.settings }).value);
  const t = tid ? templateNotes().find((x) => x.id === tid) : null;
  const id = t ? noteFromTemplate(t, folder) : newNote({ type, folder });
  if (blank) blankId.value = id;
  open(id, { preview: blank });
  await nextTick();
  if (desk.value && !folder) root.value?.querySelector(".nb-tree .nb-tnote.on, .n-items .n-item.on, .nb-tile.on")?.scrollIntoView({ block: "nearest" });
  // (the blank note doesn't take the cursor from something already being typed in, or a dialog)
  const at = document.activeElement;
  if (blank && at && at !== document.body && (!early || typing({ target: at }) || inFront())) { putEarly(id); return id; }
  // a note from a template that fills in its own title: the cursor in its body; else in its (empty) title
  if (t && noteById(id)?.title) writeIn(id, "start"); else { titleEl.value?.focus({ preventScroll: true }); if (blank) window.notesKeyboardUp?.(); if (blank || coming) putEarly(id, true); }
  return id;
}
// (R) "The note app should always open on a blank note": opened with no note showing (on a phone: closed on the list),
// Notes starts on a blank one in no folder, the cursor in it; a note that was open shows again. Nothing of the blank
// note is kept or sent until something is written in it (stores/notebook.js: unwritten). It waits until the notes are
// read (on a new device: the server's first answer) and Notes is unlocked, and stays away when something else came
// first: a file, a share or the widget. Not in a window of its own (solo), nor in the screen checks that start on the list.
let toStart = !props.solo && !/[?&]e2e\b/.test(location.search);
let blankComing = false; // the blank note is being opened
let coming = false; // a new note or today's note, asked for from outside, is being opened
// what was typed before it was there (holdEarly); what was still held when Notes closed comes back at the next start
const HELD = "notes:held";
let early = "";
let heldBefore = ""; // (what came back from the last time: it goes back there if Notes closes again before it's in a note)
function heldBack() { if (props.solo) return; const was = localStorage.getItem(HELD); localStorage.removeItem(HELD); if (was && !mayAsk()) { early = was + early; heldBefore = was; } }
if (toStart) heldBack();
let openedOn = null; // the note that was open and shows again, until the person does something
const canStart = () => notebook.loaded && !notebook.firstPull && !vault.appLocked;
async function startBlank() {
  if (!toStart) return;
  toStart = false;
  if (note.value && (!stack.value || lvl.value === 2)) { openedOn = win.nitem; keepEarly(); return; }
  peekQuiet.value = true; // (a phone: there at once, not slid in over the list)
  blankComing = true;
  try { await add(null, null, null, { blank: true }); } finally { blankComing = false; }
  await nextTick(); peekQuiet.value = false;
}
watch(canStart, (ready) => { if (ready) startBlank(); }, { immediate: true, flush: "post" });
// The note that was open turns out to be deleted on another device, once the server answers: a blank one in its place, as
// long as the person did nothing yet (a click or a key: then what they see is theirs).
watch(note, (n, was) => { if (was && was.id === openedOn && n?.id !== was.id) { openedOn = null; if (!n) { toStart = true; if (canStart()) startBlank(); } } }, { flush: "post" });
const begun = (e) => { if (!/^(Shift|Control|Alt|Meta|AltGraph)$/.test(e.key ?? "")) openedOn = null; };
onMounted(() => { for (const t of ["pointerdown", "keydown"]) addEventListener(t, begun, true); });
onUnmounted(() => { for (const t of ["pointerdown", "keydown"]) removeEventListener(t, begun, true); });
// (R) "quickly able to write when i open the app": what's typed while the blank note is still due is held, in order, and
// put in it (its title; after Enter, its words). Not what goes to a text box, a dialog or the lock screen, not a shortcut
// with Ctrl, and not a letter still being put together (Japanese, accents). Nothing is held while the Notes password is,
// or may be, asked for (mayAsk): it could be the password. What was held by then is dropped. Until the notes are read it
// isn't always known (maySoon): what's typed is held on the page only, and dropped if the key turns out not to be here.
const inFront = () => !!document.querySelector(".menu-catch, .set-catch, .ask-catch, .nb-spanel-catch");
const blankDue = () => blankComing || coming || (toStart && !vault.appLocked && !((!stack.value || win.nlevel === 2) && (notebook.loaded ? note.value : win.nitem)));
const holds = (e) => blankDue() && !mayAsk() && !e.defaultPrevented && !typing(e) && !inFront() && !!root.value?.offsetParent;
function holdEarly(e) {
  if (!holds(e) || e.isComposing || e.keyCode === 229) return;
  if ((e.ctrlKey || e.metaKey || e.altKey) && !e.getModifierState("AltGraph")) return;
  if (/^(Enter| )$/.test(e.key) && e.target.closest?.("button, a, [role=button]")) return;
  if (e.key === "Backspace" && early) early = [...early].slice(0, -1).join("");
  else if (e.key === "Enter") early += "\n";
  else if ([...e.key].length === 1) early += e.key;
  else return;
  e.preventDefault(); e.stopImmediatePropagation();
}
function pasteEarly(e) {
  const text = e.clipboardData?.getData("text/plain");
  if (!text || !holds(e)) return;
  early += text.replace(/\r\n?/g, "\n");
  e.preventDefault(); e.stopImmediatePropagation();
}
function leaveEarly() { const sure = maySoon() ? heldBefore : early; if (sure.trim() && !props.solo && !mayAsk()) { try { localStorage.setItem(HELD, sure); early = ""; } catch { /* full */ } } }
const backAgain = (e) => { if (e.persisted) { heldBack(); if (!blankDue()) keepEarly(); } };
const EARLY = [["keydown", holdEarly], ["paste", pasteEarly], ["pagehide", leaveEarly], ["pageshow", backAgain]];
for (const [t, f] of EARLY) addEventListener(t, f, true);
onUnmounted(() => { for (const [t, f] of EARLY) removeEventListener(t, f, true); });
watch([mayAsk, () => notebook.loaded], ([asks]) => { if (asks) early = ""; }, { flush: "sync" });
// A title holds 200 letters: a longer first line goes on in the words, from its last space.
function titleFits(line) {
  if (line.length <= 200) return [line];
  const gap = line.lastIndexOf(" ", 200), at = gap > 0 ? gap : /[\uD800-\uDBFF]/.test(line[199]) ? 199 : 200;
  return [line.slice(0, at), line.slice(gap > 0 ? at + 1 : at)];
}
function putEarly(id, go = false) {
  if (!early) return;
  if (!noteById(id)) { keepEarly(); return; } // (the blank note made way meanwhile)
  const [line, ...more] = early.split("\n"), [title, ...over] = titleFits(line), rest = [...over, ...more], words = rest.join("\n"); early = "";
  if (title) { editNote(id, { title }); keepTab(id); }
  const t = titleEl.value;
  if (go && t) { t.value = title; t.setSelectionRange(title.length, title.length); }
  if (go && rest.length) toBody(words); else if (words.trim()) { editNote(id, { body: asBody(noteById(id), words) }); keepTab(id); }
}
// something else opens instead of the blank note: what was typed for it is a note of its own, never lost
// (nothing but spaces and Enter is no note)
async function keepEarly() { if (!early) return; await ensureNotebook(); if (early.trim()) putEarly(newNote({})); early = ""; }
async function comes(open) { coming = true; try { await open(); } finally { coming = false; keepEarly(); } }
// the desktop app, kept running: closing its window only hides it, so opening it again starts the same way
window.notesApp?.on?.("win-hidden", () => { if (props.solo) return; toStart = true; if (canStart()) startBlank(); });
// something from outside Notes opens: the untouched blank note makes way
function dropBlank(keep = true) {
  toStart = false; if (keep) keepEarly();
  const id = blankId.value;
  if (!id || win.nitem !== id || !unwritten(noteById(id))) return;
  if (!stack.value) return closeTab(id, { now: true });
  win.nlevel = 1; win.nitem = null; dropEmpty(id);
}
// (review RA-1) put the cursor in a note that was just opened to write in, once its editor is there (it's made a frame or
// two after the note opens), so what's typed lands in the note and never reaches the app's single-key shortcuts
function writeIn(id, where = "end") {
  let tries = 0;
  const go = () => {
    if (win.nitem !== id || tries++ > 90) return;
    const n = noteById(id);
    if (n?.type === "plain") { const a = area.value; if (a) { a.focus({ preventScroll: where !== "end" }); const at = where === "end" ? a.value.length : 0; a.setSelectionRange(at, at); return; } }
    else if (editor.value?.focus?.(where)) return;
    requestAnimationFrame(go);
  };
  requestAnimationFrame(go);
}
// (R) Today's note: the note named for today (2026-12-27) in a top folder named Daily (made when needed), from the
// Daily folder's template if it has one. Opened if it's there already.
async function openToday() {
  await ensureNotebook();
  const name = todayName();
  let daily = folders.value.find((f) => !f.gone && !f.parent && f.name.trim().toLowerCase() === "daily")?.id;
  const have = daily && visible.value.find((n) => n.folder === daily && (n.title ?? "").trim() === name);
  if (have) { if (tree.value) treeToggle(daily, true); else if (inFolder.value !== daily) await pick(daily); open(have.id); await nextTick(); return writeIn(have.id, "end"); }
  daily ??= saveFolder("Daily");
  const tid = effective("template", { folder: daily, folders: notebook.folders, account: notebook.settings }).value;
  const t = tid ? templateNotes().find((x) => x.id === tid) : null;
  if (tree.value) treeToggle(daily, true); else await pick(daily);
  const id = t ? noteFromTemplate(t, daily) : newNote({ folder: daily });
  editNote(id, { title: name, ...(t ? {} : { body: "" }) });
  open(id);
  await nextTick();
  writeIn(id, "end");
}
// a list of the templates to start a new note from (a menu by the button, or in the middle of the top for Ctrl+P)
const templateItems = (folder = null) => {
  const ts = templateNotes();
  if (!ts.length) return [{ label: "No templates yet: save a note as one from its menu", icon: "info", run: () => toast("No templates yet", { level: "tip", message: "Choose Save as a template in a note's menu, or put notes in a folder named Templates.", key: "tpl" }) }];
  return ts.map((t) => ({ label: t.title || "Untitled", icon: "template", run: () => add(t.type, folder, t) }));
};
function fromTemplate(e) {
  const fake = { preventDefault() {}, stopPropagation() {}, clientX: innerWidth / 2, clientY: 72, type: "click", detail: 1 };
  openMenu(e ?? fake, templateItems(), e ? below(e) : {});
}
// Where this list's notes are kept, named at the top of the phone's sidebar
const whereName = computed(() => (noServer() ? thisDevice : serverName(activeAccount()?.name)));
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
const browsing = ref(false); // the file browser (server and device files): FileBrowser.vue
// (R) opened from a folder's own menu, what's imported or linked there goes into that folder; opened from Files, into
// "Imported" and "Linked"
const filesFor = ref(null);
async function showFiles(folder = null) {
  if (folder && folderShut(folder) && !(await openLock(folderLock(folder), quoted(folderName(folder))))) return;
  filesFor.value = folder; browsing.value = true;
}
const bringItem = (folder) => ({ label: "Import or link here…", icon: "linkfile", run: () => showFiles(folder) });
const trashOpen = ref(false); // (R) Recently deleted: RecentlyDeleted.vue
const versionsOf = ref(null); // (R, Round B) Version history of this note: VersionHistory.vue
// (review 1, 3) each of these opens only once its code is here, through the component's own loader, so it's drawn whole
// on its first frame with its opening motion, as when it came with the app (0.1.25); a hover or a press on its button
// starts fetching it, so an early open on a slow machine hardly waits
const pageReady = reactive({ files: false, trash: false, versions: false });
const PAGES = { files: FileBrowser, trash: RecentlyDeleted, versions: VersionHistory };
const fetchPage = (k) => (pageReady[k] ? Promise.resolve() : (PAGES[k].__asyncLoader?.() ?? Promise.resolve()).catch(() => {}).then(() => { pageReady[k] = true; }));
watch(browsing, (v) => v && fetchPage("files"));
watch(trashOpen, (v) => v && fetchPage("trash"));
watch(versionsOf, (v) => v && fetchPage("versions"));
// a menu that opens may hold any of them (a note's Version history, the app menu's Files and Recently deleted)
watch(() => menu.open, (o) => { if (o) for (const k of ["versions", "trash", "files"]) fetchPage(k); });
// (audit D-B7) Files and Recently deleted take the same place: opening one closes the other, so neither opens behind
watch(trashOpen, (v) => { if (v) browsing.value = false; });
watch(browsing, (v) => { if (v) trashOpen.value = false; });
// (R, Round B) from outside Notes (core/incoming.js): Share from another app opens "Save to Notes"; the widget and the
// icon's shortcuts open a new note or today's note, ready to type
const shared = ref(null);
const asked = shallowRef(null); // { items, note }: what waits while the note asked for from outside is open (note: null, still opening)
watch(() => [asked.value, lvl.value, win.nitem], () => { const h = asked.value; if (h?.note && (lvl.value !== 2 || win.nitem !== h.note)) asked.value = null; });
onMounted(() => {
  if (props.solo) return;
  const stop = onIncoming((item) => {
    dropBlank(false);
    const open = item.kind === "today" ? openToday : item.kind === "new" ? add : null;
    // (a phone: what already waits would open over the note asked for, so it waits until that note is left)
    const hold = !desk.value && open && arrivals.length ? { items: new Set(arrivals), note: null } : null;
    if (hold) asked.value = hold;
    // (a book from outside would lie over the note: a phone closes it, a computer keeps its tab)
    if (desk.value) outside.value = null; else closeOut();
    if (open) comes(open).finally(() => { if (hold && asked.value === hold) asked.value = heldFor(hold, win.nitem, lvl.value); });
  });
  onUnmounted(stop);
});
watch(() => [list.value, subList.value], () => { if (rowMotion.value) readRows(); }, { flush: "pre" });
watch(() => [list.value, subList.value], () => { if (rowMotion.value) glideRows(); }, { flush: "post" });
// (audit P-H4) while typing a search the rows still fade out and in, but by script, all set up in one go: the list's own
// fades asked the page for its layout once per row (a 1.5-2.5 s stall on the first key on a phone)
function quickLeave(el, done) {
  const ms = motionMs(160); el.classList.add("nbl-leave-active");
  if (!ms) return done();
  el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: EASE.out, fill: "forwards" }).finished.then(done, done);
}
function quickEnter(el, done) {
  const ms = motionMs(220); if (!ms) return done();
  el.classList.add("nbl-enter-active");
  el.animate([{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: ms, easing: EASE.out }).finished.then(() => { el.classList.remove("nbl-enter-active"); done(); }, done);
}
const rowsQuick = ref(false);
let quickOff = 0;
watch(q, () => { rowsQuick.value = true; cancelAnimationFrame(quickOff); nextTick(() => { quickOff = requestAnimationFrame(() => { rowsQuick.value = false; }); }); }, { flush: "sync" });
const sharedDone = () => { arrived(toRaw(shared.value)); shared.value = null; };
const sharedSaved = (id) => { sharedDone(); open(id); };
// (R) a PDF or a book opened with Notes from outside: read at once, added only by "Save to Notes" (OutsideBook.vue)
const outside = ref(null); // { id, file, kind }: the one shown
// (review) a computer: each book opened from outside has its own tab, after the notes' tabs, marked as not in Notes yet;
// going to another tab hides it, its tab brings it back, its close (or Save to Notes) ends it
const outs = ref([]);
const outName = (o) => o.file.name.replace(/\.[^.]+$/, "") || "Book";
function showOut(o) { browsing.value = false; outside.value = o; }
function closeOut(o = outside.value) { if (!o) return; outs.value = outs.value.filter((x) => x.id !== o.id); if (outside.value?.id === o.id) outside.value = null; }
// a note's tab (or any note opened) takes the note's place back from a book opened from outside
watch(() => win.nitem, () => { if (desk.value && outside.value) outside.value = null; });
const outsideSaving = ref(false);
const outsideFolders = computed(() => folderRows(false).map(({ f, lvl }) => ({ id: f.id, name: f.name, lvl })));
// What came from outside, each in its turn (core/incoming.js arrivals): never while Notes is locked, and one thing at a
// time. Only a computer's books don't wait for each other: each has its tab.
let reading = false, ended = false;
const mustWait = () => ended || props.solo || !notebook.loaded || vault.appLocked;
const waiting = () => arrivals.filter((x) => !asked.value?.items.has(x));
async function nextArrival() {
  const item = mustWait() ? null : nextTurn(waiting(), { desk: desk.value, shared: shared.value, outside: outside.value, reading });
  if (!item) return;
  if (item.kind === "share") { dropBlank(true); shared.value = item; return; }
  reading = true;
  try { await openOutside(item); } finally { reading = false; }
  nextArrival();
}
onMounted(nextArrival);
onUnmounted(() => (ended = true));
watch(() => [arrivals.length, notebook.loaded, vault.appLocked, shared.value, outside.value, desk.value, asked.value], nextArrival, { flush: "post" });
// A phone's book from outside covers everything, so what waits for it to close is said, with a way on
let waitSaid = null;
const behind = computed(() => (desk.value || !outside.value || mustWait() ? 0 : waiting().length));
watch(() => [behind.value, outside.value?.id], ([n]) => {
  if (!n) { if (waitSaid) dismissToast(waitSaid); waitSaid = null; return; }
  waitSaid = toast(`${whatWaits(waiting(), "What you shared")} when you close this book`, { key: "waiting", level: "tip", action: { label: "Open now", run: () => closeOut() } });
});
const whatWaits = (list, aShare) => (list.length > 1 ? `${list.length} more open` : `${list[0].kind === "share" ? aShare : `“${list[0].files?.[0]?.name ?? "A book"}”`} opens`);
// "Save to Notes" says itself what opens after it (a phone's notices step back while a sheet is up)
const afterShared = computed(() => {
  const list = shared.value ? waiting().filter((x) => x !== toRaw(shared.value) && (x.kind === "share" || !desk.value)) : [];
  return list.length ? `${whatWaits(list, "Something else you shared")} when you close this.` : "";
});
async function openOutside(item) {
  const [it] = item.files;
  let file;
  try { file = item.files[0] = await fileFromApp(it); } catch (e) { console.warn("Notes: a file from outside didn't come:", e?.message); toast(`${it?.name ?? "The file"} couldn't be opened.`, { level: "error" }); return arrived(item); }
  const got = await bookKind(file).catch((e) => { console.warn("Notes: a file from outside couldn't be read:", e?.message); return null; });
  if (!got?.kind) { toast(`${file.name}: ${cantSay(got)}`, { level: "error" }); return arrived(item); }
  if (mustWait() || asked.value?.items.has(item)) return; // (locked, signed out or a note asked for meanwhile: it waits, read already)
  arrived(item);
  dropBlank(true);
  await nextTick(); // (a change of the open note puts the book shown away: that change comes first)
  const o = { id: "out-" + crypto.randomUUID(), file, kind: got.kind };
  if (desk.value) outs.value = [...outs.value, o];
  showOut(o);
}
async function saveOutside(folder) {
  const o = outside.value;
  if (!o || outsideSaving.value) return;
  outsideSaving.value = true;
  try {
    const got = await addBook(o.file, { folder, kind: o.kind });
    if (got?.error) { toast(got.error, { level: "error" }); return; }
    closeOut(o);
    open(got.id);
  } finally { outsideSaving.value = false; }
}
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
// on a computer it's a place in the window: going to a folder or a note leaves it
// (review) and Recently deleted, now in the note's place too, makes way the same: a note opened from the list shows
watch(() => [win.nbox, win.nitem, view.value], () => { if (desk.value) { browsing.value = false; trashOpen.value = false; } });
// typing a search shows the notes it finds, so Files makes way for them (R: "search isn't working" on the Files page)
watch(() => q.value.trim(), (v) => { if (v) browsing.value = false; });
// files dropped on the list: the same
const dropping = ref(false);
function onListDrop(e) {
  dropping.value = false;
  const files = [...(e.dataTransfer?.files ?? [])];
  if (!files.length) return;
  e.preventDefault();
  bringIn(files, inFolder.value);
}
const hasFiles = (e) => e.dataTransfer?.types?.includes("Files");
// Save as: a copy of the note as a file of the kind chosen
async function saveAs(n, format) {
  try {
    const { write, FORMATS } = await import("../../lib/docFiles.js");
    const blob = await write(n, format), f = FORMATS[format];
    await saveFile(fileName(nameOf(n), f.ext), blob, f.mime);
  } catch (e) { toast("The file wasn't saved", { message: e?.message ?? "", level: "error" }); }
}
// (R) a book: its file as it came (an EPUB stays an EPUB), and a new name for it
async function saveBookFile(n) {
  const b = bookOf(n.body);
  try {
    const f = await bookFile(n);
    if (!f || !b) throw new Error("It isn't on this device, and the server can't be reached now.");
    if (window.notesApp?.android && f.size > 60_000_000) throw new Error("It's too big to save from the phone app. Save it from Notes on a computer or in a browser.");
    const blob = f instanceof Blob ? f : await f.blob();
    await saveFile(fileName(nameOf(n), KINDS[b.kind]?.ext[0] ?? "book"), blob, KINDS[b.kind]?.mime ?? "application/octet-stream");
  } catch (e) { toast("The book wasn't saved", { message: e?.message ?? "", level: "error" }); }
}
async function renameBook(n) {
  const name = await askText("Rename the book", "", "Rename", { value: n.title ?? "" });
  if (name != null && name.trim()) editNote(n.id, { title: name.trim().slice(0, 200) }, { touch: false });
}
// Print, or save as PDF from the print window: only the note is printed
// (audit E-3) printing (or saving as PDF) lays the note out on its own, as a plain page under the body: printed inside
// the app's fixed, scrolling panes it was cut to the first page
let wholeNote = null, getReady = null, printDrawn = null, drawing = null, whole = null; // lib/wholeNote.js once it's here, and what it drew for the print
const loadWhole = () => import("../../lib/wholeNote.js").then((m) => { wholeNote = m.wholeNote; getReady = m.getReady; printDrawn = m.printDrawn; }).catch(() => null);
function printSheet() {
  if (document.getElementById("print-note")) return true;
  const page = root.value?.querySelector(":scope > .n-read:not(.nb-side) .nb-page"); if (!page) return false;
  const sheet = document.createElement("div"); sheet.id = "print-note";
  const copy = page.cloneNode(true);
  for (const x of copy.querySelectorAll("[contenteditable]")) x.removeAttribute("contenteditable");
  for (const x of copy.querySelectorAll(".nb-tools, .nb-pull")) x.remove();
  drawing = printDrawn?.(copy) ?? null;
  // a note's Markdown being written shows only the lines in sight: the whole note goes in its place, as View shows it
  // (its Markdown, where that can't be drawn yet)
  const md = copy.querySelector(".nb-plain"), text = plainWriting() ? area.value.value : source.value ? sourceText.value : note.value?.body ?? "";
  if (md) {
    whole = source.value ? null : wholeNote?.(text, { doneLast: !!accountNow.value.doneLast }) ?? null;
    const words = whole?.el ?? document.createElement("div");
    if (!whole) { words.className = "nb-printmd"; words.dir = "auto"; words.textContent = text; }
    (md.closest(".nb-plainwrap") ?? md).replaceWith(words);
  }
  sheet.append(copy); document.body.append(sheet); document.documentElement.classList.add("printing");
  return true;
}
function printDone() { whole?.done(); whole = null; document.getElementById("print-note")?.remove(); document.documentElement.classList.remove("printing"); }
// the browser's own Print (its menu) gets the same copy
addEventListener("beforeprint", printSheet); addEventListener("afterprint", printDone);
onUnmounted(() => { removeEventListener("beforeprint", printSheet); removeEventListener("afterprint", printDone); });
function printNote(n) {
  if (win.nitem !== n.id) open(n.id);
  setTimeout(async () => {
    await loadWhole();
    // pictures, diagrams and formulas first, so the copy has them at once (10 seconds at most)
    await Promise.race([getReady?.(plainWriting() ? area.value.value : note.value?.body ?? ""), new Promise((r) => setTimeout(r, 10000))]);
    printSheet(); await Promise.all([whole?.ready, drawing]); window.print();
  }, 300);
}
watch(() => win.nnew, (v) => { if (v) { win.nnew = false; add(); } }, { immediate: true });

// ---- the open note ----
// (R) View mode: a note shown as it reads, nothing to write in (no cursor, no formatting bar), links open on a click.
// The button beside Pin, or Ctrl+E (as in Obsidian), switches it; it stays as it was when another note opens. For a
// Markdown note, viewing is its preview.
const VIEWING = "notes:viewing";
const viewing = ref(localStorage.getItem(VIEWING) === "1");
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
function setViewing(v) {
  const was = viewing.value; viewing.value = !!v; localStorage.setItem(VIEWING, viewing.value ? "1" : "0");
  // (audit E-11) back from View on a computer, the writing goes on where it was (it went nowhere: the focus was on the page)
  if (was && !viewing.value && desk.value) nextTick(() => { const a = document.activeElement; if (!a || a === document.body || !a.isConnected) (editor.value ? editor.value.focusKeep() : area.value?.focus({ preventScroll: true })); });
}
const preview = computed({ get: () => viewing.value, set: setViewing }); // a Markdown note shown as it will look
// ---- (R) spelling in a Markdown note: the words with the red line, as pieces of the note's text (code, inline code and
// web addresses left out), and a tap on one opens its corrections, as in a rich note ----
const mdSegs = ref([]);
// (R, decision 11) what the box holds, painted under it on every key (src/lib/mdPaint.js); the red lines only where the
// spelling check read this same text (until it reads the new text, none show rather than ones in the wrong place)
const mdText = ref("");
watch(() => [note.value?.id, note.value?.body, preview.value], () => nextTick(() => { if (area.value) mdText.value = area.value.value; }), { immediate: true, flush: "post" });
// the red lines go into the editor only while the check read this same text (until it reads the new text, none show)
watch([mdText, mdSegs, area], () => { const a = area.value; if (!a?.setMisses) return; const t = mdText.value, segs = mdSegs.value, same = segs.length && segs.map((g) => g.t).join("") === t;
  a.setMisses(same ? segs.filter((g) => g.bad).map((g) => ({ at: g.at, len: g.t.length })) : []); });
const mdPop = ref(null);
let mdT = 0, mdRun = 0, mdTyped = false;
const mdSoon = () => { mdTyped = true; clearTimeout(mdT); mdT = setTimeout(mdCheck, 450); };
function mdSkips(text) {
  const out = [];
  for (const re of [/```[\s\S]*?(```|$)/g, /`[^`\n]*`/g, /https?:\/\/\S+/g, /\]\([^)\s]*\)/g, /<[^>\n]+>/g]) for (const m of text.matchAll(re)) out.push([m.index, m.index + m[0].length]);
  return out;
}
async function mdCheck() {
  const run = ++mdRun, n = note.value, a = area.value;
  if (!n || n.type !== "plain" || preview.value || !ownChecker() || !a) { mdSegs.value = []; return; }
  const text = a.value, skip = mdSkips(text);
  const words = [...text.matchAll(WORD)].filter((m) => m[0].length > 1 && !skip.some(([f, t]) => m.index >= f && m.index < t)).map((m) => ({ at: m.index, word: m[0] }));
  const bad = await mistakes(words.map((w) => w.word));
  if (run !== mdRun || area.value !== a) return;
  const head = a.selectionStart, segs = []; let last = 0;
  for (const w of words) {
    if (!bad.has(w.word) || (mdTyped && a.hasFocus() && head >= w.at && head <= w.at + w.word.length)) continue;
    if (w.at > last) segs.push({ t: text.slice(last, w.at) });
    segs.push({ t: w.word, bad: true, at: w.at }); last = w.at + w.word.length;
  }
  if (!segs.length) { mdSegs.value = []; return; }
  if (last < text.length) segs.push({ t: text.slice(last) });
  mdSegs.value = segs;
}
watch(() => [win.nitem, spelling.ver, ownChecker(), preview.value], () => { mdTyped = false; nextTick(mdCheck); });
onMounted(() => nextTick(mdCheck));
watch(() => note.value?.body, () => { if (!area.value?.hasFocus?.()) nextTick(mdCheck); });
async function mdTap() {
  const a = area.value; if (!a || !mdSegs.value.length || a.selectionStart !== a.selectionEnd) return;
  if (mdTyped) { mdTyped = false; mdCheck(); }
  const pos = a.selectionStart, g = mdSegs.value.find((x) => x.bad && pos >= x.at && pos <= x.at + x.t.length);
  if (!g) return;
  const r = root.value?.querySelector(`.nb-mdhost mark[data-at="${g.at}"]`)?.getBoundingClientRect() ?? a.rectAt(g.at); if (!r) return;
  if (sheetSpelling()) { spellSheet(g.t, r, { use: (w) => { mdPop.value = { word: g.t, at: g.at }; mdUse(w); }, after: () => area.value?.focus({ preventScroll: true }) }); return; }
  const vv = window.visualViewport, bottom = vv ? vv.height + vv.offsetTop : innerHeight, up = bottom - r.bottom < 150;
  mdPop.value = { word: g.t, at: g.at, list: null, left: Math.max(8, Math.min(r.left + r.width / 2 - 130, innerWidth - 268)), top: up ? null : r.bottom + 8, bottom: up ? innerHeight - r.top + 8 : null };
  const list = await suggestions(g.t).catch(() => []);
  if (mdPop.value?.at === g.at) mdPop.value = { ...mdPop.value, list };
}
function mdUse(word) {
  const p = mdPop.value, a = area.value; mdPop.value = null;
  if (!p || !a || a.value.slice(p.at, p.at + p.word.length) !== p.word) return;
  a.focus({ preventScroll: true }); a.replace(p.at, p.at + p.word.length, word);
}
// the right-click menu's spelling part in a Markdown note: the word under the pointer, if it has the red line
async function mdSpellItemsAt(x, y) {
  const a = area.value, m = document.elementFromPoint(x, y)?.closest?.(".nb-mdhost mark.nb-miss"); if (!a || !m) return [];
  const g = mdSegs.value.find((s) => s.bad && s.at === +m.dataset.at); if (!g) return [];
  const list = await suggestions(g.t).catch(() => []);
  const put = (w) => () => { if (a.value.slice(g.at, g.at + g.t.length) === g.t) { a.focus({ preventScroll: true }); a.replace(g.at, g.at + g.t.length, w); } };
  return [...(list.length ? list.slice(0, 4).map((w) => ({ label: w, icon: "spell", run: put(w) })) : [{ note: "No suggestions" }]),
    { label: `Add “${g.t}” to your words`, icon: "plus", run: () => addWord(g.t) }, { label: "Ignore", icon: "blank", run: () => ignoreWord(g.t) }];
}
function mdAdd() { const p = mdPop.value; mdPop.value = null; if (p) addWord(p.word); area.value?.focus({ preventScroll: true }); }
function mdIgnore() { const p = mdPop.value; mdPop.value = null; if (p) ignoreWord(p.word); area.value?.focus({ preventScroll: true }); }
popupRules(() => !!mdPop.value, () => { mdPop.value = null; }, ".nb-spellpop");
// leaving a screen (another note or tab, the list, the sidebar, a sheet): a small popup that was open on it closes
watch(() => [win.nitem, lvl.value, drawer.value, openNotesOn.value, searching.value, trashOpen.value, browsing.value, !!versionsOf.value], () => leaveScreen());
// ---- (R, Round B) [[ in a Markdown note: the notes to link to, by the cursor; the pick goes in as [name](#note=<id>) ----
const mdLink = ref(null); // { items, at, from, to, left, top, bottom, max }
function mdLinkLook() {
  const a = area.value, n = note.value; if (!a || !n || a.selectionStart !== a.selectionEnd) { mdLink.value = null; return; }
  const q = mdLinkQuery(a.value, a.selectionStart); if (!q) { mdLink.value = null; return; }
  const items = linkChoices(notebook.notes, q.query, n.id, nameOf).map((x) => ({ k: x.id, id: x.id, name: nameOf(x), label: nameOf(x), sub: folderOf(x.folder)?.name ?? "", icon: "file" }));
  const words = q.query.trim();
  if (words && !items.some((x) => x.name.toLowerCase() === words.toLowerCase())) items.push({ k: "new", name: words, label: `New note “${words}”`, icon: "noteplus", make: true });
  const r = a.rectAt(q.from), vv = window.visualViewport, visBottom = (vv ? vv.height + vv.offsetTop : innerHeight) - 6;
  const topEdge = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--st")) || 0) + 62;
  const below = visBottom - (r.bottom + 6), above = r.top - 6 - topEdge, up = below < 220 && above > below;
  mdLink.value = { items, at: Math.min(mdLink.value?.at ?? 0, Math.max(0, items.length - 1)), from: q.from, to: q.to, left: Math.max(8, Math.min(r.left, innerWidth - 288)),
    top: up ? null : r.bottom + 6, bottom: up ? innerHeight - r.top + 6 : null, max: Math.max(96, Math.min(300, up ? above : below)) };
}
function mdLinkUse(x) {
  const p = mdLink.value, a = area.value, n = note.value; mdLink.value = null;
  if (!p || !a || !n) return;
  const id = x.make ? (() => { const id = newNote({ folder: n.folder ?? null }); editNote(id, { title: x.name }); return id; })() : x.id;
  const text = `[${x.name.replace(/[[\]]/g, "")}](#note=${id}) `;
  a.focus({ preventScroll: true }); a.replace(p.from, a.selectionStart, text);
  mdLink.value = null;
}
function mdLinkKey(e) {
  const p = mdLink.value; if (!p || !p.items.length) return;
  if (e.key === "ArrowDown") { p.at = (p.at + 1) % p.items.length; e.preventDefault(); }
  else if (e.key === "ArrowUp") { p.at = (p.at - 1 + p.items.length) % p.items.length; e.preventDefault(); }
  else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); mdLinkUse(p.items[p.at]); }
  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); mdLink.value = null; }
}
popupRules(() => !!mdLink.value, () => { mdLink.value = null; }, ".nb-linkpick, .nb-plain", { typing: false });
const mdLinkBlur = () => setTimeout(() => { if (!area.value?.hasFocus?.()) mdLink.value = null; }, 150);
watch(() => win.nitem, () => { mdLink.value = null; });
const source = ref(false); // a rich note's Markdown, to read and copy
const save = (patch) => editNote(note.value.id, patch);
const vFocus = { mounted: (el) => el.focus({ preventScroll: true }) };
const STATE = { saving: ["sync", "Saving…"], saved: ["check", "Saved"], here: ["sync", "Waiting for the server", "Your changes are kept on this device and go to the server when it answers"],
  file: ["sync", "Not on your server yet", "This book's file is only on this device so far. It goes to your server when it can"],
  password: ["lock", "Waiting for its password", "Your changes are kept on this device and go to the server once you type it"],
  answer: ["info", "Waiting for your answer", "The Notes password is gone from your server. Your changes are kept on this device until you choose what to do"],
  failed: ["info", "Not saved", "This device has no room or doesn't let Notes keep notes. Copy the text to keep it."] };
// (R) Details. On a computer, the open note's details sit in a panel beside it (its menu, the ⓘ button or Ctrl+.); a
// note's menu anywhere else (the sidebar, a list, a tile) opens them in a small window, for any note. A phone: a sheet.
const DETS = "notes:details";
const detailsPanel = ref(localStorage.getItem(DETS) === "1");
const detailsPop = ref(null);
function setDetailsPanel(on) { detsFrom = detsCol()?.getBoundingClientRect().left ?? null; detailsPanel.value = !!on; localStorage.setItem(DETS, on ? "1" : "0"); }
function showDetails(n, inBar) { if (inBar && desk.value && !overlay.value && n.id === win.nitem) setDetailsPanel(!detailsPanel.value); else detailsPop.value = n.id; }
const stateOf = (n) => (!n?.dirty ? (bookWaits(n) ? "file" : "saved") : notebook.state === "failed" ? "failed" : waitsOn(n) ?? (notebook.state === "here" ? "here" : "saving"));
// (R, Round B) "Linked from": the notes whose words link to this one, most recently edited first
const linkedFrom = (n) => linksTo(notebook.notes, n.id, isShut).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).map((x) => ({ id: x.id, name: nameOf(x), folder: folderName(x.folder) ?? "" }));
const detailsOf = (n) => ({ note: n, server: whereName.value, device: thisDevice, folder: pathName(n.folder) ?? "", offline: !!offlineOf(n).value, state: stateOf(n), linked: linkedFrom(n) });
// (R8) on a phone the sheet has a handle and a drag down closes it, like the menu sheets
const detBox = ref(null);
const detSwipe = useSheetSwipe(() => (phone.value ? detBox.value : null), () => { detailsPop.value = null; }, { handle: ".nb-dets-h" });
const popNote = computed(() => (detailsPop.value ? noteById(detailsPop.value) : null));
useBack(() => !!detailsPop.value, () => { detailsPop.value = null; });
// the panel comes in from the right edge and goes back out to it; the note beside it only gets narrower or wider
// the Details panel slides in from the window's right edge and back out (it keeps its width; the note gives it room)
// (audit L-12) the Details panel slides in one piece; the note beside it changes width once (when the panel comes, and
// when it has gone), not in every frame, so its words aren't laid out again and again while it moves
const detsAway = (el) => `${(getComputedStyle(el).direction === "rtl" ? -1 : 1) * el.getBoundingClientRect().width}px`;
// The note's page glides from where it was to its new place in the same move (its lines are laid out once)
let detsFrom = null;
const detsCol = () => document.querySelector(".nb > .n-read .nb-page");
function glideCol() {
  const c = detsCol(), from = detsFrom; detsFrom = null; if (!c || from == null) return;
  const dx = from - c.getBoundingClientRect().left;
  if (Math.abs(dx) > 0.5) c.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], { duration: motionMs(PANE_MS), easing: PANE_EASE });
}
function detsIn(el, done) { if (still()) return done(); glideCol(); el.animate([{ transform: `translateX(${detsAway(el)})` }, { transform: "none" }], { duration: motionMs(PANE_MS), easing: PANE_EASE }).finished.then(done, done); }
function detsOut(el, done) {
  if (still()) return done();
  // the panel leaves the layout at once (the note takes its room in this frame) and slides away over it
  const r = el.getBoundingClientRect(), away = detsAway(el);
  Object.assign(el.style, { position: "fixed", top: r.top + "px", left: r.left + "px", width: r.width + "px", height: r.height + "px", zIndex: 5, margin: 0,
    isolation: "isolate" });
  const r2 = el.getBoundingClientRect(); if (Math.abs(r2.left - r.left) > 0.5 || Math.abs(r2.top - r.top) > 0.5) Object.assign(el.style, { left: 2 * r.left - r2.left + "px", top: 2 * r.top - r2.top + "px" });
  // (review 8) it looks as it does at rest, as one piece: the piece of wallpaper (and texture) that lay under it, then its
  // own tint, go with it, so nothing of the note shows through and nothing turns flat while it leaves
  const under = (cls, bg) => { const d = document.createElement("div"); d.className = cls; d.setAttribute("aria-hidden", "true");
    Object.assign(d.style, { position: "absolute", left: -r.left - 1 + "px", top: -r.top + "px", width: innerWidth + "px", height: innerHeight + "px", zIndex: -1, pointerEvents: "none", ...bg }); return d; };
  el.prepend(under("nb-under", { background: "var(--wall)" }), under("lp-tex", {}), under("nb-under", { background: "var(--side-bg, transparent)", left: 0, top: 0, width: "100%", height: "100%" }));
  glideCol();
  el.animate([{ transform: "none" }, { transform: `translateX(${away})` }], { duration: motionMs(PANE_MS), easing: PANE_EASE, fill: "forwards" }).finished.then(done, done);
}
// (R3) The open note's own state: "Saved" once this note is on the server, whatever else is still waiting. (Before, the
// whole notebook's state showed in every note, so one folder not yet sent made every note say it.)
const noteDirty = computed(() => !!note.value?.dirty);
const noteStateKey = computed(() => (notebook.state === "failed" && noteDirty.value ? "failed" : !noteDirty.value ? (bookWaits(note.value) ? "file" : "saved") : waitsOn(note.value) ?? (notebook.state === "here" ? "here" : "saving")));
const state = computed(() => STATE[noteStateKey.value]);
// (audit A-12) a screen reader hears when saving stops working ("Not saved", "Waiting for the server") and when it's
// fine again ("Saved"); not every save as you type
const saveSay = ref("");
// (audit A-23) the window's title names the open note
watch(() => (note.value ? titleOf(note.value) : ""), (t) => { document.title = t ? `${t} · Notes` : "Notes"; }, { immediate: true });
watch(noteStateKey, (k, was) => { if (!["saved", "saving"].includes(k)) saveSay.value = STATE[k][1]; else if (k === "saved" && was !== "saving") saveSay.value = "Saved"; });
// The server hasn't answered for a few seconds: one calm line says so (and that nothing is lost); it goes when it answers.
const awayLong = ref(false);
let awayT = 0;
watch(() => notebook.away, (t) => { clearTimeout(awayT); awayLong.value = false; if (t) awayT = setTimeout(() => (awayLong.value = !!notebook.away), Math.max(0, 5000 - (Date.now() - t))); }, { immediate: true });
// (audit C-18a, CS-11) the server out of reach is said as a notice like the others: in the notices' corner (never over the
// note's bar or the list's first row), with a close button; it goes by itself when the server is back. The default
// nickname isn't a name: "your server"
let awayToast = null;
watch(() => awayLong.value && !noServer(), (on) => {
  if (on) awayToast = toast(`Can't reach ${/^this server$/i.test(whereName.value) ? "your server" : whereName.value}`, { message: "Your changes are kept here and go to the server when it's back.", level: "warn", life: 864e5, key: "away" });
  else if (awayToast) { dismissToast(awayToast); awayToast = null; }
});
// (M-25) a new note with nothing in it yet has nothing saved to speak of
const blankNote = (n) => !n || wordless({ ...n, body: String(n.body ?? "").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ") });
// (M-24) the words a search found, marked in a row's title and preview: [{ t, m }] pieces of the text
function found(text) {
  const words = q.value.trim().toLowerCase().split(/\s+/).filter((w) => w.length > 1).slice(0, 6);
  const s = String(text ?? "");
  if (!words.length || !s) return [{ t: s, m: false }];
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return s.split(re).filter(Boolean).map((t) => ({ t, m: words.includes(t.toLowerCase()) }));
}
const LINKSTATE = { reading: "Opening the file…", linked: "Linked to the file", saved: "Saved to the file", saving: "Saving to the file…", readonly: "Read only", changed: "Changed elsewhere", failed: "Not saved", away: "On another device" };
// (on the phone the file's state stands under the folder's name; a book that has none to say keeps its own line)
const lineOfFile = (n) => !!n.link && (n.type !== "book" || ["reading", "failed", "away"].includes(linked.state[n.id]));
// a rich note's HTML, as Markdown (only when it's asked for: the converter comes with the editor)
const asMarkdown = async (n) => (n.type === "rich" ? (await import("../../lib/noteFormat.js")).htmlToMarkdown(n.body) : n.body);
const sourceText = ref("");
watch(() => [source.value, note.value?.body], async ([on]) => { if (on && note.value) sourceText.value = await asMarkdown(note.value); });
// (R) Copy note: the title and the whole note, as formatted text (it pastes into a document with its formatting) and as
// plain Markdown (title, a blank line, the note; checklists as - [ ] and - [x]). The button shows a tick for a moment.
const copiedId = ref(null);
let copiedTimer = 0;
async function shareNote(n) {
  const md = await asMarkdown(n), title = titleOf(n);
  try { await navigator.share({ title: title || "Note", text: (n.title ? `${title}\n\n` : "") + md }); } catch { /* closed, or not allowed here */ }
}
// (R, decision 18) Duplicate: a new note with the same words, pictures and kind, "(copy)" after its name, in the same
// folder (a linked folder's files are the disk's own, so its copy goes to no folder), opened in a tab of its own
function duplicateNote(n) {
  if (!n || n.sealed || shut(n) || n.type === "book") return;
  const inLinked = n.folder && (folderOf(n.folder)?.link || n.link);
  const folder = n.folder && !inLinked && folderOf(n.folder) ? n.folder : null;
  const name = (n.title ?? "").trim();
  const id = addNote({ title: name ? `${name} (copy)`.slice(0, 200) : "", body: n.body ?? "", type: n.type === "rich" ? "rich" : "plain", folder, set: n.link ? {} : { ...(n.set ?? {}) } });
  openNow(id, { tab: true });
  toast(`Made a copy of “${titleOf(n)}”`, { key: "dup", message: folder ? `It's in ${folderName(folder)}.` : n.folder ? "It's in no folder: the linked folder holds only its own files." : undefined });
  return id;
}
async function copyNote(n) {
  if (!n || n.sealed || shut(n)) return;
  const fmt = await import("../../lib/noteFormat.js");
  const md = await asMarkdown(n), title = titleOf(n);
  const text = (n.title ? `${title}\n\n` : "") + md;
  const esc = (t) => t.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  const html = (n.title ? `<h1>${esc(title)}</h1>` : "") + (n.type === "rich" && fmt.isHtml(n.body) ? n.body : fmt.markdownToHtml(md));
  let ok = false;
  try { if (window.ClipboardItem && navigator.clipboard?.write) { await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]); ok = true; } } catch {}
  if (!ok) try { await navigator.clipboard.writeText(text); ok = true; } catch {}
  if (!ok) { // an older Android WebView: the page's own copy
    const t = document.createElement("textarea"); t.value = text; t.setAttribute("readonly", ""); t.style.cssText = "position:fixed;opacity:0;inset-inline-start:-9999px";
    document.body.append(t); t.select(); try { ok = document.execCommand("copy"); } catch {} t.remove();
  }
  if (!ok) return toast("Couldn't copy the note", { message: "Select the text and copy it from the note.", level: "warn" });
  clearTimeout(copiedTimer); copiedId.value = n.id; copiedTimer = setTimeout(() => (copiedId.value = null), 1500);
  if (!(desk.value && win.nitem === n.id)) toast("Copied", { message: `${title || "The note"} is on the clipboard.`, key: "copied" });
}
async function copyMarkdown(n) {
  try { await navigator.clipboard.writeText((n.title ? `# ${n.title}\n\n` : "") + await asMarkdown(n)); toast("Copied as Markdown"); }
  catch { if (win.nitem !== n.id) open(n.id); n.type === "plain" ? (preview.value = false) : (source.value = true); toast("Couldn't copy", { message: "Select the text and copy it from here.", level: "warn" }); }
}
// what a rich note has that Markdown can't hold, in words
function markdownLoss(html) {
  if (!html || !/^\s*</.test(html)) return [];
  const d = new DOMParser().parseFromString(html, "text/html"), out = [];
  if (d.querySelector("[style], u, mark, sub, sup")) out.push("colours, fonts, sizes, underline, highlight or alignment");
  if (d.querySelector('[dir="rtl"], [dir="ltr"]')) out.push("a direction set by hand");
  const tables = [...d.querySelectorAll("table")];
  if (tables.some((t) => !t.querySelector("tr")?.querySelector("th"))) out.push("a table without a header row");
  if (d.querySelector("td[colspan]:not([colspan='1']), th[colspan]:not([colspan='1']), td[rowspan]:not([rowspan='1']), th[rowspan]:not([rowspan='1'])")) out.push("merged cells");
  if ([...d.querySelectorAll("td, th")].some((c) => c.querySelectorAll(":scope > p, :scope > ul, :scope > ol").length > 1)) out.push("a cell with more than one line");
  if ([...d.querySelectorAll("pre code")].some((c) => /```/.test(c.textContent))) out.push("code that holds ```");
  return out;
}
async function switchType(n) {
  const { throughRich, htmlToMarkdown, isHtml } = await import("../../lib/noteFormat.js");
  if (n.type === "rich") {
    // (audit E-7) what Markdown can't keep is said before the switch, every kind of it (the words stay; Version history
    // keeps the rich note as it was)
    const lost = markdownLoss(n.body);
    if (lost.length && !(await ask("Switch to a Markdown note?", `Markdown can't keep ${lost.join(", ").replace(/, ([^,]*)$/, " or $1")}, so ${lost.length === 1 ? "that changes" : "those change"}. The words stay, and Version history keeps the rich note as it is now.`, "Switch", { danger: false }))) return;
    return editNote(n.id, { type: "plain", body: htmlToMarkdown(n.body) }, { touch: false });
  }
  if (losesWords(n.body, throughRich(n.body)) && !(await ask("Switch to a rich note?", "Some of this note can't be shown as rich text, like HTML tags. Those parts are removed when you edit it.", "Switch", { danger: false }))) return;
  editNote(n.id, { type: "rich" }, { touch: false });
}
// (R) where a linked file or folder stays, in words
const noteWord = (n) => (n?.type === "book" ? "book" : "note");
const linkWhere = (l) => (l?.where === "server" ? "on the server" : "on the device it's on");
// (R) a linked note isn't deleted, it's unlinked: the file stays where it is, and only its place in Notes goes
async function unlink(n, { asked = false } = {}) {
  if (!asked && !(await ask(`Unlink “${nameOf(n)}”?`, `The file stays ${linkWhere(n.link)}, as it is. Only its place in Notes goes.`, `Unlink ${noteWord(n)}`))) return;
  if (win.nitem === n.id) { win.nitem = null; if (win.nlevel === 2) win.nlevel = 1; }
  await unlinkNote(n.id);
  toast(`Unlinked “${nameOf(n)}”`, { message: `The file is still ${linkWhere(n.link)}.` });
}
async function unlinkFolderAsk(f) {
  const below = descendants(folders.value, f.id), ids = new Set([f.id, ...below]);
  // what's Notes' own in it (a note copied in, a folder made there) is kept: it moves out, with what's inside it
  const linkedHere = (id) => ids.has(id) && !!folderOf(id)?.link;
  const own = all.value.filter((x) => !x.link && linkedHere(x.folder)), ownFolders = [...below].filter((id) => !folderOf(id)?.link && linkedHere(folderOf(id)?.parent));
  const keep = own.length || ownFolders.length ? ` Your own ${[own.length ? `${own.length} ${own.length === 1 ? "note" : "notes"}` : "", ownFolders.length ? `${ownFolders.length} ${ownFolders.length === 1 ? "folder" : "folders"}` : ""].filter(Boolean).join(" and ")} in it move to ${f.parent && folderOf(f.parent) ? folderName(f.parent) : "All notes"}.` : "";
  if (!(await ask(`Unlink the folder “${f.name}”?`, `The folder and its files stay ${linkWhere(f.link)}, as they are. Only their place in Notes goes.${keep}`, "Unlink folder"))) return;
  for (const x of own) editNote(x.id, { folder: f.parent ?? null }, { touch: false });
  for (const id of ownFolders) { const x = folderOf(id); if (x) saveFolder(x.name, x.id, { parent: f.parent ?? null }); }
  if (inFolder.value && ids.has(inFolder.value)) pick(f.parent ?? null);
  await unlinkFolder(f.id);
  toast(`Unlinked “${f.name}”`, { message: `The folder is still ${linkWhere(f.link)}.` });
}
function remove(n, { quiet = false } = {}) {
  if (n.link) return unlink(n);
  const was = forUndo(n), name = titleOf(n), wasOpen = win.nitem === n.id;
  // (audit CS-5, N-5) on a computer a deleted note's tab closes, as a file's does in an editor: the tab beside it takes
  // over. Only when no tab is left does the next row of the list on screen open in its place (D-25), and only for the
  // note that was open: deleting another row opens nothing
  const rows = list.value, i = rows.findIndex((x) => x.id === n.id), next = desk.value && wasOpen && i >= 0 ? rows[i + 1] ?? rows[i - 1] : null;
  if (desk.value && win.tabs.includes(n.id)) closeTab(n.id, { now: true }); // (the note goes now: so does its tab)
  if (win.nitem === n.id) { win.nitem = null; if (win.nlevel === 2) win.nlevel = 1; }
  deleteNote(n.id);
  if (next && !win.nitem) open(next.id);
  haptic(); // (audit P-M8)
  if (!quiet && !wordless(was)) toast(`Deleted “${name}”`, { message: "It waits in Recently deleted for 30 days.", action: { label: "Undo", run: () => undelete(was) } });
  return was;
}
const move = (n, folder) => editNote(n.id, { folder }, { touch: false });
// (audit N-11) moving from a menu says where it went and can be undone, as a drag does
async function moveSay(ns, folder) {
  const list = (Array.isArray(ns) ? ns : [ns]).filter(Boolean);
  if (!(await openToMove(list, folder))) return;
  const was = list.map((n) => [n.id, n.folder ?? null]);
  for (const n of list) move(n, folder);
  if (!list.length) return;
  const to = folder ? folderName(folder) : "no folder";
  toast(list.length === 1 ? `Moved “${titleOf(list[0])}” to ${to}` : `Moved ${list.length} notes to ${to}`, { key: "moved", action: { label: "Undo", run: () => { for (const [id, f] of was) { const x = noteById(id); if (x) move(x, f); } } } });
}
// The note's ⋮, in groups: where it lives, what's kept and locked, opening, sharing, its kind, and Delete last.
const noteMenu = (e, n, opts) => { renameFrom = e?.currentTarget?.closest?.("li, .nb-tnote, .nb-tile, button") ?? null; return openMenu(e, noteItems(n, !!e?.currentTarget?.closest?.(".n-rbar")), opts); };
const noteItems = (n, inBar) => groups(
  [null, [
    // (review) a phone's note bar moves its least-used buttons here when the place and time wouldn't fit beside them
    inBar && stack.value && barFold.value >= 3 && !shut(n) && { label: viewing.value ? "Edit" : "View", icon: viewing.value ? "edit" : "eye", run: () => setViewing(!viewing.value) },
    inBar && stack.value && barFold.value >= 1 && !shut(n) && { label: "Outline", icon: "toc", run: () => setTimeout(() => { const bar = root.value?.querySelector(".n-rbar"), r = bar?.getBoundingClientRect(); outlineMenu({ preventDefault() {}, stopPropagation() {}, at: r, clientX: r?.right ?? 0, clientY: r?.bottom ?? 0, type: "click", detail: 1 }); }) },
    { label: "Details", icon: "info", hint: inBar && desk.value ? `${MOD}+.` : undefined, run: () => showDetails(n, inBar) },
    // (outline review) a phone's note bar keeps its room for where the note is and when it changed: these wait here
    inBar && !desk.value && n.type === "plain" && !preview.value && !n.link && { label: "Add a picture", icon: "image", run: () => picker.value?.click() },
    // (R) a book: its file, and its name
    n.type === "book" && !shut(n) && { label: "Save the book's file", icon: "download", run: () => saveBookFile(n) },
    !n.sealed && !shut(n) && !n.readonly && { label: "Rename", icon: "edit", hint: desk.value ? "F2" : undefined, run: () => startRename("n", n.id, inBar ? null : renameFrom) },
    n.type !== "book" && !n.sealed && !shut(n) && { label: "Copy note", icon: "copy", hint: desk.value ? `${MOD}+Shift+C` : undefined, run: () => copyNote(n) },
    // (audit P-M9) share a note to another app, where the system offers sharing (a phone's browser, some computers)
    n.type !== "book" && !n.sealed && !shut(n) && typeof navigator.share === "function" && { label: "Share…", icon: "share", run: () => shareNote(n) },
    n.type !== "book" && !n.sealed && !shut(n) && !n.link && { label: "Version history", icon: "history", run: () => (versionsOf.value = n.id) },
    !n.sealed && !shut(n) && !inBar && desk.value && n.id === win.nitem && { label: n.type === "book" ? "Search in the book" : "Find in note", icon: "find", hint: desk.value ? `${MOD}+F` : undefined, run: () => openFind(false) },
    n.type !== "book" && !n.sealed && !shut(n) && desk.value && n.id === win.nitem && !n.readonly && { label: "Find and replace", icon: "find", hint: `${MOD}+H`, run: () => openFind(true) },
    n.type !== "book" && !n.sealed && !shut(n) && !n.link && { label: "Save as a template", icon: "template", run: () => { saveAsTemplate(n); toast("Saved as a template", { message: "It's in your Templates folder. New notes can start from it.", key: "tpl" }); } }]],
  ["Organise", [
  { label: n.pinned ? "Unpin" : "Pin to the top", icon: "pin", run: () => editNote(n.id, { pinned: !n.pinned }, { touch: false }) },
  n.type !== "book" && !n.sealed && !shut(n) && { label: "Duplicate", icon: "duplicate", run: () => duplicateNote(n) },
  stack.value && !inBar && { label: "Select", icon: "check", run: () => selStart(n) },
  { label: "Move to", icon: "folder", items: [
    { label: "No folder", icon: n.folder && folderName(n.folder) ? "blank" : "check", run: () => (n.folder ? moveSay(n, null) : null) },
    ...folderRows(false).map(({ f, lvl }) => ({ label: "   ".repeat(lvl) + f.name, icon: n.folder === f.id ? "check" : "blank", run: () => (n.folder !== f.id ? moveSay(n, f.id) : null) })),
    { label: "New folder…", icon: "folderplus", run: async () => { const id = await addFolder(); if (id) moveSay(n, id); } },
  ] },
  ]],
  ["Keep", [
  !noServer() && { label: "Offline", icon: "download", items: (() => {
    const mineSet = ownSet("note", n), own = Object.hasOwn(mineSet, "offline"), up = effective("offline", { folder: n.folder, folders: notebook.folders, account: notebook.settings });
    return [
      { label: `Same as ${up.from === "account" ? "your settings" : `“${up.from}”`} (${up.value ? "kept" : "not kept"})`, icon: own ? "blank" : "check", run: () => setOffline(n, null) },
      { label: "Keep on this device", icon: own && mineSet.offline ? "check" : "blank", run: () => setOffline(n, true) },
      { label: "Don't keep on this device", icon: own && !mineSet.offline ? "check" : "blank", run: () => setOffline(n, false) },
    ];
  })() },
  { label: "Lock", icon: "lock", items: (() => {
    const own = n.set && Object.hasOwn(n.set, "lock") ? n.set.lock : null, up = lockOf({ ...n, set: {} });
    const L = { none: "no lock", app: "Notes password", own: "its own password" };
    return [
      { label: `Same as ${n.folder && folderName(n.folder) ? `“${folderName(n.folder)}”` : "your settings"} (${L[up.value]})`, icon: own === null ? "check" : "blank", run: () => setLock(n, "note", null) },
      { label: "Lock with the Notes password", icon: own === "app" ? "check" : "blank", run: () => own !== "app" && setLock(n, "note", "app") },
      { label: "Lock with its own password…", icon: own === "own" ? "check" : "blank", run: () => own !== "own" && setLock(n, "note", "own") },
      { label: "No lock", icon: own === "none" ? "check" : "blank", run: () => own !== "none" && setLock(n, "note", "none") },
    ];
  })() },
  ]],
  ["Open", [
  !stack.value && !props.solo && { label: "Open in a new tab", icon: "opennotes", hint: `${MOD}+click`, run: () => open(n.id, { tab: true }) },
  // (a phone: it joins Open notes and you stay where you are)
  stack.value && !props.solo && n.id !== win.nitem && { label: "Open in a new tab", icon: "opennotes", run: () => { const r = win.recent.filter((x) => x !== n.id); r.splice(r[0] === win.nitem ? 1 : 0, 0, n.id); win.recent = r.slice(0, 12); toast("Added to Open notes", { key: "opentab" }); } },
  besideRoom.value && n.id !== win.nitem && win.nitem && { label: "Open beside", icon: "split", run: () => openBeside(n.id) },
  // the desktop app: a window of its own; a browser: a browser tab with only that note; the Android app has neither
  !props.solo && !phone.value && !isAndroidApp && { label: isWeb ? "Open in a new browser tab" : "Open in a new window", icon: "window", run: () => openWindow(n.id) },
  n.link && { label: "Import into Notes", icon: "copy", run: async () => { const id = await copyIntoNotes(n.id); if (id) open(id); } },
  n.link && { label: "Read the file again", icon: "refresh", run: () => openLinked(n.id, { again: true }) },
  ]],
  // (D-15) the same menu from the row and from the note's ⋮; what's used less waits under More
  [null, [{ label: "More", icon: "more", items: [
    n.type !== "book" && !shut(n) && !n.thin && { label: "Save as", icon: "download", items: [
      { label: "Word (.docx)", icon: "file", run: () => saveAs(n, "docx") },
      { label: "OpenDocument (.odt)", icon: "file", run: () => saveAs(n, "odt") },
      { label: "Markdown (.md)", icon: "code", run: () => saveAs(n, "md") },
      { label: "Web page (.html)", icon: "file", run: () => saveAs(n, "html") },
      { label: "Rich Text (.rtf)", icon: "file", run: () => saveAs(n, "rtf") },
      { label: "Text (.txt)", icon: "file", run: () => saveAs(n, "txt") },
      !window.notesApp?.android && { label: "PDF (print)…", icon: "file", run: () => printNote(n) },
    ].filter(Boolean) },
    n.type === "rich" && { label: n.id === win.nitem && source.value ? "Back to the note" : "Show the Markdown", icon: "code", run: async () => { if (n.id !== win.nitem) { await open(n.id); source.value = true; } else source.value = !source.value; } },
    n.type !== "book" && { label: n.type === "rich" ? "Switch to a Markdown note" : "Switch to a rich note", icon: "refresh", run: () => switchType(n) },
  ].filter(Boolean) }]],
  // (review) a book's menu says book
  [null, [n.link ? { label: `Unlink ${noteWord(n)}`, icon: "unlink", danger: true, kill: true, run: () => remove(n) } : { label: `Delete ${noteWord(n)}`, icon: "trash", danger: true, kill: true, run: () => remove(n) }]],
); 
// Enter in the title before the editor was there: the cursor goes to a text box of its own, out of sight, and what's typed
// there goes in the note's words. (A box, as letters a phone's keyboard or Japanese puts together can't be turned away
// from the title; and a phone's keyboard stays open.)
// toWords: { id, box, rest: the words the note had, put: the text that's in the note already, still: letters are being
// put together (settleWords) }; readyEd: the editor that said it's ready
let toWords = null, readyEd = null;
// The title wraps over several lines but is one line of text: Enter goes on to the note, pasted line breaks become spaces.
function titleKey(e) {
  if (e.inputType === "insertLineBreak" || e.inputType === "insertParagraph") { e.preventDefault(); toBody(); }
}
function onTitle({ target: t }) {
  if (t.value.includes("\n")) { const at = t.selectionEnd; t.value = t.value.replace(/\n/g, " "); t.setSelectionRange(at, at); }
  save({ title: t.value });
}
function toBody(text = "") {
  leaveWords();
  const box = document.createElement("textarea"), w = { id: win.nitem, box, rest: note.value?.body ?? "", put: "", still: 0 };
  box.value = text; toWords = w;
  intoWords();
  if (toWords !== w || !titleEl.value) return;
  box.dir = "auto"; box.setAttribute("aria-label", "Note"); box.tabIndex = -1;
  box.style.cssText = "position:absolute;width:1px;height:1px;padding:0;border:0;opacity:0;resize:none;overflow:hidden;font-size:16px";
  box.addEventListener("input", (e) => { if (!box.value.startsWith(w.put)) putWords(w); if (e.isComposing) settleWords(w); });
  box.addEventListener("compositionstart", () => settleWords(w));
  box.addEventListener("compositionend", () => { clearTimeout(w.still); w.still = 0; queueMicrotask(intoWords); });
  // (the cursor goes elsewhere in Notes: what's typed there isn't for the words any more)
  box.addEventListener("blur", () => { if (toWords === w && document.hasFocus()) leaveWords(); });
  titleEl.value.after(box);
  box.focus({ preventScroll: true }); box.setSelectionRange(text.length, text.length);
}
// Letters still being put together when the editor is there are waited for, until the typing pauses.
function settleWords(w) { clearTimeout(w.still); w.still = setTimeout(() => { w.still = 0; intoWords(); }, 700); }
function intoWords() {
  const ed = editor.value, md = area.value, w = toWords;
  if (!w || w.id !== win.nitem || (ed ? ed !== readyEd : !md)) return;
  if (w.still) return;
  toWords = null;
  const more = w.box.value.slice(w.put.length);
  // (the editor takes the cursor before the box goes, so a phone's keyboard stays open)
  if (ed) { ed.focus(w.put ? "end" : "start"); if (more) ed.write(more); }
  else { md.focus(); if (w.put) md.setSelectionRange(md.value.length); if (more) md.replace(md.selectionStart, md.selectionEnd, more); }
  w.box.remove();
}
watch(area, (a) => { if (a) intoWords(); }, { flush: "post" });
// what's held goes in the note as it is when the page closes or another note opens first, and, in a note without words,
// whenever the notes are saved or judged empty
const asBody = (n, text) => (n.type === "plain" ? text : text.split("\n").map((l) => `<p>${l.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c])}</p>`).join(""));
function putWords(w) {
  const n = noteById(w.id); if (!n) return;
  w.put = w.box.value;
  editNote(n.id, { body: (w.put ? asBody(n, w.put) : "") + (w.rest && n.type === "plain" ? "\n" : "") + w.rest });
}
const handWords = () => { const w = toWords; if (w && !w.rest && w.box.value.trim() && w.box.value !== w.put) putWords(w); };
const leaveWords = () => { const w = toWords; if (!w) return; toWords = null; clearTimeout(w.still); if (w.box.value.trim() && w.box.value !== w.put) putWords(w); w.box.remove(); };
addEventListener("notes:hand-in", handWords); addEventListener("pagehide", leaveWords, true);
onUnmounted(() => { removeEventListener("notes:hand-in", handWords); removeEventListener("pagehide", leaveWords, true); });
watch(() => win.nitem, leaveWords, { flush: "sync" });
// ---- (R) The outline, like Google Docs: the note's headings (H1 to H3; # to ### in Markdown), as you type. On a
// computer a slim column at the left of the note (the ≡ button in the note's bar, Ctrl+Shift+O; kept per device), the
// section in sight marked as you scroll; on a phone a list from the same button in the note's bar. A click goes there.
const OUTLINE = "notes:outline";
const outlineOn = ref(localStorage.getItem(OUTLINE) !== "0");
const setOutline = (on) => { outlineOn.value = !!on; localStorage.setItem(OUTLINE, on ? "1" : "0"); };
const plainText = (h) => h.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
const heads = computed(() => {
  const n = note.value;
  if (!n || shut(n) || n.thin || !n.body) return [];
  const out = [];
  // (R) a note switched from Markdown to rich keeps its Markdown words until it is first edited (opening a note never
  // writes it), so a rich note's headings are read from its Markdown then, not only from <h1>..<h3>
  if (n.type === "plain" || !/^\s*</.test(n.body)) {
    let fence = false;
    n.body.split("\n").forEach((line, i) => {
      if (/^\s*(```|~~~)/.test(line)) fence = !fence;
      const m = !fence && line.match(/^(?:\s{0,3}(?:>|[-*+]|\d+[.)])\s+)*(#{1,3})\s+(.+?)\s*#*\s*$/);
      if (m) out.push({ lvl: m[1].length, text: m[2].replace(/[*_`]/g, ""), line: i });
    });
  } else for (const m of n.body.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi)) { const t = plainText(m[2]); if (t) out.push({ lvl: +m[1], text: t }); }
  const top = Math.min(...out.map((h) => h.lvl));
  return out.map((h, i) => ({ ...h, i, depth: h.lvl - top }));
});
const readEl = ref(null), readW = ref(0);
let readRo = null;
watch(readEl, (el) => { readRo?.disconnect(); if (!el) return; readRo = new ResizeObserver(([x]) => glideSet(readW, x.contentRect.width)); readRo.observe(el); });
onUnmounted(() => readRo?.disconnect());
// the column needs room beside the note (the note keeps 440px or more); a narrower note opens the outline as a list
// from its button, as a phone does
const outlineRoom = computed(() => readW.value >= 232 + 440 || (showOutlineWas && readW.value >= 232 + 400));
let showOutlineWas = false;
const showOutline = computed(() => (showOutlineWas = desk.value && !overlay.value && outlineOn.value && heads.value.length > 0 && !beside.value && outlineRoom.value));
const outAt = ref(0);
// where each heading is on the page: the drawn headings, or a Markdown note's lines (measured in a copy of its box)
function headTops() {
  const box = readEl.value; if (!box) return [];
  const base = box.getBoundingClientRect().top - box.scrollTop;
  const body = box.querySelector(".nb-page .nb-body");
  const md = area.value?.topAt && box.contains(area.value.el) ? area.value : null;
  if (body && !md) return [...body.querySelectorAll("h1, h2, h3")].map((h) => h.getBoundingClientRect().top - base);
  if (!md) return [];
  // (a Markdown note: a heading's place is its line's, from the editor's own measure)
  const lines = md.value.split("\n"), starts = []; let at = 0; for (const l of lines) { starts.push(at); at += l.length + 1; }
  return heads.value.map((h) => md.topAt(starts[h.line] ?? 0) - base);
}
const BARS = () => (readEl.value?.querySelector(".n-rbar")?.offsetHeight ?? 0) + (readEl.value?.querySelector(".nb-tools:not(.docked)")?.offsetHeight ?? 0) + 16;
function goHead(h) {
  const box = readEl.value, y = headTops()[h.i];
  if (!box || y == null) return;
  box.scrollTo({ top: Math.max(0, y - BARS()), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  outAt.value = h.i;
  const ta = area.value;
  if (ta?.hasFocus?.()) { const at = ta.value.split("\n").slice(0, h.line).join("\n").length + (h.line ? 1 : 0); ta.setSelectionRange(at, at); }
}
let outFrame = 0;
function trackHead() {
  if (outFrame || !heads.value.length) return;
  outFrame = requestAnimationFrame(() => {
    outFrame = 0;
    const box = readEl.value; if (!box) return;
    const line = box.scrollTop + BARS() + 8, tops = headTops();
    if (!tops.length) return; // the note isn't drawn yet: keep the first heading marked
    let at = 0; tops.forEach((t, i) => { if (t <= line) at = i; });
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) at = tops.length - 1; // the end of the note: its last heading
    outAt.value = at;
  });
}
watch(() => [note.value?.id, heads.value.length], () => { outAt.value = 0; nextTick(trackHead); });
// (R) the outline button is on every note, so the bar never changes; a note with no headings says so
const outlineMenu = (e) => openMenu(e, [{ head: "Outline" }, ...(heads.value.length ? [] : [{ note: "No headings yet. Start a line with a heading (Heading 1 to 3, or # in Markdown) and it shows here." }]), ...heads.value.map((h) => ({ ol: true, lvl: h.depth, on: h.i === outAt.value, label: h.text, run: () => goHead(h) }))], below(e));
// the outline comes in from the left edge as the note moves over for it, and goes back the same way
function olIn(el, done) { if (still()) return done(); el.animate([{ opacity: 0, transform: "translateX(-12px)" }, { opacity: 1, transform: "none" }], { duration: motionMs(PANE_MS), easing: PANE_EASE }).finished.then(done, done); }
function olOut(el, done) { if (still()) return done(); el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(-12px)" }], { duration: motionMs(PANE_MS * 0.7), easing: PANE_EASE, fill: "forwards" }).finished.then(done, done); }
// ---- (R) Find and replace in the open note (FindBar.vue): in a rich note the editor marks the matches
// (lib/findReplace.js); in a Markdown note being written, the match is selected in its text ----
const findOpen = ref(false), findReplacing = ref(false), findStart = ref(""), findBar = ref(null), findBtn = ref(null);
const taFind = ref({ q: "", cs: false, exact: false, list: [], at: 0 }); // (list: [from, to] of each match)
const plainWriting = () => !!(note.value?.type === "plain" && !preview.value && !source.value && area.value);
// The browser's own Print gives no time: what it can't make at once is got ready while a Markdown note is written,
// once the typing rests (only for a note with pictures, diagrams or formulas)
let readyT = 0;
watch(() => (note.value?.type === "plain" && !preview.value ? note.value.body : null), (body) => {
  clearTimeout(readyT);
  if (body) readyT = setTimeout(async () => { if (/note-image:|\$|(```|~~~)[ \t]*(mermaid|math|latex)/.test(body)) { await loadWhole(); getReady?.(body); } }, 1200);
}, { immediate: true });
onUnmounted(() => clearTimeout(readyT));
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
    const c = (titleUnder.c ??= document.createElement("canvas").getContext("2d")); c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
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
function onReady() { readyEd = editor.value; intoWords(); }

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

// ---- the computer's frame ----
// Where you are, along the top bar: All notes, Pinned, or Work › Projects (the folder above it a way back to it). The
// tiles start from "Notes", the notes in no folder.
// It starts with the server's nickname (Settings › Account), which goes to the top; then the folders. With a note open
// it's where that note lives, and when it was last edited; otherwise the folder (or Pinned) being looked at.
const folderPath = (id) => chainUp(id).map((x) => ({ id: x, name: folderName(x) }));
// a book's line in its bar: its kind and size ("EPUB · 240 KB")
const bookLine = (n) => { const b = bookShown(n); return b?.kind ? (b.size ? `${KINDS[b.kind].badge} · ${sizeText(b.size)}` : KINDS[b.kind].badge) : ""; };
const hereEdited = computed(() => (note.value && !shut(note.value) ? `Edited ${ago(note.value.at, nowAt.value).replace(/^Just/, "just")}` : ""));
// (R, decision 12) where you are starts at the folder, not at the server: the server shows first only once a second
// one is added. A note in no folder, or the top level, starts at All notes (a click goes to the top)
const manyServers = computed(() => accounts.list.length > 1);
const here = computed(() => {
  const head = (rest) => (manyServers.value ? [{ id: null, name: whereName.value, top: true }, ...rest] : rest.length ? rest : [{ id: null, name: "All notes", top: true, all: true }]);
  if (note.value && desk.value) return [...head(folderPath(note.value.folder)), { id: "note:" + note.value.id, name: titleOf(note.value), note: true }];
  if (note.value) return head(folderPath(note.value.folder));
  if (pinnedBox.value) return head([{ id: "pinned", name: "Pinned" }]);
  if (tagBox.value) return head(tagBox.value.split("/").map((p, i, a) => ({ id: "tag:" + a.slice(0, i + 1).join("/"), name: (i ? "" : "#") + p })));
  if (everyBox.value) return head([{ id: "every", name: "All notes" }]);
  return head(folderPath(inFolder.value));
});
// (D-6) a deep place shows its first and last two steps, with the ones between behind "…"
// (R1-7) the steps that fit the room the bar gives them: middle steps fold into "…" before any is cut. After each
// change the steps are measured; while one is cut, one more folds (all before the frame is drawn).
// a box's text is cut (to a fraction of a pixel: scrollWidth rounds, and "All not…" showed with 0.4px over)
function isCut(el) {
  if (!el) return false;
  const r = document.createRange(); r.selectNodeContents(el);
  const cs = getComputedStyle(el), box = el.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  return r.getBoundingClientRect().width > box + 0.1; // (text drawn to 1/64 px: a hair over is not cut; 0.4px is)
}
// (coordinator) tabs that don't fit: the strip scrolls, the open one stays in view, and a ▾ lists them all
const tabRoom = ref(Infinity), tabMin = ref(136), tabGap = ref(2), tabFont = ref(""), tabExtra = ref(40);
const TAB_MAX = 220;
let lastStart = 0, measureCtx = null;
// (coordinator) each tab is as wide as its title (136 to 220px), and as many whole tabs show as fit
const tabWidths = computed(() => {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (measureCtx) measureCtx.font = tabFont.value || "13px sans-serif";
  return tabs.value.map((t) => Math.min(TAB_MAX, Math.max(tabMin.value, Math.ceil((measureCtx?.measureText(titleOf(noteById(t))).width ?? 100) + tabExtra.value))));
});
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
const hereEl = ref(null), hereW = ref(0), hereFold = ref(0), hereTopIcon = ref(false), hereNoEdit = ref(false), hereOnly = ref(false);
let hereRo = null;
// (R8 P-1) every step that fits shows. When they don't, the folders between the server and the note's own folder fold
// into "…" one at a time (the outer ones first); then the server shows as its icon; the note's own folder and the note
// always show (a long name ends in "…" before either goes)
const hereKeep = computed(() => { const n = here.value.length; return here.value.at(-1)?.note ? n - 2 : n - 1; }); // the step that never folds
const hereShown = computed(() => {
  const all = here.value, f = Math.min(hereFold.value, Math.max(0, hereKeep.value - 1));
  // (coordinator) the last step when nothing else fits: the note's own folder alone, whole, with the full path behind it
  if (hereOnly.value && all.length > 1) return [{ ...all[hereKeep.value], only: true }];
  if (!f) return all;
  return [all[0], { more: all.slice(1, 1 + f) }, ...all.slice(1 + f)];
});
watch([here, hereW], () => { hereFold.value = 0; hereTopIcon.value = false; hereNoEdit.value = false; hereOnly.value = false; });
watch([hereShown, hereW, hereTopIcon, hereNoEdit], () => {
  const el = hereEl.value; if (!el) return;
  // cut: a step's name is shortened, or the path runs past its own room (under the search box)
  // (a name longer than a step's own most is cut whatever the room: only a step squeezed below that counts)
  const squeezed = (b) => { const m = parseFloat(getComputedStyle(b).maxWidth); return isCut(b.querySelector("bdi") ?? b) && !(m && b.getBoundingClientRect().width >= m - 0.5); };
  const cut = el.scrollWidth > el.clientWidth + 1 || [...el.querySelectorAll(".nb-here-b:not(.nb-here-more)")].some(squeezed);
  if (!cut) return;
  // (coordinator) "Edited …" goes first, before any step folds; then the middle steps; then the server's name; then the
  // note's own folder alone (never a step cut to a letter or two)
  if (desk.value && hereEdited.value && !hereNoEdit.value) hereNoEdit.value = true;
  else if (hereFold.value < hereKeep.value - 1) hereFold.value++;
  else if (!hereTopIcon.value && here.value.length > 1) hereTopIcon.value = true; // then the server shows as its icon only (its name stays in the tip)
  else if (!hereOnly.value && here.value.length > 1) hereOnly.value = true;
}, { flush: "post" });
watch(hereEl, (el) => {
  hereRo?.disconnect();
  if (!el) return;
  hereRo = new ResizeObserver(([e]) => { glideSet(hereW, Math.round(e.contentRect.width)); });
  hereRo.observe(desk.value && el.parentElement ? el.parentElement : el); // the bar's room, which "Edited" leaving doesn't change
});
onUnmounted(() => hereRo?.disconnect());
// The tree (one-column sidebar): each folder opens to show its folders and notes; this device remembers which are open.
const TREE = "notes:tree-open";
const treeOpen = ref(new Set((() => { try { return JSON.parse(localStorage.getItem(TREE)) ?? []; } catch { return []; } })()));
function treeToggle(id, open) {
  const sOpen = new Set(treeOpen.value); const was = sOpen.has(id), will = open ?? !was;
  const apply = () => { will ? sOpen.add(id) : sOpen.delete(id); treeOpen.value = sOpen; localStorage.setItem(TREE, JSON.stringify([...sOpen])); };
  if (was === will) return apply();
  return unfold("f" + id, will, apply);
}
// (R "the folder should just slide up and close") A folder opens and closes in one move, with no fade: what's in it
// slides down out from under the folder's own row (or back up under it), cut off along that row's bottom edge so it is
// never drawn over the folder or anything above it, and the rows below move with it at the same speed, as one piece.
// One motion for every row that opens or closes in the sidebar (the tree, folders in Panels and Explorer and on the
// phone, tags). Rows are the elements with data-k in the sidebar's scroll area; a row's children are the rows after it
// that sit deeper (--lvl), unless kids says otherwise.
let unfoldRun = 0;
// (audit L-13) while a folder opens or closes, its rows come and go at once (the list's own fades don't hold up the
// first frame of the rows below moving)
const treeQuick = ref(false);
const rowLvl = (el) => +(el.style.getPropertyValue("--lvl") || 0);
async function unfold(parentKey, opening, apply, kids) {
  const root = navScroll.value;
  if (!root || still() || !root.animate) return apply();
  const run = ++unfoldRun;
  const rows = () => [...root.querySelectorAll("[data-k]")];
  // (gate, by geometry) what isn't a folder or tag row moves along too (the section headers, rows with no key), or it
  // would jump to its new place at once and be drawn over a row still on its way
  const others = () => [...root.querySelectorAll(".nb-secrow, .nb-navsec, .n-box, .nb-fold > button, .n-src")].filter((el) => !el.closest("[data-k]"));
  for (const el of [...rows(), ...others()]) el.getAnimations().forEach((x) => x.cancel());
  root.classList.add("unfolding");
  const css = getComputedStyle(root), ms = (v, d) => { const n = parseFloat(v); return Number.isFinite(n) ? (/ms$/.test(v.trim()) ? n : n * 1000) : d; };
  const mv = ms(css.getPropertyValue("--d-m"), 220), dur = opening ? mv : Math.round(mv * 0.85);
  const top = (el) => el.getBoundingClientRect().top;
  const kidsOf = (all) => { if (kids) return kids(all); const at = all.findIndex((el) => el.dataset.k === parentKey), out = [], l = rowLvl(all[at] ?? root); for (let i = at + 1; at >= 0 && i < all.length && rowLvl(all[i]) > l; i++) out.push(all[i]); return out; };
  // the folder's contents as one block: how far it reaches (H), each row's place in it (o), the rows and headers below it
  const block = (all) => {
    const going = kidsOf(all); if (!going.length) return null;
    const head = all.find((el) => el.dataset.k === parentKey), edge = head ? head.getBoundingClientRect().bottom : top(going[0]);
    const lastB = Math.max(...going.map((el) => el.getBoundingClientRect().bottom)), set = new Set(going);
    const below = [...all.filter((el) => !set.has(el) && el !== head && top(el) >= lastB - 1), ...others().filter((el) => top(el) >= lastB - 1)];
    const H = (below.length ? Math.min(...below.map(top)) : lastB) - top(going[0]);
    return { going, below, H, edge, o: going.map((el) => top(el) - edge) };
  };
  // a row of the contents: it moves by H, and is cut away above the folder's edge (keyframes along the way: the cut
  // starts once the row reaches the edge)
  const kf = (H, o, h) => { const at = (d) => (H > 0 ? Math.min(1, Math.max(0, d / H)) : 1), a = at(o), z = at(o + h), cut = Math.min(h, Math.max(0, H - o));
    const k = [{ transform: "none", clipPath: "inset(0 0 0 0)", offset: 0 }, { transform: `translateY(${-o}px)`, clipPath: "inset(0 0 0 0)", offset: a }];
    if (z < 1) k.push({ transform: `translateY(${-(o + h)}px)`, clipPath: `inset(${h}px 0 0 0)`, offset: z });
    k.push({ transform: `translateY(${-H}px)`, clipPath: `inset(${cut}px 0 0 0)`, offset: 1 });
    return k.filter((x, i) => i === 0 || x.offset > k[i - 1].offset || i === k.length - 1); };
  const go = (b, dir) => [
    ...b.going.map((el, i) => { let k = kf(b.H, b.o[i], el.getBoundingClientRect().height); if (dir) k = k.reverse().map((x) => ({ ...x, offset: 1 - x.offset }));
      return el.animate(k, { duration: dur, easing: EASE.out, fill: dir ? "backwards" : "forwards" }); }),
    ...b.below.map((el) => el.animate(dir ? [{ transform: `translateY(${-b.H}px)` }, { transform: "none" }] : [{ transform: "none" }, { transform: `translateY(${-b.H}px)` }], { duration: dur, easing: EASE.out, fill: dir ? "backwards" : "forwards" })),
  ];
  if (!opening) {
    const b = block(rows());
    if (b) { await Promise.all(go(b, 0).map((a) => a.finished.catch(() => {}))); if (run !== unfoldRun) { root.classList.remove("unfolding"); return apply(); } }
    treeQuick.value = true; apply(); await nextTick(); treeQuick.value = false;
    for (const el of [...rows(), ...others()]) el.getAnimations().forEach((x) => x.cancel());
    if (b) for (const el of b.going) el.getAnimations().forEach((x) => x.cancel());
  } else {
    treeQuick.value = true; apply(); await nextTick(); treeQuick.value = false;
    const b = block(rows());
    if (b) await Promise.all(go(b, 1).map((a) => a.finished.catch(() => {})));
  }
  if (run === unfoldRun) root.classList.remove("unfolding");
}
const notesIn = (id) => visible.value.filter((n) => (n.folder && folderOf(n.folder) ? n.folder : null) === id)
  .sort(sortOf(id));
// the tree as rows, each with how deep it is: a folder, then (when open) its folders and its notes; then the notes in no folder
const treeRows = computed(() => {
  if (!tree.value) return [];
  const out = [];
  // pinned notes, a group of their own at the top (a pinned note is still in its folder too)
  if (pinnedCount.value) {
    const open = treeOpen.value.has("pinned");
    out.push({ k: "p", id: "pinned", lvl: 0, open });
    if (open) for (const n of visible.value.filter((x) => x.pinned).sort(byEdited)) out.push({ k: "q", id: n.id, n, lvl: 0 });
    out.push({ k: "s", id: "sep", lvl: 0 });
  }
  const walk = (f, lvl) => {
    const open = treeOpen.value.has(f.id) && !folderShut(f.id);
    out.push({ k: "f", id: f.id, f, lvl, open });
    if (!open) return;
    for (const c of subsOf(f.id)) walk(c, lvl + 1);
    for (const n of notesIn(f.id)) out.push({ k: "n", id: n.id, n, lvl: lvl + 1 });
  };
  for (const f of tops.value) if (!f.link) walk(f, 0);
  for (const n of notesIn(null)) out.push({ k: "n", id: n.id, n, lvl: 0 });
  if (firstLinked.value) { out.push({ k: "h", id: "linked", lvl: 0 }); for (const f of tops.value) if (f.link) walk(f, 0); }
  return out;
});
watch(treeRows, () => { if (rowMotion.value) readRows(); }, { flush: "pre" });
watch(treeRows, () => { if (rowMotion.value) glideRows(".nb-tree > *"); }, { flush: "post" });
// (R) not again when the sidebar shows: starting the tree over took its rows out and put them back, each one measured
// with the list's row motion, which held the page up to 0.4s just as the sidebar began to slide (it then jumped)
const treePage = paged(() => [view.value]);
const treeShown = treePage.shown, treeMore = treePage.more;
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
// A double click on empty space makes something new there: a folder in the sidebar, a note in the list.
const BLANK_SKIP = "button, a, input, textarea, select, label, [role=button], .n-src, .nb-tnote, .n-item, .nb-tile, .upd, .nb-navend";
function navDbl(e) { if (desk.value && !e.target.closest(BLANK_SKIP)) { drawer.value = false; newFolder(null); } }
function listDbl(e) { if (desk.value && !e.target.closest(BLANK_SKIP)) add(null, inFolder.value); }
// The list of notes is as wide as the window allows (wider on a big screen), or as wide as it was dragged to.
const LISTW = "notes:listw";
const listW = ref(Number(localStorage.getItem(LISTW)) || 0);
// (R2) The folders' column (Panels and Tree alike) is as wide as its edge was dragged to (280px at first; 220 to 440)
const NAVW = "notes:navw";
// (R) never narrower than the view switch over it, with its margins (220 + 10 each side), so the switch is never cut
const NAV_MIN = 240;
const navW = ref(Math.max(0, Number(localStorage.getItem(NAVW)) || 0) && Math.max(240, Number(localStorage.getItem(NAVW))));
const listStyle = computed(() => (desk.value ? { ...(listW.value ? { "--nb-listw": `${listW.value}px` } : {}), ...(navW.value ? { "--nb-navw": `${navW.value}px` } : {}) } : null));
let navSizing = null;
const keepNavW = () => { if (navW.value) localStorage.setItem(NAVW, String(navW.value)); else localStorage.removeItem(NAVW); };
function navSizeStart(e) {
  if (e.button !== 0) return;
  navSizing = { x: e.clientX, w: navEl.value.getBoundingClientRect().width, rtl: getComputedStyle(root.value).direction === "rtl" };
  e.preventDefault();
  const h = e.currentTarget; h.setPointerCapture(e.pointerId); h.classList.add("on");
  const up = () => { removeEventListener("pointermove", navSizeMove); if (navSizing) { navSizing = null; h.classList.remove("on"); keepNavW(); } };
  addEventListener("pointermove", navSizeMove); addEventListener("pointerup", up, { once: true });
}
function navSizeMove(e) { if (navSizing) navW.value = Math.round(Math.min(440, Math.max(NAV_MIN, navSizing.w + (e.clientX - navSizing.x) * (navSizing.rtl ? -1 : 1)))); }
function navSizeEnd(e) { if (!navSizing) return; navSizing = null; e.currentTarget.classList.remove("on"); keepNavW(); }
function navSizeKey(e) {
  const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
  if (!step) return;
  e.preventDefault();
  navW.value = Math.round(Math.min(440, Math.max(NAV_MIN, (navW.value || navEl.value.getBoundingClientRect().width) + step))); keepNavW();
}
const navSizeReset = () => { navW.value = 0; keepNavW(); };
// a name cut with "…" shows whole in a tooltip (only when it's cut)
function fullName(e) { const el = e.currentTarget; if (el.scrollWidth > el.clientWidth + 1) el.dataset.tip = el.textContent.trim(); else delete el.dataset.tip; }
let sizing = null;
function sizeStart(e) {
  if (e.button !== 0) return;
  const list = root.value.querySelector(".n-list");
  sizing = { x: e.clientX, w: list.getBoundingClientRect().width, rtl: getComputedStyle(root.value).direction === "rtl" };
  e.preventDefault(); // no text selection or native drag starts under the handle
  const h = e.currentTarget; h.setPointerCapture(e.pointerId); h.classList.add("on");
  // (gate) the drag follows the pointer on the window too: a redraw can take the handle's pointer capture mid-drag
  const up = () => { removeEventListener("pointermove", sizeMove); if (sizing) { sizing = null; h.classList.remove("on"); localStorage.setItem(LISTW, String(listW.value)); } };
  addEventListener("pointermove", sizeMove); addEventListener("pointerup", up, { once: true });
}
function sizeMove(e) {
  if (!sizing) return;
  const want = sizing.w + (e.clientX - sizing.x) * (sizing.rtl ? -1 : 1);
  // (R) in Explorer the column is the folders' width and the list's together: dragging changes the list's share
  listW.value = Math.round(Math.min(560, Math.max(260, want - (browse.value ? navPx() : 0))));
}
const navPx = () => navW.value || parseFloat(getComputedStyle(root.value).getPropertyValue("--nb-navw")) || 280;
function sizeEnd(e) { if (!sizing) return; sizing = null; e.currentTarget.classList.remove("on"); localStorage.setItem(LISTW, String(listW.value)); }
function sizeKey(e) {
  const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
  if (!step) return;
  e.preventDefault();
  const now = listW.value || root.value.querySelector(".n-list").getBoundingClientRect().width - (browse.value ? navPx() : 0);
  listW.value = Math.round(Math.min(560, Math.max(260, now + step))); localStorage.setItem(LISTW, String(listW.value));
}
const sizeReset = () => { listW.value = 0; localStorage.removeItem(LISTW); };
// (R) the layout is this device's own (localStorage above); nothing from another device changes an open window
// the list's own small header: how many, and in what order
const countText = computed(() => { if (!notebook.loaded || (notebook.firstPull && !list.value.length)) return ""; if (shutHere.value) return "Locked"; const n = list.value.length, f = subList.value.length; return q.value.trim() ? `${n} found` : [f ? `${f} ${f === 1 ? "folder" : "folders"}` : "", `${n} ${n === 1 ? "note" : "notes"}`].filter(Boolean).join(" · "); });
// the list's header: hide the sort's words when the name, the count and the full sort button don't fit together
// (R2) What gives way in the list's header when it's short of room, one step at a time, measured before the frame is
// drawn: first the sort's words, then the count (never shown cut off), and only then is the name cut.
const lheadEl = ref(null), lheadLevel = ref(0), lheadW = ref(0);
let lheadRo = null;
const lheadTight = computed(() => lheadLevel.value >= 1);
watch([lheadW, () => boxName.value, () => !!q.value.trim(), () => countText.value, () => sortBy.value, () => sortDir.value, () => view.value], () => { lheadLevel.value = 0; });
watch([lheadLevel, lheadW, () => boxName.value, () => countText.value, () => view.value], () => {
  const el = lheadEl.value; if (!el) return;
  // (a name cut with "…" is fine once the count is under it: only the header itself running over goes on to hide the count)
  // (review 4) and the name squeezed to a few letters or none counts too: the buttons give way before it does
  const nm = el.querySelector(".nb-lname"), nw = nm ? nm.getBoundingClientRect().width : 0,
    // (review) a squeezed name first gets the tightest row (as in 0.1.23: two lines, the count goes); only a name still
    // squeezed to a letter or two there folds the buttons into ⋮
    small = !!nm && ((lheadLevel.value === 2 && nw + 1 < Math.min(96, nm.scrollWidth)) || (lheadLevel.value === 3 && nw + 1 < Math.min(48, nm.scrollWidth))),
    // (review 5) the buttons folded and the folder's own name still down to a letter or two (Explorer's path): New note
    // goes into the ⋮ too, so the name keeps its first letters and its "…"
    cur = nm?.querySelector?.(".cur"), tiny = lheadLevel.value === 4 && !!cur && cur.clientWidth + 1 < Math.min(48, cur.scrollWidth);
  // (review) Explorer's path, cut or down to the open folder alone, goes on to the tightest row (which drops the count)
  // as in 0.1.25
  const alone = browse.value && lheadLevel.value === 2 && xFold.value >= 3;
  const over = el.scrollWidth > el.clientWidth + 1 || ((lheadLevel.value < 2 || (browse.value && lheadLevel.value < 3)) && isCut(nm)) || alone || small || tiny;
  if (over && lheadLevel.value < (lheadLevel.value === 4 ? (tiny ? 5 : 4) : 4)) lheadLevel.value++;
}, { flush: "post" });
watch(lheadEl, (el) => { lheadRo?.disconnect(); if (el) { lheadRo = new ResizeObserver(([e]) => { glideSet(lheadW, Math.round(e.contentRect.width)); }); lheadRo.observe(el); } });
onUnmounted(() => lheadRo?.disconnect());
// (R) Explorer: where you are, as a path to click (All notes › … › Parent › Folder); a long path folds its middle
// into "…" with a menu. Alt+Left, Alt+Up, Backspace and the mouse's Back button go up one level, and a folder you
// come back to is where you left it (its scroll is kept for this visit).
const xFold = ref(0), xPathEl = ref(null);
const xPath = computed(() => {
  const all = inFolder.value ? folderPath(inFolder.value) : [], root = { id: null, name: manyServers.value ? whereName.value : "All notes" };
  // short of room: first the middle folds into "…", then everything but the folder you're in (never cut to a letter or two)
  if (xFold.value >= 3) return { root: null, hidden: [], shown: all.slice(-1) }; // (the Up button beside it still goes up)
  if (xFold.value >= 2) return { root: null, hidden: [root, ...all.slice(0, -1)], shown: all.slice(-1) };
  if (xFold.value >= 1 || all.length > 3) return { root, hidden: all.slice(0, all.length - (xFold.value >= 1 ? 1 : 2)), shown: all.slice(xFold.value >= 1 ? -1 : -2) };
  return { root, hidden: [], shown: all };
});
watch([() => inFolder.value, lheadW, () => view.value], () => { xFold.value = 0; });
watch(xFold, (n) => { if (n >= 3 && browse.value && lheadLevel.value === 2) lheadLevel.value = 3; }, { flush: "post" });
watch([xFold, () => inFolder.value, lheadW], () => { const el = xPathEl.value; const cur = el?.querySelector('.cur'); if (el && (el.scrollWidth > el.clientWidth + 1 || (cur && cur.scrollWidth > cur.clientWidth + 1)) && xFold.value < 3) xFold.value++; }, { flush: "post" });
const xPathMenu = (e) => openMenu(e, xPath.value.hidden.map((c) => ({ label: c.name, icon: c.id ? "folder" : "inbox", run: () => pick(c.id) })), below(e));
const xUp = () => { if (!browse.value || (!inFolder.value && !sideBox()) || q.value.trim()) return false; pick(inFolder.value ? parentOf(inFolder.value) : null); return true; };
const typingIn = (t) => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
function xKeys(e) {
  if (!desk.value || !root.value?.offsetParent || document.querySelector(".menu-catch, .set-catch, .ask-catch")) return;
  const up = (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowLeft" || e.key === "ArrowUp")) || (e.key === "Backspace" && !e.altKey && !e.ctrlKey && !e.metaKey && !typingIn(e.target));
  if (up && !typingIn(e.target) && xUp()) { e.preventDefault(); e.stopPropagation(); }
}
const xMouseBack = (e) => { if (e.button === 3 && desk.value && xUp()) e.preventDefault(); };
onMounted(() => { addEventListener("keydown", xKeys, true); addEventListener("mouseup", xMouseBack, true); });
onUnmounted(() => { removeEventListener("keydown", xKeys, true); removeEventListener("mouseup", xMouseBack, true); });
const xScroll = new Map();
watch(() => (browse.value ? win.nbox.id ?? win.nbox.kind : null), (now, was) => {
  const el = root.value?.querySelector(".n-list .nb-tiles");
  if (was != null && el) xScroll.set(was, el.scrollTop);
  if (now != null && xScroll.has(now)) nextTick(() => requestAnimationFrame(() => { const t = root.value?.querySelector(".n-list .nb-tiles"); if (t) t.scrollTop = xScroll.get(now); }));
}, { flush: "pre" });
// (R) All notes in the Tree: switch to Panels, with all your notes beside the folders
function allNotesRow() { if (tree.value) { switchView("panel"); nextTick(() => pick(null)); } else pick(null); }
const VIEWS = [["tree", "list", "Tree: folders with their notes, in one column"], ["panel", "sidebar", "Panels: folders, then their notes beside them"], ["browse", "grid", "Explorer: folders and notes as tiles, one folder at a time"]];
const sortMenu = (e) => openMenu(e, orderItems(), below(e));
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
function dqOut(e) { if (!e.currentTarget.contains(e.relatedTarget)) dqOpen.value = false; }
// (the panel hangs under the search box, as wide as it; it lives on the page itself so it's drawn over everything)
const dqBox = ref({});
function placeDq() { dqBox.value = {}; }
watch(dqOpen, (on) => on && placeDq());
watch(width, () => dqOpen.value && placeDq());
watch(dqAt, async () => { await nextTick(); document.querySelector(".nb-sres .on")?.scrollIntoView({ block: "nearest" }); });
// No note open: a few notes to go back to
const lately = computed(() => [...visible.value].filter((n) => !shut(n)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, 5));
const refreshing = computed(() => pull.value.held);
// Ctrl+K (or /) finds, Ctrl+\ shows or hides the folders: anywhere in the window, unless a dialog or menu is in front
// ---- (R) Right-click everywhere: the menu of what's under the pointer, or of the nearest thing around it that has one,
// up to the app's own. A row, a tile, a folder, a tab opens its own (their @contextmenu); everything else comes here.
// In the note, its menu, with a text part first where you can type: on the computer app the spelling suggestions,
// then Cut, Copy, Paste, Select all and, for a selection, Format. The browser's own menu never shows (in a browser,
// Shift with the right-click still opens it, for its spelling suggestions). A phone: a long press on an empty place
// opens the same menus; a long press on text keeps the phone's own selection. The keyboard: Shift+F10 or the Menu key.
// (a folder's own list names the folder for a new note there; anywhere else a new note goes in no folder)
const appItems = (el) => {
  const here = inFolder.value && folderOf(inFolder.value), inList = el?.closest?.(".n-list") && here ? inFolder.value : null;
  return groups(
    [null, [(!inFolder.value || canHold(inFolder.value)) && { label: here ? `New folder in “${here.name}”` : "New folder…", icon: "folderplus", run: () => newFolder(inFolder.value && canHold(inFolder.value) ? inFolder.value : null) },
      ...newItems(inList, inList ? ` in “${here.name}”` : ""),
      inList && bringItem(inList),
      { label: "Today's note", icon: "calendar", hint: desk.value ? `${MOD}+Shift+D` : undefined, run: () => openToday() }]],
    [null, [{ label: "Search notes, folders and tags", icon: "search", hint: desk.value ? `${MOD}+K` : undefined, run: () => (desk.value ? openDq() : (searching.value ? searchEl.value?.focus() : toggleSearch())) },
      desk.value && { label: "All actions…", icon: "command", hint: `${MOD}+P`, run: () => (palette.value = "commands") }]],
    [null, desk.value && [{ label: "View", icon: "panels", items: [["tree", "Tree"], ["panel", "Panels"], ["browse", "Explorer"]].map(([v, l]) => ({ label: l, icon: view.value === v ? "check" : "blank", run: () => switchDesk(v) })) },
      !overlay.value && { label: sideHidden.value ? "Show the sidebar" : "Hide the sidebar", icon: "sidebar", hint: `${MOD}+\\`, run: () => toggleSide() }]],
    [null, [{ label: "Recently deleted", icon: "trash", run: () => (trashOpen.value = true) },
      { label: "Files", icon: "linkfile", run: () => showFiles() },
      { label: "Settings", icon: "settings", hint: desk.value ? `${MOD}+,` : undefined, run: () => emit("settings") }]],
  ).filter(Boolean);
};
const fieldOf = (el) => el?.closest?.("textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]), [contenteditable=true]");
// what was selected where the menu was opened, to act on once a row is chosen (the menu takes the focus a moment)
function textPart(el, spell, own = []) {
  const field = fieldOf(el), inEditor = !!field?.closest?.(".nb-body"), ed = inEditor ? editor.value : null;
  const isText = field && !field.readOnly && field.getAttribute?.("contenteditable") !== "false" && !(inEditor && (viewing.value || note.value?.readonly));
  const sel = field && "selectionStart" in field ? [field.selectionStart, field.selectionEnd] : null;
  const back = () => { if (ed) ed.focusKeep(); else if (field) { field.focus({ preventScroll: true }); if (sel) field.setSelectionRange(...sel); } };
  const picked = field && sel ? sel[1] > sel[0] : !!getSelection()?.toString();
  const app = window.notesApp?.edit;
  const act = (a) => () => { back(); if (app) app(a); else document.execCommand(a); };
  const out = [];
  // (R) Notes' own checker (a browser or a phone): the word under the pointer, if it has the red line
  if (own.length) out.push(...own, "-");
  if (spell?.misspelledWord) {
    for (const w of (spell.dictionarySuggestions ?? []).slice(0, 5)) out.push({ label: w, icon: "check", run: () => { back(); app("replace", w); } });
    if (!spell.dictionarySuggestions?.length) out.push({ note: "No suggestions" });
    out.push({ label: "Add to dictionary", icon: "plus", run: () => app("addWord", spell.misspelledWord) }, "-");
  }
  if (isText) {
    if (picked) out.push({ label: "Cut", icon: "cut", hint: `${MOD}+X`, run: act("cut") }, { label: "Copy", icon: "copy", hint: `${MOD}+C`, run: act("copy") });
    out.push({ label: "Paste", icon: "paste", hint: `${MOD}+V`, run: async () => { back(); if (app) app("paste"); else if (ed) { if (!(await ed.pasteHere())) toast("Press " + MOD + "+V to paste", { level: "tip", message: "This browser lets only the keyboard paste here.", key: "paste" }); } else { try { const t = await navigator.clipboard.readText(); field.setRangeText(t, field.selectionStart, field.selectionEnd, "end"); field.dispatchEvent(new Event("input", { bubbles: true })); } catch { toast("Press " + MOD + "+V to paste", { message: "This browser lets only the keyboard paste here.", key: "paste" }); } } } },
      { label: "Select all", icon: "selectall", hint: `${MOD}+A`, run: () => { back(); if (ed) ed.selectAll(); else field.select(); } });
    if (ed && picked) out.push(...ed.textItems());
  } else if (picked) out.push({ label: "Copy", icon: "copy", hint: `${MOD}+C`, run: act("copy") });
  if (!app && isText && desk.value && field.closest(".n-read") && !ownChecker()) out.push({ note: "Spelling: Shift + right-click" });
  return out;
}
// the nearest place under the pointer that has a menu, and its rows
function zoneItems(el) {
  const inNote = el.closest?.(".n-read");
  if (inNote && note.value) {
    const n = note.value, top = [
      !source.value && !shut(n) && { label: viewing.value ? "Edit" : "View", icon: viewing.value ? "edit" : "eye", hint: desk.value ? `${MOD}+E` : undefined, run: () => setViewing(!viewing.value) },
      heads.value.length && !shut(n) && desk.value && outlineRoom.value && { label: showOutline.value ? "Hide the outline" : "Show the outline", icon: "toc", hint: `${MOD}+Shift+O`, run: () => setOutline(!outlineOn.value) },
      !shut(n) && n.type === "plain" && !preview.value && !n.link && { label: "Add a picture", icon: "image", run: () => picker.value?.click() },
    ].filter(Boolean);
    // short enough to open by the pointer: the note's everyday actions, the rest under "More for this note"
    const all = noteItems(n, true), pick = (l) => all.find((x) => x?.label === l);
    const rest = all.filter((x) => x && x !== "-" && !x.head && !x.kill && !["Details", "Copy note", "Find in note", "Move to", "Pin to the top", "Unpin"].includes(x.label));
    return groups(
      [null, top],
      [null, [pick("Find in note"), pick("Details"), pick("Copy note"), pick("Pin to the top") ?? pick("Unpin"), pick("Move to"), rest.length && { label: "More for this note", icon: "more", items: rest }]],
      [null, [all.find((x) => x?.kill)]],
    );
  }
  return appItems(el);
}
function openAt(e, el, spell, own) {
  const t = textPart(el, spell, own), z = zoneItems(el);
  const items = t.length ? [...t, "-", ...z] : z;
  openMenu({ type: "contextmenu", clientX: e.clientX, clientY: e.clientY, kb: e.kb, at: e.at, preventDefault() {}, stopPropagation() {} }, items);
}
// (R) "when i touch a word and hold, it enters select mode, but it also opens the note's context menu": a long press
// on text (a note being written or read, a book's words) is the phone's own selection, and nothing else. A long press
// on an empty place still opens the menu, and so does a right-click with a mouse.
let lastPointer = { type: "", at: 0 };
const notePointer = (e) => { lastPointer = { type: e.pointerType, at: e.timeStamp }; };
const byTouch = (e) => e.pointerType === "touch" || e.pointerType === "pen" || (!e.pointerType && (lastPointer.type === "touch" || lastPointer.type === "pen") && e.timeStamp - lastPointer.at < 2000);
function onText(e) {
  if (fieldOf(e.target)) return true;
  if (!e.target.closest?.(".n-read")) return false;
  const r = document.caretRangeFromPoint?.(e.clientX, e.clientY), n = r?.startContainer;
  if (!n || n.nodeType !== 3 || !n.textContent.trim()) return false;
  const all = document.createRange(); all.selectNodeContents(n);
  return [...all.getClientRects()].some((b) => e.clientX >= b.left - 4 && e.clientX <= b.right + 4 && e.clientY >= b.top - 4 && e.clientY <= b.bottom + 4);
}
function anyMenu(e) {
  if (e.defaultPrevented || !root.value?.contains(e.target) || e.target.closest?.(".menu-catch, .set-catch, .ask-catch")) return;
  if (byTouch(e) && onText(e)) return; // the phone selects the word, and shows its own Copy and Paste
  if (e.shiftKey && !window.notesApp && fieldOf(e.target)) return; // a browser's own menu, for its spelling suggestions
  // (R) the desktop app too checks spelling with Notes' own dictionaries now (the computer's checker fetched its own
  // from Google), so its suggestions come from here, in a rich note and in a Markdown note alike
  e.preventDefault();
  const own = !ownChecker() ? null : e.target.closest?.(".nb-body") && editor.value?.spellItemsAt ? editor.value.spellItemsAt(e.clientX, e.clientY)
    : e.target.closest?.(".nb-plain") ? mdSpellItemsAt(e.clientX, e.clientY) : null;
  if (own) {
    const at = { clientX: e.clientX, clientY: e.clientY, kb: e.kb, at: e.at }, t = e.target;
    own.then((items) => openAt(at, t, null, items), () => openAt(at, t));
    return;
  }
  openAt(e, e.target);
}
// (the desktop app still tells the page about its right-click, so it shows no menu of its own; the spelling part now comes
// from Notes' own checker, above)
function onSpell() {}
// Shift+F10 and the Menu key: the focused thing's menu, by it (or by the cursor in text)
function menuKey(e) {
  if (!((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") || !root.value?.contains(document.activeElement)) return;
  e.preventDefault();
  const el = document.activeElement; let r = el.getBoundingClientRect();
  const s = getSelection(); if (fieldOf(el) && s.rangeCount) { const c = s.getRangeAt(0).getClientRects()[0]; if (c) r = c; }
  const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: Math.round(r.left + 8), clientY: Math.round(r.bottom) });
  ev.kb = true; ev.at = { left: r.left, right: r.left + 8, width: 0, top: r.top, bottom: r.bottom, height: r.height };
  el.dispatchEvent(ev);
}
// a phone: a long press on an empty place (not on text, not on a row or tile, which have their own)
let holdT = 0, holdAt = null;
function holdStart(e) {
  clearTimeout(holdT); holdAt = null;
  if (!phone.value || e.touches.length !== 1) return;
  const t = e.target; if (fieldOf(t) || t.closest?.(".nb-body, .n-read, .nb-plain, .menu-catch, .set-catch, .ask-catch, a, input, textarea, select")) return;
  const p = e.touches[0]; holdAt = [p.clientX, p.clientY];
  holdT = setTimeout(() => { if (menu.open || justOpened()) return; holdAt = null; haptic(); openAt({ clientX: p.clientX, clientY: p.clientY }, t); }, 560);
}
const holdMove = (e) => { if (holdAt && Math.hypot(e.touches[0].clientX - holdAt[0], e.touches[0].clientY - holdAt[1]) > 10) clearTimeout(holdT); };
const holdEnd = () => clearTimeout(holdT);
onMounted(() => {
  addEventListener("contextmenu", anyMenu); addEventListener("keydown", menuKey, true); addEventListener("pointerdown", notePointer, true);
  addEventListener("touchstart", holdStart, { passive: true }); addEventListener("touchmove", holdMove, { passive: true }); addEventListener("touchend", holdEnd); addEventListener("touchcancel", holdEnd);
  window.notesApp?.ctxOn?.(onSpell);
});
onUnmounted(() => {
  removeEventListener("contextmenu", anyMenu); removeEventListener("keydown", menuKey, true); removeEventListener("pointerdown", notePointer, true);
  removeEventListener("touchstart", holdStart); removeEventListener("touchmove", holdMove); removeEventListener("touchend", holdEnd); removeEventListener("touchcancel", holdEnd);
});
function deskKeys(e) {
  // (R) Esc in the note closes the find box too (as in a code editor: it stays open while you work in the note)
  if (e.key === "Escape" && findOpen.value && !e.defaultPrevented && !e.ctrlKey && !e.metaKey && readEl.value?.contains(e.target) && !document.querySelector(".menu-catch, .set-catch, .ask-catch, .nb-sres, .nb-spellpop")) { e.preventDefault(); closeFind(); return; }
  if (e.key === "Escape" && desk.value && detailsPanel.value && !e.ctrlKey && !e.metaKey && !document.querySelector(".menu-catch, .set-catch, .ask-catch, .nb-sres, .nb-detpop") && !e.target?.closest?.(".nb-topfind")) { e.preventDefault(); setDetailsPanel(false); return; }
  if (desk.value && e.ctrlKey && !e.altKey && e.key === "Tab" && root.value?.offsetParent && !document.querySelector(".menu-catch, .set-catch, .ask-catch")) { e.preventDefault(); e.stopPropagation(); stepTab(e.shiftKey ? -1 : 1); return; }
  if (!desk.value || !(e.ctrlKey || e.metaKey) || e.altKey || (e.shiftKey && !/^[CcOoDd]$/.test(e.key)) || !root.value?.offsetParent) return;
  if (document.querySelector(".menu-catch, .set-catch, .ask-catch")) return;
  if (e.key === "k" || e.key === "K") { e.preventDefault(); openDq(); }
  else if ((e.key === "e" || e.key === "E") && note.value && !source.value) { e.preventDefault(); e.stopPropagation(); setViewing(!viewing.value); }
  else if ((e.key === "C" || e.key === "c") && e.shiftKey && note.value && !window.getSelection()?.toString()) { e.preventDefault(); copyNote(note.value); }
  else if ((e.key === "O" || e.key === "o") && e.shiftKey && note.value && heads.value.length) { e.preventDefault(); setOutline(!outlineOn.value); }
  else if ((e.key === "o" || e.key === "O") && !e.shiftKey) { e.preventDefault(); openDq(); } // (R) one search for notes and folders
  else if ((e.key === "f" || e.key === "F") && !e.shiftKey && note.value) { e.preventDefault(); openFind(false); }
  else if ((e.key === "h" || e.key === "H") && !e.shiftKey && note.value) { e.preventDefault(); openFind(true); }
  else if ((e.key === "p" || e.key === "P") && !e.shiftKey) { e.preventDefault(); palette.value = "commands"; }
  else if ((e.key === "D" || e.key === "d") && e.shiftKey) { e.preventDefault(); openToday(); }
  else if (e.key === "." && note.value && !overlay.value) { e.preventDefault(); setDetailsPanel(!detailsPanel.value); }
  else if (e.key === "\\") { e.preventDefault(); toggleSide(e); }
  else if ((e.key === "w" || e.key === "W") && !e.shiftKey && win.nitem) { e.preventDefault(); e.stopPropagation(); closeTab(win.nitem); }
  else if ((e.key === "t" || e.key === "T") && !e.shiftKey && !props.solo) { e.preventDefault(); e.stopPropagation(); newTabNote(); }
}
onMounted(() => addEventListener("keydown", deskKeys, true));
onMounted(() => watch(() => [width.value, win.nitem, lvl.value, recentCount.value, heads.value.length, viewing.value, note.value?.at, note.value?.folder, noteStateKey.value, nowAt.value, note.value ? shut(note.value) : false], () => { if (stack.value) fitBar(); }, { immediate: true }));
onUnmounted(() => removeEventListener("keydown", deskKeys, true));

// (audit CS-7) on the window, not the app's box: with every tab closed the focus is on the page itself, and N or / did nothing
onMounted(() => addEventListener("keydown", onKey));
onUnmounted(() => removeEventListener("keydown", onKey));
function onKey(e) {
  if (!forApp(root.value, e)) return;
  if (e.key === "n") add();
  else if (e.key === "/" && desk.value) { e.preventDefault(); openDq(); }
  else if (e.key === "/" && shows(1)) searchEl.value?.focus();
  else return;
  e.preventDefault();
}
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
          <button class="ib nb-footbtn" :class="{ on: trashOpen }" aria-label="Recently deleted" data-tip="Recently deleted" @pointerenter="fetchPage('trash')" @pointerdown="fetchPage('trash')" @focus="fetchPage('trash')" @click="trashOpen = true"><Icon name="trash" :size="18" /><span v-if="trashN" class="nb-footbadge" aria-hidden="true">{{ trashN > 99 ? "99+" : trashN }}</span></button>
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
          <button class="ib nb-footbtn" :class="{ on: trashOpen }" aria-label="Recently deleted" data-tip="Recently deleted" @pointerenter="fetchPage('trash')" @pointerdown="fetchPage('trash')" @focus="fetchPage('trash')" @click="trashOpen = true"><Icon name="trash" :size="18" /><span v-if="trashN" class="nb-footbadge" aria-hidden="true">{{ trashN > 99 ? "99+" : trashN }}</span></button>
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
             @touchstart.passive="pullStart($event, 'note'); peekStart($event)" @touchmove="peeking || peek ? peekMove($event) : null; !peeking && pullMove($event)" @touchend="pullEnd(); peekEnd()" @touchcancel="pullEnd(); peekEnd()">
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
