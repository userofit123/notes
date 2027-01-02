// The list of notes: what's in it, searched and sorted, in groups and pages, and how its rows come and go.
import { computed, nextTick, onUnmounted, ref, toRaw, watch, effect } from "vue";
import { useRowGlide } from "./useRowGlide.js";
import { findNotes, nameOf } from "../../lib/notebook.js";
import { fold } from "../../lib/fold.js";
import { tagsOf, under } from "../../lib/tags.js";
import { saveSettings, notebook, noteById, unwritten, saveFolder, isShut, lockOf } from "../../stores/notebook.js";
import { motionMs, EASE } from "../../core/motion.js";
import { noServer } from "../../core/server.js";
import { ancestors } from "../../lib/folders.js";
import { effective, ownSet, DIRS, dirLabels } from "../../lib/settings.js";
import { rowBlocks } from "../../lib/rowBlocks.js";
import { scrollPane } from "../../lib/scrollPane.js";
import { bookShown, KINDS } from "../../lib/books.js";

export function useList({ screen, panes, folderList, win, drawerMoving, listLive, offlineOf }) {
  const { browse, blankId, stack, note, root, navScroll, view, tree } = screen;
  const { gliding } = panes;
  const { inFolder, pinnedBox, everyBox, tagBox, closed, subsOf, tops, folders, folderName, folderOf, folderShut } = folderList;

  // Explorer's top level: your own folders, then the notes in no folder, then the linked folders under their heading
  const tileFolders = computed(() => (xTop.value ? subList.value.filter((f) => !f.link) : subList.value));
  const tileLinked = computed(() => (xTop.value ? subList.value.filter((f) => f.link) : []));
  // (Explorer) its top level: All notes and Pinned first, then the folders, then the notes in no folder
  const xTop = computed(() => browse.value && !inFolder.value && !pinnedBox.value && !everyBox.value && !tagBox.value && !q.value.trim());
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
  const all = computed(() => { listTick.value; held.value; return toRaw(notebook.notes).filter((n) => !n.gone && !(n.id === blankId.value && unwritten(n))).sort((a, b) => (+!!b.pinned - +!!a.pinned) || atOf(b) - atOf(a) || (a.id < b.id ? -1 : 1)); });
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
  const listIn = ref(false); 
  let listInT = /** @type {any} */ (0), listInSkip = false;
  const skipListIn = (v) => { listInSkip = v; }; // (a folder picked in the sidebar: pick)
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
  const sorter = (key, dir) => { const by = SORT_BY[key] ?? SORT_BY.edited, k = dir === "up" ? -1 : 1; return (a, b) => (+!!b.pinned - +!!a.pinned) || k * by(a, b); };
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
  let qWait = /** @type {any} */ (0);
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
  const sortLabel = { edited: "Last edited", created: "Created", name: "Name" };
  // The folders inside the open one, shown above its notes where the side doesn't list them (the browser, a narrow window)
  // A folder's own folders, above its notes: in every view (R: "I should see all subfolders in it, and all the notes in it,
  // both in their own section"), except the tree, which shows them in the sidebar.
  // (R) the phone's search looks in folders too: the folders whose names match come first, above the notes
  const qFolders = computed(() => { const t = fold(q.value).trim(); return t ? folders.value.filter((f) => !f.gone && !folderShut(f.id) && fold(f.name).includes(t)).slice(0, 8) : []; });
  const subList = computed(() => (q.value.trim() ? qFolders.value : pinnedBox.value || everyBox.value || tagBox.value ? [] : browse.value ? (inFolder.value ? subsOf(inFolder.value) : tops.value) : inFolder.value && !tree.value ? subsOf(inFolder.value) : []));
  const summary = (f) => { const n = countIn(f.id), s = subsOf(f.id).length; return [s ? `${s} ${s === 1 ? "folder" : "folders"}` : "", `${n} ${n === 1 ? "note" : "notes"}`].filter(Boolean).join(" · "); };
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

  return { list, subList, all, shut, sorter, sortBy, sortDir, titleOf, q, folderRows, orderItems, sortLabel,
    setOrder, dirWords, marks, visible, sortOf, pinnedCount, rowMotion, readRows, glideRows, paged, tileFolders,
    tileLinked, xTop, countIn, navRows, boxKey, listIn, fdir, pinLeave, listEmpty, sealedCount, qScope, qHere, qFind,
    moreEl, rowsRamping, tilesShown, tilesMore, noteRows, blocksShown, moreRows, summary, quickLeave, quickEnter,
    rowsQuick, skipListIn };
}
